import { getPrisma } from "../../../../lib/db.ts";
import { getServerInfo } from "../../../../services/server-info.ts";
import { probeKeyOk, runProbe } from "../../../../services/uptime.ts";

export const dynamic = "force-dynamic";

/** Pinged by an outside timer (UptimeRobot, cron-job.org ...) every minute or so. The address with the secret key is shown to admins only. */
export async function GET(req: Request) {
  if (!probeKeyOk(new URL(req.url).searchParams.get("key"))) return new Response("Forbidden", { status: 403 });
  const db = getPrisma();
  const r = await runProbe(db, await getServerInfo(db));
  return Response.json({ ok: true, java: r.java, bedrock: r.bedrock, throttled: r.throttled }, { headers: { "cache-control": "no-store" } });
}
