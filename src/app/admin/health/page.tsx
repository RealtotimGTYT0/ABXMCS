import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { currentAuth } from "../../../web/session.ts";
import { databaseLabel, runHealth } from "../../../services/health.ts";
import { AdminNav } from "../AdminNav.tsx";

export const dynamic = "force-dynamic";

export default async function AdminHealth() {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const rows = await runHealth(getPrisma());
  const bad = rows.filter((r) => !r.ok);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="health" />
      <section className="card space-y-3">
        <h2 className="font-semibold">Database check</h2>
        <p className="text-sm text-zinc-400">This website is connected to: <code className="text-amber-400">{databaseLabel()}</code></p>
        {bad.length === 0
          ? <p className="text-sm text-emerald-400">Everything this version needs is in the database.</p>
          : <p className="text-sm text-red-400">{bad.length} part(s) are missing from <b>this</b> database. Run <code>npx prisma migrate deploy</code> with <code>DATABASE_URL</code> set to <b>exactly the address shown above</b> (your Neon one, not a local one), then reload. Sites rebuilt by Vercel with this version also try to do it by themselves; the build log says if that failed.</p>}
        <table className="w-full text-sm"><tbody>{rows.map((r) => (
          <tr key={r.label} className="border-t border-zinc-800"><td className="py-1">{r.label} <span className="text-xs text-zinc-500">({r.since})</span></td>
            <td className={`text-right ${r.ok ? "text-emerald-400" : "text-red-400"}`}>{r.ok ? "OK" : "MISSING"}</td></tr>))}</tbody></table>
        {bad.map((r) => <p key={r.label} className="break-all text-xs text-zinc-500">{r.label}: {r.error}</p>)}
      </section>
    </div>
  );
}
