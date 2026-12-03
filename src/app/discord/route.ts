import { getPrisma } from "../../lib/db.ts";
import { getDiscordUrl, validateDiscordUrl } from "../../services/server-info.ts";

export const dynamic = "force-dynamic";

/** /discord sends visitors to the Discord invite link set in Admin. Not cached, so a changed link works at once. */
export async function GET(req: Request) {
  let target = "";
  try { target = validateDiscordUrl(await getDiscordUrl(getPrisma())); } catch { target = ""; }
  if (!target) {
    return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Discord</title><body style='font-family:system-ui;background:#0f1115;color:#f2f4f8;padding:3rem'><h1>Discord</h1><p>The Discord link has not been set up yet.</p><p><a style='color:#f5b942' href='/'>Back to the home page</a></p>",
      { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  }
  return new Response(null, { status: 307, headers: { location: target, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
