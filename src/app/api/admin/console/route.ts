import { getPrisma } from "../../../../lib/db.ts";
import { currentAuth } from "../../../../web/session.ts";
import { commandsAllowed, feed, markWatching } from "../../../../services/console.ts";

export const dynamic = "force-dynamic";

/** The admin Console page asks this every 2 seconds. Admins only; read-only (commands go through the guarded server action). */
export async function GET(req: Request) {
  const auth = await currentAuth();
  if (!auth || auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") return new Response("Forbidden", { status: 403 });
  const raw = new URL(req.url).searchParams.get("after") ?? "0";
  const after = /^\d{1,18}$/.test(raw) ? BigInt(raw) : 0n;
  const db = getPrisma();
  await markWatching(db);
  return Response.json({ ...(await feed(db, after)), commandsOn: await commandsAllowed(db) }, { headers: { "cache-control": "no-store" } });
}
