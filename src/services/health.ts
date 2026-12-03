import type { Db } from "../lib/db.ts";

/** Every table the site needs, grouped by the update that added it, so a missing one can be named. */
export const CHECKS: { label: string; since: string; probe: (db: Db) => Promise<unknown> }[] = [
  { label: "Accounts and settings", since: "first install", probe: (db) => db.setting.count() },
  { label: "Skins", since: "web 4.2", probe: (db) => db.skin.count() },
  { label: "Uptime monitor", since: "web 4.4", probe: (db) => db.uptimeCheck.count() },
  { label: "Console log", since: "web 4.5", probe: (db) => db.consoleLine.count() },
  { label: "Console commands", since: "web 4.5", probe: (db) => db.consoleCommand.count() },
  { label: "News posts", since: "web 4.7", probe: (db) => db.post.count() },
  { label: "Announcements", since: "web 4.7", probe: (db) => db.announcement.count() },
  { label: "Profiles", since: "web 4.8", probe: (db) => db.profile.count() },
];

export interface HealthRow { label: string; since: string; ok: boolean; error?: string }

/** Which database this website is really talking to (host and name only, never the password). */
export function databaseLabel(url = process.env.DATABASE_URL): string {
  if (!url) return "DATABASE_URL is not set";
  try { const u = new URL(url); return `${u.hostname}${u.pathname}`; } catch { return "DATABASE_URL is not a valid address"; }
}

export async function runHealth(db: Db): Promise<HealthRow[]> {
  return Promise.all(CHECKS.map(async (c) => {
    try { await c.probe(db); return { label: c.label, since: c.since, ok: true }; }
    catch (e) { return { label: c.label, since: c.since, ok: false, error: (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 200) }; }
  }));
}

/** True when an error looks like "this table/column is not in the database". */
export const looksLikeMissingTable = (e: unknown): boolean =>
  /P2021|P2022|does not exist|no such table|relation .* does not exist|Cannot read properties of undefined/i.test(e instanceof Error ? `${(e as { code?: string }).code ?? ""} ${e.message}` : String(e));
