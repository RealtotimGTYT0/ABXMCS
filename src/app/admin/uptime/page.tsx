import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { getServerInfo } from "../../../services/server-info.ts";
import { overview, probeToken, type SourceView, type State } from "../../../services/uptime.ts";
import { probeNowAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { CopyButton } from "../../CopyButton.tsx";
import { Notice } from "../../Notice.tsx";

export const dynamic = "force-dynamic";

const COLOR: Record<State, string> = { up: "#10b981", down: "#ef4444", none: "#3f3f46" };
const stamp = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

function Bar({ states }: { states: State[] }) {
  const w = 100 / states.length;
  return (
    <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-8 w-full rounded" role="img" aria-label="Last 24 hours, one stripe per 5 minutes: green online, red offline, grey unknown">
      {states.map((s, i) => <rect key={i} x={i * w} y="0" width={w + 0.02} height="10" fill={COLOR[s]} />)}
    </svg>
  );
}

function Card({ title, note, v }: { title: string; note: string; v: SourceView }) {
  const badge = v.current === "up" ? ["Online", "text-emerald-400"] : v.current === "down" ? ["OFFLINE", "text-red-400"] : ["No data yet", "text-zinc-400"];
  const pct = (p: number | null) => (p === null ? "n/a" : `${p}%`);
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold">{title}</h2><b className={badge[1]}>{badge[0]}</b></div>
      <p className="text-xs text-zinc-500">{note}{v.lastAt ? ` Last check: ${stamp(v.lastAt)}.` : ""}{v.players !== null ? ` Players: ${v.players}${v.maxPlayers ? ` / ${v.maxPlayers}` : ""}.` : ""}{v.tps !== null ? ` TPS: ${v.tps.toFixed(1)}.` : ""}</p>
      <Bar states={v.day.states} />
      <div className="flex justify-between text-xs text-zinc-500"><span>24 hours ago</span><span>now</span></div>
      <div className="grid grid-cols-3 gap-2 text-center text-sm"><div><p className="text-xs text-zinc-500">24 hours</p><b>{pct(v.day.pct)}</b></div><div><p className="text-xs text-zinc-500">7 days</p><b>{pct(v.week.pct)}</b></div><div><p className="text-xs text-zinc-500">30 days</p><b>{pct(v.month.pct)}</b></div></div>
      {v.incidents.length > 0 && (
        <details><summary className="cursor-pointer text-sm text-zinc-400">Offline periods in the last 7 days ({v.incidents.length})</summary>
          <table className="mt-2 w-full text-sm"><tbody>{v.incidents.map((i, k) => <tr key={k} className="border-t border-zinc-800"><td className="py-1 text-zinc-400">{stamp(i.start)}</td><td className="text-right text-red-400">about {mins(i.minutes)}</td></tr>)}</tbody></table></details>)}
    </section>
  );
}

export default async function AdminUptime({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const { e, ok } = await searchParams;
  const db = getPrisma();
  let data, csrf, probeUrl: string | null;
  try {
    data = await Promise.all([getServerInfo(db), overview(db, "PLUGIN"), overview(db, "JAVA"), overview(db, "BEDROCK")]);
    csrf = await csrfToken();
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "your-site";
    const key = probeToken();
    probeUrl = key ? `${h.get("x-forwarded-proto") ?? "https"}://${host}/api/uptime/probe?key=${key}` : null;
  } catch (err) {
    // Most often the database update for this page has not been run yet. Say so instead of showing an error screen.
    const text = err instanceof Error ? err.message : String(err);
    const missing = /uptime_checks|P2021|does not exist|relation/i.test(text);
    return (
      <div className="space-y-6">
        <AdminNav current="uptime" />
        <h1 className="text-2xl font-bold">Uptime monitor</h1>
        <section className="card space-y-2">
          <h2 className="font-semibold text-red-400">The uptime page could not read its data</h2>
          {missing
            ? <p className="text-sm">The database does not have the uptime table yet. Run the database update once, then reload this page: <code className="text-amber-400">npx prisma migrate deploy</code> (with <code>DATABASE_URL</code> set to the same database this website uses). <a className="underline" href="/admin/health">Admin &gt; Health</a> shows which database that is and what is missing.</p>
            : <p className="text-sm text-zinc-400">The database answered with an error. Check that the website can reach it, then reload.</p>}
          <p className="break-all text-xs text-zinc-500">Technical detail: {text.replace(/\s+/g, " ").slice(0, 300)}</p>
        </section>
      </div>
    );
  }
  const [info, plugin, java, bedrock] = data;
  return (
    <div className="space-y-6">
      <AdminNav current="uptime" />
      <Notice error={e} ok={ok} />
      <h1 className="text-2xl font-bold">Uptime monitor</h1>
      <Card title="Game server (plugin heartbeat)" note="The plugin reports in every minute. No report for 2.5 minutes means the server (or its link to this website) is down." v={plugin} />
      {info.javaAddress && <Card title={`Java address: ${info.javaAddress}`} note="Checked from this website when the check address below is called, or when you press Check now." v={java} />}
      {info.bedrockAddress && <Card title={`Bedrock address: ${info.bedrockAddress}:${info.bedrockPort}`} note="Needs UDP. Some website hosts block it, then this shows offline even though players can join." v={bedrock} />}
      {!info.javaAddress && !info.bedrockAddress && <p className="text-sm text-zinc-400">Set your server address on the Overview page to also watch the public address.</p>}
      <section className="card space-y-3">
        <h2 className="font-semibold">Check the address now, and on a timer</h2>
        <form action={probeNowAction}><input type="hidden" name="_csrf" value={csrf} /><button className="btn">Check now</button></form>
        {probeUrl ? (
          <>
            <p className="text-sm text-zinc-400">This website cannot run a timer by itself. To watch the public address around the clock, make a free monitor at UptimeRobot or cron-job.org that opens this address every 1 to 5 minutes. Keep it secret: anyone with it can trigger a check (never more than one every 20 seconds).</p>
            <p className="flex flex-wrap items-center gap-2 break-all"><code className="text-xs text-amber-400">{probeUrl}</code><CopyButton text={probeUrl} /></p>
          </>) : <p className="text-sm text-red-400">TOKENSTORE_SERVER_SECRET is not set on this website, so the check address cannot be made.</p>}
        <p className="text-xs text-zinc-500">Records are kept for 35 days. Times are UTC.</p>
      </section>
    </div>
  );
}
