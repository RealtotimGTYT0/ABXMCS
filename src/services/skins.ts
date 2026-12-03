import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import { PNG } from "pngjs";
import type { Db } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { isPrivateAddress } from "./server-info.ts";

export const SKIN_MAX_BYTES = 100_000;
export const SKIN_COOLDOWN_MS = 30_000;
export type SkinSource = { type: "MOJANG"; value: string } | { type: "URL"; value: string };

/** Downloads bytes from an https address. Injectable so tests never touch the network. */
export type Getter = (url: string, maxBytes: number) => Promise<Buffer>;

/**
 * Safe download: https only, no redirects, the address must resolve to a public IP (and we connect to exactly that IP,
 * so the name cannot be switched to a private one in between), small size limit, short timeout.
 */
export const safeGet: Getter = async (rawUrl, maxBytes) => {
  let u: URL;
  try { u = new URL(rawUrl); } catch { throw new AppError("VALIDATION", "That is not a valid link"); }
  if (u.protocol !== "https:" || u.username || u.password) throw new AppError("VALIDATION", "The link must start with https://");
  if (u.port && u.port !== "443") throw new AppError("VALIDATION", "The link must use the normal https port");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await dns.lookup(host, { all: true }).catch(() => []);
  const ok = addrs.find((a) => !isPrivateAddress(a.address));
  if (!ok) throw new AppError("VALIDATION", "Could not reach that link");
  return new Promise<Buffer>((resolve, reject) => {
    const fail = (m: string) => reject(new AppError("VALIDATION", m));
    const req = https.request({
      host, port: 443, path: u.pathname + u.search, method: "GET", timeout: 5000, headers: { "user-agent": "TokenStore-skin/1", accept: "image/png,application/json" },
      lookup: ((_h: string, _o: unknown, cb: (e: Error | null, a: string, f: number) => void) => cb(null, ok.address, ok.family)) as never,
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return fail(`That link did not give a picture (error ${res.statusCode})`); }
      const len = Number(res.headers["content-length"] ?? 0);
      if (len > maxBytes) { res.resume(); return fail("That file is too big"); }
      const chunks: Buffer[] = []; let n = 0;
      res.on("data", (c: Buffer) => { n += c.length; if (n > maxBytes) { req.destroy(); fail("That file is too big"); } else chunks.push(c); });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", () => fail("Could not download that link"));
    });
    req.on("timeout", () => { req.destroy(); fail("That link took too long to answer"); });
    req.on("error", () => fail("Could not download that link"));
    req.end();
  });
};

/** Checks that bytes are a real 64x64 or 64x32 skin PNG and returns a clean 64x64 copy (old 64x32 skins are padded). */
export function normalizeSkinPng(buf: Buffer): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) throw new AppError("VALIDATION", "That is not a PNG picture");
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);   // read the size before decoding, so a tiny file cannot expand into something huge
  if (w !== 64 || (h !== 64 && h !== 32)) throw new AppError("VALIDATION", `A skin must be 64x64 pixels (or the old 64x32). Yours is ${w}x${h}`);
  let src: PNG;
  try { src = PNG.sync.read(buf); } catch { throw new AppError("VALIDATION", "That PNG picture is damaged"); }
  const out = new PNG({ width: 64, height: 64 });   // starts fully transparent
  PNG.bitblt(src, out, 0, 0, 64, h, 0, 0);
  return PNG.sync.write(out);
}

const MC_NAME = /^[A-Za-z0-9_]{3,16}$/;

/** A Mojang (paid account) username -> that account's current skin image. */
export async function mojangSkin(username: string, get: Getter = safeGet): Promise<Buffer> {
  if (!MC_NAME.test(username)) throw new AppError("VALIDATION", "That is not a Minecraft username");
  let id: string;
  try { id = String((JSON.parse((await get(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`, 5000)).toString("utf8")) as { id?: string }).id ?? ""); }
  catch { throw new AppError("VALIDATION", `No paid Minecraft account called "${username}" was found`); }
  if (!/^[0-9a-f]{32}$/i.test(id)) throw new AppError("VALIDATION", `No paid Minecraft account called "${username}" was found`);
  let url = "";
  try {
    const prof = JSON.parse((await get(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`, 20000)).toString("utf8")) as { properties?: { name: string; value: string }[] };
    const tex = prof.properties?.find((p) => p.name === "textures");
    url = (JSON.parse(Buffer.from(tex?.value ?? "", "base64").toString("utf8")) as { textures?: { SKIN?: { url?: string } } }).textures?.SKIN?.url ?? "";
  } catch { throw new AppError("VALIDATION", "Mojang did not give us that skin. Try again in a minute"); }
  if (!/^https:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]{20,80}$/i.test(url)) throw new AppError("VALIDATION", `"${username}" uses a default skin, so there is no picture to copy`);
  return get(url, SKIN_MAX_BYTES);
}

export async function setSkin(db: Db, mcAccountId: string, source: SkinSource, get: Getter = safeGet, now: Date = new Date()): Promise<void> {
  const value = source.value.trim();
  if (!value || value.length > 300) throw new AppError("VALIDATION", "Please type a Minecraft username or a link to a skin picture");
  const prev = await db.skin.findUnique({ where: { mcAccountId }, select: { updatedAt: true, sourceType: true } });
  if (prev && (prev.sourceType === "MOJANG" || prev.sourceType === "URL") && now.getTime() - prev.updatedAt.getTime() < SKIN_COOLDOWN_MS) throw new AppError("VALIDATION", "Please wait half a minute before changing your skin again");
  const raw = source.type === "MOJANG" ? await mojangSkin(value, get) : await get(value, SKIN_MAX_BYTES);
  const png = normalizeSkinPng(raw);
  await db.skin.upsert({
    where: { mcAccountId },
    create: { mcAccountId, png: new Uint8Array(png), sourceType: source.type, sourceValue: value, updatedAt: now },
    update: { png: new Uint8Array(png), sourceType: source.type, sourceValue: value, updatedAt: now },
  });
}

export async function clearSkin(db: Db, mcAccountId: string): Promise<void> { await db.skin.deleteMany({ where: { mcAccountId } }); }

/** Which of these accounts have a skin, and when it last changed (to refresh browser caches). */
export async function skinVersions(db: Db, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await db.skin.findMany({ where: { mcAccountId: { in: ids } }, select: { mcAccountId: true, updatedAt: true } });
  return new Map(rows.map((r) => [r.mcAccountId, r.updatedAt.getTime()]));
}

// ------------------------------------------------------------------ automatic default skin (profile picture)
const TEXTURE_URL = /^https:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]{20,80}$/i;
export const AUTO_RECHECK_MS = 6 * 3_600_000;

/** The skin picture address inside a "textures" value (base64 JSON, the format Mojang and SkinRestorer both use). Only textures.minecraft.net is accepted. */
export function textureUrl(valueB64: string): string | null {
  try {
    const url = (JSON.parse(Buffer.from(valueB64, "base64").toString("utf8")) as { textures?: { SKIN?: { url?: string } } }).textures?.SKIN?.url ?? "";
    const https = url.replace(/^http:\/\//i, "https://");   // old SkinRestorer data uses http://
    return TEXTURE_URL.test(https) ? https : null;
  } catch { return null; }
}

/** Paid (online-mode) Minecraft UUIDs are version 4; offline-mode UUIDs are version 3, so Mojang cannot know them. */
export const isPremiumUuid = (uuid: string): boolean => uuid.replace(/-/g, "").charAt(12) === "4";

/** Mojang's skin for this exact UUID, or null. */
export async function mojangSkinUrlByUuid(uuid: string, get: Getter = safeGet): Promise<string | null> {
  const id = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  try {
    const prof = JSON.parse((await get(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`, 20000)).toString("utf8")) as { properties?: { name: string; value: string }[] };
    const tex = prof.properties?.find((p) => p.name === "textures");
    return tex ? textureUrl(tex.value) : null;
  } catch { return null; }
}

export type AutoSkinResult = "UUID" | "SKINREST" | "KEPT" | "NONE";

/**
 * The default profile picture: the player's own skin. Order: (1) a skin the player chose themselves is never touched,
 * (2) the skin Mojang has for their UUID (paid accounts), (3) the skin SkinRestorer gave them in game (offline-mode accounts, or paid accounts Mojang does not answer for).
 * Called when the plugin reports a player joining. Network work only happens when something could have changed.
 */
export async function autoSkin(db: Db, acct: { id: string; mcUuid: string }, srTextures: string | undefined, get: Getter = safeGet, now: Date = new Date()): Promise<AutoSkinResult> {
  const existing = await db.skin.findUnique({ where: { mcAccountId: acct.id }, select: { sourceType: true, sourceValue: true, updatedAt: true } });
  if (existing && (existing.sourceType === "MOJANG" || existing.sourceType === "URL")) return "KEPT";
  let url: string | null = null, type: "UUID" | "SKINREST" = "UUID";
  if (isPremiumUuid(acct.mcUuid)) {
    if (existing && now.getTime() - existing.updatedAt.getTime() < AUTO_RECHECK_MS) return "KEPT";   // ask Mojang at most every 6 hours
    url = await mojangSkinUrlByUuid(acct.mcUuid, get);
  }
  if (!url && srTextures) { url = textureUrl(srTextures); type = "SKINREST"; }
  if (!url) return existing ? "KEPT" : "NONE";
  if (existing && existing.sourceValue === url) {
    if (existing.sourceType === type) { if (type === "UUID") await db.skin.update({ where: { mcAccountId: acct.id }, data: { updatedAt: now } }); return "KEPT"; }
  }
  const png = normalizeSkinPng(await get(url, SKIN_MAX_BYTES));
  await db.skin.upsert({
    where: { mcAccountId: acct.id },
    create: { mcAccountId: acct.id, png: new Uint8Array(png), sourceType: type, sourceValue: url, updatedAt: now },
    update: { png: new Uint8Array(png), sourceType: type, sourceValue: url, updatedAt: now },
  });
  return type;
}
