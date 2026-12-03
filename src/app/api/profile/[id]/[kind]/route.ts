import { getPrisma } from "../../../../../lib/db.ts";
import { currentAuth } from "../../../../../web/session.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** A player's own avatar or banner (already checked when uploaded). Private profiles only show their pictures to their owner. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await ctx.params;
  if (!UUID.test(id) || (kind !== "avatar" && kind !== "banner")) return new Response("Not found", { status: 404 });
  const row = await getPrisma().profile.findUnique({ where: { userId: id } }).catch(() => null);
  const data = kind === "avatar" ? row?.avatar : row?.banner, mime = kind === "avatar" ? row?.avatarMime : row?.bannerMime;
  if (!row || !data || !mime || !MIMES.has(mime)) return new Response("Not found", { status: 404 });
  if (!row.isPublic) {
    const auth = await currentAuth().catch(() => null);
    if (auth?.user.id !== id) return new Response("Not found", { status: 404 });
  }
  return new Response(new Uint8Array(data), { headers: {
    "content-type": mime, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    "cache-control": row.isPublic ? "public, max-age=300" : "private, no-store",
  } });
}
