import type { Db } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { writeAudit } from "../lib/audit.ts";

export const KINDS = ["NEWS", "CHANGELOG"] as const;
export type Kind = (typeof KINDS)[number];
export const STYLES = ["INFO", "WARN", "GOOD"] as const;
export type Style = (typeof STYLES)[number];
type Actor = { actorUserId?: string | null; actorLabel?: string | null };

const one = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();

export interface PostInput { kind: string; title: string; body: string; pinned: boolean; published: boolean }
function checkPost(i: PostInput) {
  const kind = i.kind.toUpperCase() as Kind;
  if (!KINDS.includes(kind)) throw new AppError("VALIDATION", "Pick News or Change-log");
  const title = one(i.title).replace(/\s+/g, " ");
  if (title.length < 1 || title.length > 120) throw new AppError("VALIDATION", "The title must be 1 to 120 characters");
  const body = i.body.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (body.length < 1 || body.length > 8000) throw new AppError("VALIDATION", "The text must be 1 to 8000 characters");
  return { kind, title, body, pinned: i.pinned, published: i.published };
}

export async function savePost(db: Db, id: string | null, input: PostInput, actor: Actor & { actorLabel: string }, now: Date = new Date()) {
  const d = checkPost(input);
  return db.$transaction(async (tx) => {
    let row;
    if (id) {
      if (!/^[0-9a-f-]{36}$/i.test(id) || !(await tx.post.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND", "That post does not exist");
      row = await tx.post.update({ where: { id }, data: { ...d, updatedAt: now } });
    } else row = await tx.post.create({ data: { ...d, authorLabel: actor.actorLabel.slice(0, 64), createdAt: now, updatedAt: now } });
    await writeAudit(tx, { ...actor, action: id ? "post.edit" : "post.create", targetType: "post", targetId: row.id, details: { title: d.title, kind: d.kind, published: d.published } });
    return row;
  });
}

export async function deletePost(db: Db, id: string, actor: Actor): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("NOT_FOUND", "That post does not exist");
  await db.$transaction(async (tx) => {
    const p = await tx.post.findUnique({ where: { id } });
    if (!p) throw new AppError("NOT_FOUND", "That post does not exist");
    await tx.post.delete({ where: { id } });
    await writeAudit(tx, { ...actor, action: "post.delete", targetType: "post", targetId: id, details: { title: p.title } });
  });
}

/** Pinned first, then newest. Visitors only ever get published posts. */
export async function listPosts(db: Db, opts: { kind?: string; drafts?: boolean; take?: number } = {}) {
  const kind = opts.kind && (KINDS as readonly string[]).includes(opts.kind.toUpperCase()) ? opts.kind.toUpperCase() : undefined;
  return db.post.findMany({
    where: { ...(opts.drafts ? {} : { published: true }), ...(kind ? { kind } : {}) },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }], take: Math.min(opts.take ?? 50, 200),
  });
}

// ------------------------------------------------------------------ announcements
export interface AnnouncementInput { text: string; style: string; active: boolean; startsAt?: string; endsAt?: string }
/** "2026-12-01T18:00" (a datetime-local box, read as UTC) or empty. */
export function parseWhen(raw: string | undefined, label: string): Date | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(t)) throw new AppError("VALIDATION", `${label}: use the date picker (year-month-day and time)`);
  const d = new Date(t.replace(" ", "T") + ":00Z");
  if (Number.isNaN(d.getTime())) throw new AppError("VALIDATION", `${label} is not a real date`);
  return d;
}

export async function saveAnnouncement(db: Db, input: AnnouncementInput, actor: Actor) {
  const text = one(input.text).replace(/\s+/g, " ");
  if (text.length < 1 || text.length > 300) throw new AppError("VALIDATION", "The announcement must be 1 to 300 characters");
  const style = input.style.toUpperCase() as Style;
  if (!STYLES.includes(style)) throw new AppError("VALIDATION", "Pick a colour: Info, Warning or Good news");
  const startsAt = parseWhen(input.startsAt, "Start"), endsAt = parseWhen(input.endsAt, "End");
  if (startsAt && endsAt && endsAt <= startsAt) throw new AppError("VALIDATION", "The end must be after the start");
  return db.$transaction(async (tx) => {
    const row = await tx.announcement.create({ data: { text, style, active: input.active, startsAt, endsAt } });
    await writeAudit(tx, { ...actor, action: "announcement.create", targetType: "announcement", targetId: row.id, details: { text, style } });
    return row;
  });
}

export async function setAnnouncementActive(db: Db, id: string, active: boolean, actor: Actor): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("NOT_FOUND", "That announcement does not exist");
  await db.$transaction(async (tx) => {
    const r = await tx.announcement.updateMany({ where: { id }, data: { active } });
    if (r.count !== 1) throw new AppError("NOT_FOUND", "That announcement does not exist");
    await writeAudit(tx, { ...actor, action: active ? "announcement.on" : "announcement.off", targetType: "announcement", targetId: id });
  });
}

export async function deleteAnnouncement(db: Db, id: string, actor: Actor): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("NOT_FOUND", "That announcement does not exist");
  await db.$transaction(async (tx) => {
    const r = await tx.announcement.deleteMany({ where: { id } });
    if (r.count !== 1) throw new AppError("NOT_FOUND", "That announcement does not exist");
    await writeAudit(tx, { ...actor, action: "announcement.delete", targetType: "announcement", targetId: id });
  });
}

export const listAnnouncements = (db: Db) => db.announcement.findMany({ orderBy: { createdAt: "desc" }, take: 50 });

/** What visitors see: switched on and inside its start/end window; at most 3, newest first. */
export async function activeAnnouncements(db: Db, now: Date = new Date()) {
  return db.announcement.findMany({
    where: { active: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] },
    orderBy: { createdAt: "desc" }, take: 3,
  });
}
