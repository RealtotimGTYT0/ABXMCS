import { randomInt } from "node:crypto";
import type { Db, Tx } from "../lib/db.ts";
import { isUniqueViolation } from "../lib/db.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError } from "../lib/errors.ts";
import { normalizeUuid } from "./accounts.ts";

type Actor = { actorUserId?: string | null; actorLabel?: string | null };
const SLUG = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const MAX_EVENT_BALANCE = 2_000_000_000;
export const MAX_VOUCHERS_AT_ONCE = 200;

export interface EventLike { enabled: boolean; startsAt: Date; endsAt: Date }
/** On sale only while it is switched on and "now" is between the start and the end. */
export const isEventActive = (e: EventLike, now: Date = new Date()): boolean => e.enabled && e.startsAt <= now && now < e.endsAt;

const clean = (v: string, what: string, max: number): string => {
  const t = v.trim();
  if (t.length < 1 || t.length > max || /[\u0000-\u001f<>]/.test(t)) throw new AppError("VALIDATION", `${what} must be 1 to ${max} characters, without < > or control characters`);
  return t;
};
const date = (v: Date | string, what: string): Date => {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) throw new AppError("VALIDATION", `${what} is not a valid date`);
  return d;
};

/** "2026-10-25" (start = 00:00 UTC, end = the end of that day) or a full date and time such as "2026-10-25T18:30" (UTC). */
export function parseEventDate(v: string, isEnd: boolean): Date {
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const d = new Date(`${t}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) throw new AppError("VALIDATION", `"${t}" is not a real date`);
    return isEnd ? new Date(d.getTime() + 86_400_000) : d;
  }
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(Z)?$/.test(t)) {
    const d = new Date(t.replace(" ", "T").replace(/Z?$/, "Z"));
    if (!Number.isNaN(d.getTime())) return d;
  }
  throw new AppError("VALIDATION", `Use a date like 2026-10-31 (or 2026-10-31T18:00), not "${t}"`);
}

export interface EventInput { slug: string; name?: string; tokenName?: string; startsAt: Date | string; endsAt: Date | string; enabled?: boolean }

export async function saveEvent(db: Db, p: EventInput, actor: Actor, opts: { create: boolean }) {
  const slug = p.slug.trim().toLowerCase();
  if (!SLUG.test(slug)) throw new AppError("VALIDATION", "Event id: small letters, digits, _ and - only (max 32), like halloween");
  const startsAt = date(p.startsAt, "Start date"), endsAt = date(p.endsAt, "End date");
  if (endsAt <= startsAt) throw new AppError("VALIDATION", "The end must be after the start");
  if (endsAt.getTime() - startsAt.getTime() > 400 * 86_400_000) throw new AppError("VALIDATION", "An event can last at most 400 days");
  const existing = await db.shopEvent.findUnique({ where: { slug } });
  if (opts.create && existing) throw new AppError("INVALID_STATE", `Event "${slug}" already exists`);
  if (!opts.create && !existing) throw new AppError("NOT_FOUND", `No event called "${slug}"`);
  if (opts.create && (await db.shopEvent.count()) >= 100) throw new AppError("VALIDATION", "At most 100 events");
  const name = clean(p.name ?? existing?.name ?? slug, "Name", 64);
  const tokenName = clean(p.tokenName ?? existing?.tokenName ?? `${name} Tokens`, "Token name", 40);
  const enabled = p.enabled ?? existing?.enabled ?? true;
  return db.$transaction(async (tx) => {
    const e = existing
      ? await tx.shopEvent.update({ where: { id: existing.id }, data: { name, tokenName, startsAt, endsAt, enabled } })
      : await tx.shopEvent.create({ data: { slug, name, tokenName, startsAt, endsAt, enabled } });
    await writeAudit(tx, { ...actor, action: existing ? "event.update" : "event.create", targetType: "event", targetId: e.id, details: { slug, enabled } });
    return e;
  });
}

export async function setEventEnabled(db: Db, slugIn: string, enabled: boolean, actor: Actor) {
  const e = await db.shopEvent.findUnique({ where: { slug: slugIn.trim().toLowerCase() } });
  if (!e) throw new AppError("NOT_FOUND", `No event called "${slugIn}"`);
  return db.$transaction(async (tx) => {
    const u = await tx.shopEvent.update({ where: { id: e.id }, data: { enabled } });
    await writeAudit(tx, { ...actor, action: enabled ? "event.enable" : "event.disable", targetType: "event", targetId: e.id, details: { slug: e.slug } });
    return u;
  });
}

/** Only an event nobody has used can be deleted; otherwise switch it off. */
export async function deleteEvent(db: Db, slugIn: string, actor: Actor) {
  const e = await db.shopEvent.findUnique({ where: { slug: slugIn.trim().toLowerCase() }, include: { _count: { select: { balances: true, vouchers: true, products: true } } } });
  if (!e) throw new AppError("NOT_FOUND", `No event called "${slugIn}"`);
  const used = await db.purchase.count({ where: { eventId: e.id } });
  if (used > 0 || e._count.balances > 0) throw new AppError("INVALID_STATE", "Players already used this event, so it can't be deleted. Switch it off instead.");
  if (e._count.products > 0) throw new AppError("INVALID_STATE", "Items still belong to this event. Delete or change them first.");
  await db.$transaction(async (tx) => {
    await tx.shopEvent.delete({ where: { id: e.id } });
    await writeAudit(tx, { ...actor, action: "event.delete", targetType: "event", targetId: e.id, details: { slug: e.slug } });
  });
}

export async function listEvents(db: Db, now: Date = new Date()) {
  const rows = await db.shopEvent.findMany({ orderBy: [{ startsAt: "desc" }], include: { _count: { select: { products: { where: { deletedAt: null } } } } } });
  const counts = await db.eventVoucher.groupBy({ by: ["eventId", "redeemedAt"], _count: true, where: {} }).catch(() => []);
  return rows.map((e) => {
    const mine = counts.filter((c) => c.eventId === e.id);
    return {
      id: e.id, slug: e.slug, name: e.name, tokenName: e.tokenName, startsAt: e.startsAt, endsAt: e.endsAt, enabled: e.enabled,
      active: isEventActive(e, now), status: !e.enabled ? "off" : now < e.startsAt ? "soon" : now >= e.endsAt ? "ended" : "live",
      products: e._count.products,
      vouchersLeft: mine.filter((c) => c.redeemedAt === null).reduce((a, c) => a + c._count, 0),
      vouchersUsed: mine.filter((c) => c.redeemedAt !== null).reduce((a, c) => a + c._count, 0),
    };
  });
}

// ---------------------------------------------------------------------- balances
/** Locks the row and returns the current event balance (0 if the player has none yet). */
export async function lockEventBalance(tx: Tx, mcAccountId: string, eventId: string): Promise<number> {
  await tx.$executeRaw`INSERT INTO event_balances (mc_account_id, event_id) VALUES (${mcAccountId}::uuid, ${eventId}::uuid) ON CONFLICT DO NOTHING`;
  const rows = await tx.$queryRaw<{ balance: number }[]>`SELECT balance FROM event_balances WHERE mc_account_id = ${mcAccountId}::uuid AND event_id = ${eventId}::uuid FOR UPDATE`;
  return rows[0]?.balance ?? 0;
}

/** Credits or debits event tokens. The caller must already hold the lock from lockEventBalance(). Same key twice = applied once. */
export async function applyEventLocked(tx: Tx, p: { mcAccountId: string; eventId: string; amount: number; kind: "VOUCHER" | "PURCHASE" | "REFUND" | "ADMIN"; reason: string; key: string }, current: number) {
  if (!Number.isSafeInteger(p.amount) || p.amount === 0) throw new AppError("VALIDATION", "Amount must be a whole number that is not zero");
  const prior = await tx.eventTransaction.findUnique({ where: { idempotencyKey: p.key } });
  if (prior) {
    if (prior.mcAccountId !== p.mcAccountId || prior.eventId !== p.eventId || prior.amount !== p.amount) throw new AppError("IDEMPOTENCY_CONFLICT", "That key was already used for a different operation");
    return { applied: false, balance: current };
  }
  const next = current + p.amount;
  if (next < 0) throw new AppError("INSUFFICIENT_FUNDS", `Not enough event tokens (have ${current}, need ${-p.amount})`);
  if (next > MAX_EVENT_BALANCE) throw new AppError("VALIDATION", "Balance would exceed the maximum");
  await tx.$executeRaw`UPDATE event_balances SET balance = ${next}, updated_at = now() WHERE mc_account_id = ${p.mcAccountId}::uuid AND event_id = ${p.eventId}::uuid`;
  await tx.eventTransaction.create({ data: { mcAccountId: p.mcAccountId, eventId: p.eventId, amount: p.amount, balanceAfter: next, kind: p.kind, reason: p.reason.slice(0, 255), idempotencyKey: p.key } });
  return { applied: true, balance: next };
}

/** Admin gives (or takes, with a negative number) event tokens. */
export async function adminChangeEventTokens(db: Db, p: { mcAccountId: string; slug: string; amount: number; key: string }, actor: Actor) {
  const e = await db.shopEvent.findUnique({ where: { slug: p.slug.trim().toLowerCase() } });
  if (!e) throw new AppError("NOT_FOUND", `No event called "${p.slug}"`);
  return db.$transaction(async (tx) => {
    if (!(await tx.minecraftAccount.findUnique({ where: { id: p.mcAccountId }, select: { id: true } }))) throw new AppError("NOT_FOUND", "Unknown player");
    const cur = await lockEventBalance(tx, p.mcAccountId, e.id);
    const r = await applyEventLocked(tx, { mcAccountId: p.mcAccountId, eventId: e.id, amount: p.amount, kind: "ADMIN", reason: `Admin ${p.amount > 0 ? "gave" : "took"} ${Math.abs(p.amount)}`, key: p.key }, cur);
    if (r.applied) await writeAudit(tx, { ...actor, action: "event.tokens", targetType: "account", targetId: p.mcAccountId, details: { event: e.slug, amount: p.amount } });
    return { balance: r.balance, tokenName: e.tokenName };
  });
}

/** The player's balance in every event that is running (or coming), for the website and /events. */
export async function eventBalancesOf(db: Db, mcAccountId: string, now: Date = new Date()) {
  const events = await db.shopEvent.findMany({ where: { enabled: true, endsAt: { gt: now } }, orderBy: { startsAt: "asc" } });
  const bal = await db.eventBalance.findMany({ where: { mcAccountId, eventId: { in: events.map((e) => e.id) } } });
  return events.map((e) => ({ slug: e.slug, name: e.name, tokenName: e.tokenName, startsAt: e.startsAt, endsAt: e.endsAt, active: isEventActive(e, now), balance: bal.find((b) => b.eventId === e.id)?.balance ?? 0 }));
}

export interface EventTopRow { rank: number; username: string; balance: number }

/** Top holders of one event's tokens. Hidden and leaderboard-banned players are left out, like the main leaderboard. */
export async function eventTop(db: Db, eventId: string, limit: number): Promise<EventTopRow[]> {
  const n = Math.min(Math.max(Math.trunc(limit), 1), 25);
  const rows = await db.$queryRaw<{ username: string; balance: number }[]>`
    SELECT a.username, b.balance
      FROM event_balances b
      JOIN minecraft_accounts a ON a.id = b.mc_account_id
     WHERE b.event_id = ${eventId}::uuid AND b.balance > 0 AND NOT a.lb_hidden AND NOT a.lb_banned
     ORDER BY b.balance DESC, a.username ASC
     LIMIT ${n}`;
  return rows.map((r, i) => ({ rank: i + 1, username: r.username, balance: r.balance }));
}

/**
 * Everything the plugin's event placeholders need in ONE call: the running or upcoming events, the event-token balance of each
 * given player, and (when topSize > 0) the top holders of each event that is running.
 */
export async function eventSnapshot(db: Db, mcUuids: string[], topSize: number, now: Date = new Date()) {
  const events = await db.shopEvent.findMany({ where: { enabled: true, endsAt: { gt: now } }, orderBy: { startsAt: "asc" } });
  const uuids = mcUuids.map((u) => normalizeUuid(u));
  const accounts = uuids.length ? await db.minecraftAccount.findMany({ where: { mcUuid: { in: uuids } }, select: { id: true, mcUuid: true } }) : [];
  const bals = accounts.length && events.length
    ? await db.eventBalance.findMany({ where: { mcAccountId: { in: accounts.map((a) => a.id) }, eventId: { in: events.map((e) => e.id) } } }) : [];
  const balances: Record<string, Record<string, number>> = {};
  for (const a of accounts) {
    const mine: Record<string, number> = {};
    for (const e of events) { const b = bals.find((x) => x.mcAccountId === a.id && x.eventId === e.id); if (b && b.balance > 0) mine[e.slug] = b.balance; }
    balances[a.mcUuid] = mine;
  }
  const out = [];
  for (const e of events) {
    const active = isEventActive(e, now);
    out.push({
      slug: e.slug, name: e.name, tokenName: e.tokenName, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString(), active,
      top: active && topSize > 0 ? await eventTop(db, e.id, topSize) : [],
    });
  }
  return { events: out, balances };
}

/**
 * Everybody's balances in one list (richest first, at most `limit`), so a leaderboard plugin such as AJLeaderboards can read
 * the value of players who are offline. Event tokens come with it, by event id. Nothing private: just uuid and numbers.
 */
export async function allBalances(db: Db, limit: number) {
  const rows = await db.tokenBalance.findMany({ orderBy: { balance: "desc" }, take: limit, include: { account: { select: { mcUuid: true } } } });
  const evRows = await db.eventBalance.findMany({ where: { balance: { gt: 0 } }, include: { event: { select: { slug: true } }, } });
  const byAccount = new Map<string, Record<string, number>>();
  for (const e of evRows) { const m = byAccount.get(e.mcAccountId) ?? {}; m[e.event.slug] = e.balance; byAccount.set(e.mcAccountId, m); }
  const out = new Map<string, { u: string; b: number; e: Record<string, number> }>();
  for (const r of rows) out.set(r.mcAccountId, { u: r.account.mcUuid, b: r.balance, e: byAccount.get(r.mcAccountId) ?? {} });
  const missing = [...byAccount.keys()].filter((id) => !out.has(id)).slice(0, limit);
  if (missing.length) {
    const accs = await db.minecraftAccount.findMany({ where: { id: { in: missing } }, select: { id: true, mcUuid: true } });
    for (const a of accs) out.set(a.id, { u: a.mcUuid, b: 0, e: byAccount.get(a.id) ?? {} });
  }
  return { rows: [...out.values()] };
}

// ---------------------------------------------------------------------- vouchers
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I
const block = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const prefixOf = (slug: string) => slug.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

/** Makes single-use codes like HALLOWEENV-7K3Q-M9PA, each worth `tokens` event tokens. */
export async function createVouchers(db: Db, p: { slug: string; count: number; tokens: number }, actor: Actor): Promise<string[]> {
  const e = await db.shopEvent.findUnique({ where: { slug: p.slug.trim().toLowerCase() } });
  if (!e) throw new AppError("NOT_FOUND", `No event called "${p.slug}"`);
  if (!Number.isInteger(p.count) || p.count < 1 || p.count > MAX_VOUCHERS_AT_ONCE) throw new AppError("VALIDATION", `Make 1 to ${MAX_VOUCHERS_AT_ONCE} vouchers at a time`);
  if (!Number.isInteger(p.tokens) || p.tokens < 1 || p.tokens > 100_000) throw new AppError("VALIDATION", "A voucher is worth 1 to 100000 event tokens");
  const codes = new Set<string>();
  while (codes.size < p.count) codes.add(`${prefixOf(e.slug)}V-${block(4)}-${block(4)}`);
  const list = [...codes];
  await db.$transaction(async (tx) => {
    const r = await tx.eventVoucher.createMany({ data: list.map((code) => ({ eventId: e.id, code, tokens: p.tokens, createdBy: actor.actorLabel ?? null })), skipDuplicates: true });
    if (r.count !== list.length) throw new AppError("INTERNAL", "A code clashed; please try again");
    await writeAudit(tx, { ...actor, action: "event.vouchers", targetType: "event", targetId: e.id, details: { count: list.length, tokens: p.tokens } });
  });
  return list;
}

export async function listVouchers(db: Db, slug: string, limit = 100) {
  const e = await db.shopEvent.findUnique({ where: { slug: slug.trim().toLowerCase() } });
  if (!e) throw new AppError("NOT_FOUND", `No event called "${slug}"`);
  return db.eventVoucher.findMany({ where: { eventId: e.id }, orderBy: [{ redeemedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: Math.min(limit, 500) });
}

export const normalizeVoucher = (raw: string): string => raw.trim().toUpperCase().replace(/\s+/g, "");

/** Turns a voucher into event tokens, once. Wrong, used and expired codes all fail with a clear message. */
export async function redeemVoucher(db: Db, p: { mcAccountId: string; code: string; now?: Date }): Promise<{ tokens: number; balance: number; eventName: string; tokenName: string }> {
  const code = normalizeVoucher(p.code);
  if (!/^[A-Z0-9]{1,12}V-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) throw new AppError("VALIDATION", "That doesn't look like a voucher code (example: HALLOWEENV-7K3Q-M9PA)");
  const now = p.now ?? new Date();
  try {
    return await db.$transaction(async (tx) => {
      if (!(await tx.minecraftAccount.findUnique({ where: { id: p.mcAccountId }, select: { id: true } }))) throw new AppError("NOT_FOUND", "Unknown player");
      const v = await tx.eventVoucher.findUnique({ where: { code }, include: { event: true } });
      if (!v) throw new AppError("NOT_FOUND", "Unknown voucher code");
      if (v.redeemedAt) throw new AppError("INVALID_STATE", "This voucher was already used");
      if (!v.event.enabled || now >= v.event.endsAt) throw new AppError("INVALID_STATE", `The ${v.event.name} event is over`);
      const claimed = await tx.$executeRaw`UPDATE event_vouchers SET redeemed_by = ${p.mcAccountId}::uuid, redeemed_at = now() WHERE id = ${v.id}::uuid AND redeemed_at IS NULL`;
      if (claimed !== 1) throw new AppError("INVALID_STATE", "This voucher was already used");
      const cur = await lockEventBalance(tx, p.mcAccountId, v.eventId);
      const r = await applyEventLocked(tx, { mcAccountId: p.mcAccountId, eventId: v.eventId, amount: v.tokens, kind: "VOUCHER", reason: `Voucher ${code}`, key: `voucher:${v.id}` }, cur);
      return { tokens: v.tokens, balance: r.balance, eventName: v.event.name, tokenName: v.event.tokenName };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("INVALID_STATE", "This voucher was already used");
    throw e;
  }
}
