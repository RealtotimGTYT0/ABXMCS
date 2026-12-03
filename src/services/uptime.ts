import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "../lib/db.ts";
import { DEFAULT_JAVA_PORT, parseAddress, pingBedrock, pingJava, type ServerInfo } from "./server-info.ts";

/** BACKUP = heartbeat from a backup server (kept apart so it never makes the main server look online). */
export type Source = "PLUGIN" | "JAVA" | "BEDROCK" | "BACKUP";
export const BUCKET_MS = 5 * 60_000;
export const KEEP_DAYS = 35;
/** The plugin sends a heartbeat every minute; it counts as online while the last one is younger than this. */
export const HEARTBEAT_FRESH_MS = 150_000;
const THROTTLE_MS = 20_000;

export interface CheckInput { source: Source; up: boolean; players?: number; maxPlayers?: number; tps?: number; at?: Date }

export async function recordCheck(db: Db, c: CheckInput): Promise<void> {
  const at = c.at ?? new Date();
  await db.uptimeCheck.create({ data: { at, source: c.source, up: c.up, players: c.players ?? null, maxPlayers: c.maxPlayers ?? null, tps: c.tps ?? null } });
  if (Math.random() < 0.01) await db.uptimeCheck.deleteMany({ where: { at: { lt: new Date(at.getTime() - KEEP_DAYS * 86_400_000) } } });
}

// ---------------------------------------------------------------------- probe address (for UptimeRobot and similar)
export function probeToken(): string | null {
  const secret = process.env.TOKENSTORE_SERVER_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret).update("uptime-probe-v1").digest("hex").slice(0, 32);
}
export function probeKeyOk(key: string | null): boolean {
  const want = probeToken();
  if (!want || !key || key.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(key), Buffer.from(want));
}

/** Pings the Java and Bedrock addresses now and records the answers. At most once every 20 seconds, whoever asks. */
export async function runProbe(db: Db, info: ServerInfo, now: Date = new Date()): Promise<{ java: boolean | null; bedrock: boolean | null; throttled: boolean }> {
  const last = await db.uptimeCheck.findFirst({ where: { source: { in: ["JAVA", "BEDROCK"] } }, orderBy: { at: "desc" }, select: { at: true } });
  const latest = async (s: Source) => (await db.uptimeCheck.findFirst({ where: { source: s }, orderBy: { at: "desc" }, select: { up: true } }))?.up ?? null;
  if (last && now.getTime() - last.at.getTime() < THROTTLE_MS) return { java: await latest("JAVA"), bedrock: await latest("BEDROCK"), throttled: true };
  let java: boolean | null = null, bedrock: boolean | null = null;
  const jobs: Promise<void>[] = [];
  if (info.javaAddress) {
    const a = parseAddress(info.javaAddress, DEFAULT_JAVA_PORT);
    jobs.push(pingJava(a.host, a.port).then((r) => { java = r.online; return recordCheck(db, { source: "JAVA", up: r.online, players: r.players, maxPlayers: r.max, at: now }); }));
  }
  if (info.bedrockAddress) jobs.push(pingBedrock(info.bedrockAddress, info.bedrockPort).then((r) => { bedrock = r.online; return recordCheck(db, { source: "BEDROCK", up: r.online, players: r.players, maxPlayers: r.max, at: now }); }));
  await Promise.all(jobs);
  return { java, bedrock, throttled: false };
}

// ---------------------------------------------------------------------- numbers for the admin page
export type State = "up" | "down" | "none";
export interface Summary { states: State[]; pct: number | null }

/**
 * buckets: bucket number -> was it up at least once. `nowIdx` is the bucket of "now". The last `count` buckets are looked at.
 * The plugin sends a heartbeat every minute, so a bucket with no heartbeat is DOWN (once the first heartbeat has been seen).
 * For probes, a bucket with no check at all is unknown ("none"). The current, unfinished bucket is "none" if it has nothing yet.
 */
export function summarize(buckets: Map<number, boolean>, nowIdx: number, count: number, firstIdx: number | null, heartbeat: boolean): Summary {
  const states: State[] = [];
  let up = 0, down = 0;
  for (let i = nowIdx - count + 1; i <= nowIdx; i++) {
    const b = buckets.get(i);
    let s: State;
    if (b === true) s = "up";
    else if (b === false) s = "down";
    else if (heartbeat && firstIdx !== null && i >= firstIdx && i < nowIdx) s = "down";
    else s = "none";
    states.push(s);
    if (s === "up") up++; else if (s === "down") down++;
  }
  return { states, pct: up + down === 0 ? null : Math.round((up / (up + down)) * 10000) / 100 };
}

export interface Incident { start: Date; minutes: number }
/** Runs of "down" buckets, newest first. */
export function incidents(states: State[], nowIdx: number): Incident[] {
  const out: Incident[] = [];
  const base = nowIdx - states.length + 1;
  for (let i = 0; i < states.length; i++) {
    if (states[i] !== "down") continue;
    let j = i; while (j + 1 < states.length && states[j + 1] === "down") j++;
    out.push({ start: new Date((base + i) * BUCKET_MS), minutes: (j - i + 1) * 5 });
    i = j;
  }
  return out.reverse();
}

/** Plain Prisma reads, grouped here in code (no hand-written SQL, so nothing depends on the database's time zone or driver quirks). */
async function bucketMap(db: Db, source: Source, from: Date): Promise<Map<number, boolean>> {
  const map = new Map<number, boolean>();
  let cursor: bigint | null = null;
  for (;;) {
    const rows: { id: bigint; at: Date; up: boolean }[] = await db.uptimeCheck.findMany({
      where: { source, at: { gte: from }, ...(cursor !== null ? { id: { gt: cursor } } : {}) },
      select: { id: true, at: true, up: true }, orderBy: { id: "asc" }, take: 10_000,
    });
    for (const r of rows) { const k = Math.floor(r.at.getTime() / BUCKET_MS); map.set(k, (map.get(k) ?? false) || r.up); }
    if (rows.length < 10_000) return map;
    cursor = rows[rows.length - 1]!.id;
  }
}

export interface SourceView {
  source: Source; current: "up" | "down" | "none"; lastAt: Date | null; players: number | null; maxPlayers: number | null; tps: number | null;
  day: Summary; week: Summary; month: Summary; incidents: Incident[];
}

export async function overview(db: Db, source: Source, now: Date = new Date()): Promise<SourceView> {
  const nowIdx = Math.floor(now.getTime() / BUCKET_MS);
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const map = await bucketMap(db, source, from);
  const first = await db.uptimeCheck.findFirst({ where: { source }, orderBy: { at: "asc" }, select: { at: true } });
  const firstIdx = first ? Math.floor(first.at.getTime() / BUCKET_MS) : null;
  const hb = source === "PLUGIN";
  const last = await db.uptimeCheck.findFirst({ where: { source }, orderBy: { at: "desc" } });
  let current: SourceView["current"] = "none";
  if (last) current = hb ? (now.getTime() - last.at.getTime() <= HEARTBEAT_FRESH_MS ? "up" : "down") : (last.up ? "up" : "down");
  const week = summarize(map, nowIdx, 7 * 288, firstIdx, hb);
  return {
    source, current, lastAt: last?.at ?? null, players: last?.players ?? null, maxPlayers: last?.maxPlayers ?? null, tps: last?.tps ?? null,
    day: summarize(map, nowIdx, 288, firstIdx, hb), week, month: summarize(map, nowIdx, 30 * 288, firstIdx, hb),
    incidents: incidents(week.states, nowIdx).slice(0, 15),
  };
}
