import { redirect } from "next/navigation";
import Link from "next/link";
import { getPrisma } from "../../lib/db.ts";
import { currentAuth } from "../../web/session.ts";
import { getBalance } from "../../services/tokens.ts";
import { history } from "../../services/queries.ts";
import { ranksOf } from "../../services/ranks.ts";
import { Rich } from "../Rich.tsx";
import { Notice } from "../Notice.tsx";
import { SkinHead } from "../SkinHead.tsx";
import { csrfToken } from "../../web/session.ts";
import { saveSkinAction } from "../actions.ts";

export default async function Account({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e, ok } = await searchParams;
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.status !== "ACTIVE") redirect("/link");
  const db = getPrisma();
  const acct = await db.minecraftAccount.findUnique({ where: { userId: auth.user.id } });
  if (!acct) redirect("/link");
  const [balance, rows, myRanks] = await Promise.all([getBalance(db, acct.id), history(db, acct.id, 25), ranksOf(db, acct.id)]);
  const skin = await db.skin.findUnique({ where: { mcAccountId: acct.id }, select: { updatedAt: true, sourceType: true, sourceValue: true } });
  const csrf = await csrfToken();
  const h = Math.floor(acct.playtimeTotalSeconds / 3600), m = Math.floor((acct.playtimeTotalSeconds % 3600) / 60);
  return (
    <div className="space-y-6">
      <Notice error={e} ok={ok} />
      {myRanks.length > 0 && <p className="text-sm text-zinc-400">Your ranks: {myRanks.map((r) => <span key={r.name} className="mr-2"><Rich text={r.displayName} animated={r.animated} /></span>)}</p>}
      <section className="card flex items-end justify-between">
        <div><p className="label">Balance</p><p className="text-4xl font-bold text-amber-400">{balance}</p></div>
        <div className="text-right text-sm text-zinc-400">Playtime counted<br /><b className="text-zinc-100">{h}h {m}m</b></div>
      </section>
      <section className="card space-y-3"><h2 className="font-semibold">Your skin</h2>
        <div className="flex items-center gap-3"><SkinHead id={acct.id} v={skin?.updatedAt.getTime()} size={48} />
          <p className="text-sm text-zinc-400">{skin ? <>Showing your skin from {skin.sourceType === "MOJANG" ? <>the Minecraft account <b className="text-zinc-200">{skin.sourceValue}</b></> : "an image link"}.</> : "No skin chosen yet. Your head shows on the leaderboard once you set one."}</p></div>
        <form action={saveSkinAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="_csrf" value={csrf} />
          <div><label className="label" htmlFor="skintype">Use</label><select id="skintype" name="type" className="input"><option value="MOJANG">A paid Minecraft username</option><option value="URL">A link to a skin picture (https, PNG 64x64)</option></select></div>
          <div className="min-w-[14rem] flex-1"><label className="label" htmlFor="skinvalue">Username or link</label><input id="skinvalue" name="value" className="input" maxLength={300} placeholder="Notch  or  https://example.com/skin.png" required /></div>
          <button className="btn">Save skin</button>
        </form>
        {skin && <form action={saveSkinAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="remove" value="1" /><button className="btn-ghost">Remove my skin</button></form>}
        <p className="text-xs text-zinc-500">We download the picture once and keep our own copy, so later changes to the original do not show until you save again. Only the head is shown.</p>
      </section>
      <section className="card"><h2 className="mb-3 font-semibold">Recent activity</h2>
        {rows.length === 0 ? <p className="text-sm text-zinc-400">No transactions yet. <Link href="/shop">Visit the shop</Link> once you have tokens.</p> : (
          <table className="w-full text-sm"><tbody>{rows.map((r, i) => (
            <tr key={i} className="border-t border-zinc-800"><td className="py-1 text-zinc-400">{r.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{r.type.toLowerCase().replace(/_/g, " ")}</td><td className={r.amount < 0 ? "text-red-400" : "text-emerald-400"}>{r.amount > 0 ? "+" : ""}{r.amount}</td><td className="text-right text-zinc-500">{r.balanceAfter}</td></tr>))}</tbody></table>
        )}
      </section>
    </div>
  );
}
