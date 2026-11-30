import type { Db } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { writeAudit } from "../lib/audit.ts";
import { consume } from "../lib/rate-limit.ts";
import { getSetting, setSetting } from "./settings.ts";

export const MAX_COMMAND_LENGTH = 500;
export const KEEP_LINES = 5000;
/** A queued command nobody collected within this long is dropped, never run late. */
export const COMMAND_TTL_MS = 120_000;
export const WATCH_FRESH_MS = 30_000;
export const FAST_POLL_SECONDS = 2;
export const SLOW_POLL_SECONDS = 20;
const KEY_WATCH = "console.watch_at";
const KEY_COMMANDS_ON = "console.commands_enabled";

// Colour codes, ANSI escapes and other control characters never reach the page.
const CLEAN = /\u001b\[[0-9;?]*[ -/]*[@-~]|[§§][0-9a-fk-orx]|[\u0000-\u0008\u000b-\u001f\u007f]/gi;
export const cleanLine = (s: string): string => s.replace(CLEAN, "").replace(/\s+$/, "").slice(0, 1200);

export interface IncomingLine { at?: Date; level: string; text: string }
const LEVELS = new Set(["INFO", "WARN", "ERROR", "DEBUG", "FATAL", "TRACE"]);

export async function addLines(db: Db, lines: IncomingLine[], now: Date = new Date()): Promise<number> {
  const data = lines.map((l) => {
    const text = cleanLine(l.text);
    const lvl = l.level.toUpperCase().slice(0, 8);
    // the plugin's own clock is only trusted when it is close to ours
    const at = l.at && Math.abs(l.at.getTime() - now.getTime()) < 10 * 60_000 ? l.at : now;
    return { at, level: LEVELS.has(lvl) ? lvl : "INFO", text };
  }).filter((l) => l.text.length > 0);
  if (data.length === 0) return 0;
  await db.consoleLine.createMany({ data });
  if (Math.random() < 0.02) {
    const newest = await db.consoleLine.findFirst({ orderBy: { id: "desc" }, select: { id: true } });
    if (newest) await db.consoleLine.deleteMany({ where: { id: { lt: newest.id - BigInt(KEEP_LINES) } } });
    await db.consoleCommand.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 7 * 86_400_000) } } });
  }
  return data.length;
}

export async function commandsAllowed(db: Db): Promise<boolean> { return (await getSetting(db, KEY_COMMANDS_ON)) !== "0"; }
export async function setCommandsAllowed(db: Db, on: boolean, actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<void> {
  await db.$transaction(async (tx) => {
    await setSetting(tx, KEY_COMMANDS_ON, on ? "1" : "0");
    await writeAudit(tx, { ...actor, action: "console.commands", targetType: "console", details: { enabled: on } });
  });
}

export function validateCommand(raw: string): string {
  const c = raw.trim().replace(/^\/+/, "").trim();
  if (!c) throw new AppError("VALIDATION", "Type a command first");
  if (c.length > MAX_COMMAND_LENGTH) throw new AppError("VALIDATION", `Commands can be at most ${MAX_COMMAND_LENGTH} characters`);
  if (/[\u0000-\u001f\u007f]/.test(c)) throw new AppError("VALIDATION", "Commands must be a single line of plain text");
  return c;
}

/** An admin typed a command. It is written down (audit log) and waits for the plugin to pick it up. */
export async function queueCommand(db: Db, rawCommand: string, actor: { actorUserId?: string | null; actorLabel?: string | null; ip?: string | null }, now: Date = new Date()) {
  const command = validateCommand(rawCommand);
  if (!(await commandsAllowed(db))) throw new AppError("FORBIDDEN", "Running commands from the website is switched off");
  await consume(db, `console-cmd:${actor.actorUserId ?? actor.actorLabel ?? "?"}`, 30, 60, now);
  const waiting = await db.consoleCommand.count({ where: { status: "PENDING", createdAt: { gte: new Date(now.getTime() - COMMAND_TTL_MS) } } });
  if (waiting >= 20) throw new AppError("VALIDATION", "Too many commands are waiting; the server is not collecting them. Is it online?");
  return db.$transaction(async (tx) => {
    const row = await tx.consoleCommand.create({ data: { command, createdBy: (actor.actorLabel ?? "admin").slice(0, 64), createdAt: now } });
    await writeAudit(tx, { ...actor, action: "console.command", targetType: "console", targetId: row.id, details: { command } });
    return row;
  });
}

/** Plugin asks: anything for me? Gives out at most 5 fresh commands, each to exactly one caller. */
export async function claimCommands(db: Db, now: Date = new Date()): Promise<{ id: string; command: string }[]> {
  const cutoff = new Date(now.getTime() - COMMAND_TTL_MS);
  await db.consoleCommand.updateMany({ where: { status: "PENDING", createdAt: { lt: cutoff } }, data: { status: "EXPIRED", error: "The server did not pick it up in time, so it was not run" } });
  const pending = await db.consoleCommand.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, take: 5 });
  const out: { id: string; command: string }[] = [];
  for (const p of pending) {
    const r = await db.consoleCommand.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "SENT", sentAt: now } });
    if (r.count === 1) out.push({ id: p.id, command: p.command });
  }
  return out;
}

export async function recordResults(db: Db, results: { id: string; ok: boolean; error?: string }[], now: Date = new Date()): Promise<void> {
  for (const r of results) {
    await db.consoleCommand.updateMany({ where: { id: r.id, status: "SENT" }, data: { status: r.ok ? "DONE" : "FAILED", doneAt: now, error: r.ok ? null : (r.error ?? "failed").slice(0, 300) } });
  }
}

// ---- "is an admin looking?" decides how often the plugin talks to us (every 2 s while watched, every 20 s otherwise)
export async function markWatching(db: Db, now: Date = new Date()): Promise<void> {
  const last = Date.parse((await getSetting(db, KEY_WATCH)) ?? "");
  if (Number.isFinite(last) && now.getTime() - last < 8_000) return;
  await setSetting(db, KEY_WATCH, now.toISOString());
}
export async function nextPollSeconds(db: Db, now: Date = new Date()): Promise<number> {
  const last = Date.parse((await getSetting(db, KEY_WATCH)) ?? "");
  const watched = Number.isFinite(last) && now.getTime() - last < WATCH_FRESH_MS;
  if (watched) return FAST_POLL_SECONDS;
  const waiting = await db.consoleCommand.count({ where: { status: "PENDING" } });
  return waiting > 0 ? FAST_POLL_SECONDS : SLOW_POLL_SECONDS;
}

export interface FeedLine { id: string; at: string; level: string; text: string }
export interface FeedCommand { id: string; command: string; by: string; status: string; at: string; error: string | null }
/** What the admin page shows. `after` is the last line id it already has (0 = first load: newest 300 lines). */
export async function feed(db: Db, after: bigint, now: Date = new Date()): Promise<{ lines: FeedLine[]; commands: FeedCommand[]; lastId: string; pluginSeenSecondsAgo: number | null }> {
  let rows;
  if (after <= 0n) rows = (await db.consoleLine.findMany({ orderBy: { id: "desc" }, take: 300 })).reverse();
  else rows = await db.consoleLine.findMany({ where: { id: { gt: after } }, orderBy: { id: "asc" }, take: 500 });
  const cmds = await db.consoleCommand.findMany({ orderBy: { createdAt: "desc" }, take: 12 });
  const lastLine = rows.length ? rows[rows.length - 1]!.id : after;
  // the "server online" light borrows the uptime heartbeat; if that table is missing the console must still work
  const hb = await db.uptimeCheck.findFirst({ where: { source: "PLUGIN" }, orderBy: { at: "desc" }, select: { at: true } }).catch(() => null);
  return {
    lines: rows.map((r) => ({ id: r.id.toString(), at: r.at.toISOString(), level: r.level, text: r.text })),
    commands: cmds.map((c) => ({ id: c.id, command: c.command, by: c.createdBy.replace(/^web:/, ""), status: c.status, at: c.createdAt.toISOString(), error: c.error })),
    lastId: lastLine.toString(),
    pluginSeenSecondsAgo: hb ? Math.max(0, Math.round((now.getTime() - hb.at.getTime()) / 1000)) : null,
  };
}
