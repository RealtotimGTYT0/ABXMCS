import dgram from "node:dgram";
import dns from "node:dns/promises";
import net from "node:net";
import type { Db } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { motdSegments } from "../lib/motd.ts";
import type { Segment } from "../lib/minimessage.ts";
import { getSetting, setSetting } from "./settings.ts";

export const SERVER_KEYS = { java: "server.java_address", bedrock: "server.bedrock_address", bedrockPort: "server.bedrock_port", status: "server.show_status", connectUrl: "server.bedrock_connect_url", motd: "server.motd" } as const;
export const DEFAULT_JAVA_PORT = 25565;
export const DEFAULT_BEDROCK_PORT = 19132;

export interface ServerInfo { javaAddress: string; bedrockAddress: string; bedrockPort: number; showStatus: boolean; bedrockConnectUrl: string; motd: string }
export interface PingResult { online: boolean; players?: number; max?: number; version?: string; motd?: string; motdRich?: Segment[] }

/** The link behind the "Connect on Bedrock" button. An admin-typed link wins; otherwise Minecraft's "add this server" link is built from the address and port. */
export function bedrockConnectLink(info: Pick<ServerInfo, "bedrockAddress" | "bedrockPort" | "bedrockConnectUrl">): string | null {
  if (info.bedrockConnectUrl) return info.bedrockConnectUrl;
  if (!info.bedrockAddress) return null;
  return `minecraft://?addExternalServer=${encodeURIComponent(info.bedrockAddress)}|${info.bedrockAddress}:${info.bedrockPort}`;
}

const DISCORD_KEY = "site.discord_url";
/** The Discord invite link the /discord page sends visitors to. Only https links; empty means "not set". */
export function validateDiscordUrl(raw: string): string {
  const u = raw.trim();
  if (!u) return "";
  let url: URL;
  try { url = new URL(u); } catch { throw new AppError("VALIDATION", "The Discord link must look like https://discord.gg/yourcode"); }
  if (url.protocol !== "https:" || url.username || url.password || u.length > 200 || /[\s<>"']/.test(u)) throw new AppError("VALIDATION", "The Discord link must look like https://discord.gg/yourcode");
  return url.toString();
}
export async function getDiscordUrl(db: Db): Promise<string> { return (await getSetting(db, DISCORD_KEY)) ?? ""; }
export async function setDiscordUrl(db: Db, raw: string): Promise<void> { await setSetting(db, DISCORD_KEY, validateDiscordUrl(raw)); }

/** A link an admin typed for the button: only minecraft:// or http(s):// (never javascript: and the like). Empty means "make one for me". */
export function validateConnectUrl(raw: string): string {
  const u = raw.trim().replace(/ /g, "%20");   // a name like "AB Blitz" is fine; spaces become %20
  if (!u) return "";
  if (u.length > 300 || /[\s\u0000-\u001f\u007f<>"']/.test(u)) throw new AppError("VALIDATION", "That connect link has spaces or odd characters in it");
  if (!/^(minecraft|https?):\/\/[^/\s]/i.test(u) && !/^minecraft:\/\/\?/i.test(u)) throw new AppError("VALIDATION", "The connect link must start with minecraft:// (or https://)");
  return u;
}

const HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,62}[A-Za-z0-9])?)*$/;

/** "play.example.com" or "play.example.com:25566" -> host and port. Throws a friendly error when it is not an address. */
export function parseAddress(text: string, defaultPort: number): { host: string; port: number } {
  const t = text.trim();
  const m = /^([^:\s]+)(?::(\d{1,5}))?$/.exec(t);
  if (!m || !HOST.test(m[1]!)) throw new AppError("VALIDATION", `"${t.slice(0, 60)}" is not a server address. Use something like play.example.com or play.example.com:25566`);
  const port = m[2] ? Number(m[2]) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError("VALIDATION", "The port must be between 1 and 65535");
  return { host: m[1]!, port };
}

export async function getServerInfo(db: Db): Promise<ServerInfo> {
  const bp = Number(await getSetting(db, SERVER_KEYS.bedrockPort));
  return {
    javaAddress: (await getSetting(db, SERVER_KEYS.java)) ?? "",
    bedrockAddress: (await getSetting(db, SERVER_KEYS.bedrock)) ?? "",
    bedrockPort: Number.isInteger(bp) && bp >= 1 && bp <= 65535 ? bp : DEFAULT_BEDROCK_PORT,
    showStatus: (await getSetting(db, SERVER_KEYS.status)) !== "0",
    bedrockConnectUrl: (await getSetting(db, SERVER_KEYS.connectUrl)) ?? "",
    motd: (await getSetting(db, SERVER_KEYS.motd)) ?? "",
  };
}

export async function setServerInfo(db: Db, i: Omit<ServerInfo, "bedrockConnectUrl" | "motd"> & Partial<Pick<ServerInfo, "bedrockConnectUrl" | "motd">>): Promise<void> {
  const java = i.javaAddress.trim(), bedrock = i.bedrockAddress.trim();
  if (java) parseAddress(java, DEFAULT_JAVA_PORT);
  if (bedrock) { if (bedrock.includes(":")) throw new AppError("VALIDATION", "Bedrock address: write only the name here, the port goes in its own box"); parseAddress(bedrock, DEFAULT_BEDROCK_PORT); }
  if (!Number.isInteger(i.bedrockPort) || i.bedrockPort < 1 || i.bedrockPort > 65535) throw new AppError("VALIDATION", "The Bedrock port must be between 1 and 65535");
  await setSetting(db, SERVER_KEYS.java, java);
  await setSetting(db, SERVER_KEYS.bedrock, bedrock);
  await setSetting(db, SERVER_KEYS.bedrockPort, String(i.bedrockPort));
  await setSetting(db, SERVER_KEYS.status, i.showStatus ? "1" : "0");
  if (i.bedrockConnectUrl !== undefined) await setSetting(db, SERVER_KEYS.connectUrl, validateConnectUrl(i.bedrockConnectUrl));
  if (i.motd !== undefined) await setSetting(db, SERVER_KEYS.motd, i.motd.trim().slice(0, 400));
  cache.clear();
}

// ---------------------------------------------------------------------- pinging
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb");
}

/** Looks the name up and refuses addresses inside a private network (this page must not be usable to probe one). */
async function resolvePublic(host: string, allowPrivate: boolean): Promise<string> {
  const list = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  const ok = list.find((a) => allowPrivate || !isPrivateAddress(a.address));
  if (!ok) throw new Error("no public address");
  return ok.address;
}

const varint = (n: number): Buffer => { const out: number[] = []; let v = n >>> 0; do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v); return Buffer.from(out); };
function readVarint(buf: Buffer, at: number): { value: number; next: number } | null {
  let value = 0, shift = 0, i = at;
  for (;;) { if (i >= buf.length || shift > 28) return null; const b = buf[i++]!; value |= (b & 0x7f) << shift; if (!(b & 0x80)) return { value, next: i }; shift += 7; }
}
const packet = (id: number, body: Buffer) => { const p = Buffer.concat([varint(id), body]); return Buffer.concat([varint(p.length), p]); };

function motdText(d: unknown): string {
  if (typeof d === "string") return d;
  if (d && typeof d === "object") {
    const o = d as { text?: unknown; extra?: unknown[] };
    return (typeof o.text === "string" ? o.text : "") + (Array.isArray(o.extra) ? o.extra.map(motdText).join("") : "");
  }
  return "";
}
const cleanMotd = (s: string) => s.replace(/§./g, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

/** Minecraft Java "server list ping". Never throws: a server that does not answer is simply offline. */
export function pingJava(host: string, port: number, opts: { timeoutMs?: number; allowPrivate?: boolean } = {}): Promise<PingResult> {
  const timeoutMs = opts.timeoutMs ?? 2500;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: PingResult) => { if (!done) { done = true; sock?.destroy(); resolve(r); } };
    let sock: net.Socket | undefined;
    resolvePublic(host, opts.allowPrivate === true).then((ip) => {
      if (done) return;
      sock = net.connect({ host: ip, port });
      sock.setTimeout(timeoutMs, () => finish({ online: false }));
      sock.on("error", () => finish({ online: false }));
      const hostBuf = Buffer.from(host, "utf8");
      const port2 = Buffer.alloc(2); port2.writeUInt16BE(port);
      sock.on("connect", () => {
        sock!.write(Buffer.concat([packet(0x00, Buffer.concat([varint(765), varint(hostBuf.length), hostBuf, port2, varint(1)])), packet(0x00, Buffer.alloc(0))]));
      });
      let buf = Buffer.alloc(0);
      sock.on("data", (c: Buffer) => {
        buf = Buffer.concat([buf, c]);
        if (buf.length > 262144) return finish({ online: false });
        const len = readVarint(buf, 0); if (!len || buf.length < len.next + len.value) return;
        const id = readVarint(buf, len.next); const sl = id && readVarint(buf, id.next);
        if (!id || !sl || id.value !== 0) return finish({ online: false });
        const json = buf.subarray(sl.next, sl.next + sl.value).toString("utf8");
        try {
          const j = JSON.parse(json) as { version?: { name?: string }; players?: { online?: number; max?: number }; description?: unknown };
          finish({ online: true, players: Number.isInteger(j.players?.online) ? j.players!.online : undefined, max: Number.isInteger(j.players?.max) ? j.players!.max : undefined,
            version: typeof j.version?.name === "string" ? cleanMotd(j.version.name).slice(0, 40) : undefined, motd: cleanMotd(motdText(j.description)), motdRich: motdSegments(j.description) });
        } catch { finish({ online: false }); }
      });
    }).catch(() => finish({ online: false }));
  });
}

const RAKNET_MAGIC = Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex");
/** Bedrock "unconnected ping" (UDP). Never throws. Some hosts block UDP, then this simply says offline. */
export function pingBedrock(host: string, port: number, opts: { timeoutMs?: number; allowPrivate?: boolean } = {}): Promise<PingResult> {
  const timeoutMs = opts.timeoutMs ?? 2500;
  return new Promise((resolve) => {
    let done = false;
    let sock: dgram.Socket | undefined;
    const finish = (r: PingResult) => { if (!done) { done = true; clearTimeout(timer); try { sock?.close(); } catch { /* already closed */ } resolve(r); } };
    const timer = setTimeout(() => finish({ online: false }), timeoutMs);
    resolvePublic(host, opts.allowPrivate === true).then((ip) => {
      if (done) return;
      sock = dgram.createSocket(net.isIPv6(ip) ? "udp6" : "udp4");
      sock.on("error", () => finish({ online: false }));
      sock.on("message", (m) => {
        if (m[0] !== 0x1c || m.length < 35) return finish({ online: false });
        const len = m.readUInt16BE(33);
        const parts = m.subarray(35, 35 + len).toString("utf8").split(";");   // MCPE;motd;protocol;version;online;max;...
        const n = (s?: string) => { const v = Number(s); return Number.isInteger(v) ? v : undefined; };
        const lines = [parts[1], parts[7]].filter((x): x is string => !!x && x.trim() !== "");
        finish({ online: parts[0] === "MCPE" || parts[0] === "MCEE", motd: cleanMotd(lines.join(" ")), motdRich: motdSegments(lines.join("\n")), version: cleanMotd(parts[3] ?? "").slice(0, 40), players: n(parts[4]), max: n(parts[5]) });
      });
      const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Date.now()));
      const guid = Buffer.alloc(8); guid.writeBigUInt64BE(0x1234567890abcdefn);
      sock.send(Buffer.concat([Buffer.from([0x01]), t, RAKNET_MAGIC, guid]), port, ip, (err) => { if (err) finish({ online: false }); });
    }).catch(() => finish({ online: false }));
  });
}

// Answers are kept for 30 seconds so a busy home page does not ping the game server on every visit.
const cache = new Map<string, { at: number; r: PingResult }>();
async function cached(key: string, fn: () => Promise<PingResult>): Promise<PingResult> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.r;
  const r = await fn();
  cache.set(key, { at: Date.now(), r });
  return r;
}

export async function liveStatus(info: ServerInfo): Promise<{ java: PingResult | null; bedrock: PingResult | null }> {
  if (!info.showStatus) return { java: null, bedrock: null };
  const j = info.javaAddress ? parseAddress(info.javaAddress, DEFAULT_JAVA_PORT) : null;
  const b = info.bedrockAddress ? { host: info.bedrockAddress, port: info.bedrockPort } : null;
  const [java, bedrock] = await Promise.all([
    j ? cached(`j:${j.host}:${j.port}`, () => pingJava(j.host, j.port)) : null,
    b ? cached(`b:${b.host}:${b.port}`, () => pingBedrock(b.host, b.port)) : null,
  ]);
  return { java, bedrock };
}
