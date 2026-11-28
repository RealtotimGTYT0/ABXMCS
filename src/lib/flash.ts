import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Banner messages that the site itself puts in the address after an action ("?ok=Saved&ts=...&sig=...").
 * The signature covers the kind, the time and the text, so nobody can type or edit a message in a link, and a link
 * stops showing its message after 10 minutes. Without TOKENSTORE_SERVER_SECRET no message is ever signed or shown.
 */
export const FLASH_MAX = 500;
const MAX_AGE_MS = 10 * 60 * 1000;

const clean = (m: string): string => m.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, FLASH_MAX);

function sign(kind: string, ts: string, msg: string): string | null {
  const secret = process.env.TOKENSTORE_SERVER_SECRET;
  if (!secret || secret.length < 16) return null;
  return createHmac("sha256", secret).update(`flash-v1|${kind}|${ts}|${msg}`).digest("hex");
}

/** "/shop" + "ok" + "Saved" -> "/shop?ok=Saved&ts=1700000000000&sig=..." */
export function flashUrl(path: string, kind: "ok" | "e", message: string, now: number = Date.now()): string {
  const msg = clean(message);
  const ts = String(now);
  const sig = sign(kind, ts, msg);
  return `${path}?${kind}=${encodeURIComponent(msg)}${sig ? `&ts=${ts}&sig=${sig}` : ""}`;
}

/** The message if the parameters were made by this site (and are recent); otherwise null. */
export function verifyFlash(kind: "ok" | "e", msg: string | null, ts: string | null, sig: string | null, now: number = Date.now()): string | null {
  if (msg === null || !ts || !sig || !/^[0-9]{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (msg !== clean(msg) || now - Number(ts) > MAX_AGE_MS || Number(ts) - now > 60_000) return null;
  const want = sign(kind, ts, msg);
  if (!want) return null;
  return timingSafeEqual(Buffer.from(want), Buffer.from(sig)) ? msg : null;
}
