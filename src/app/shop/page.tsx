import { randomUUID } from "node:crypto";
import Link from "next/link";
import { getPrisma } from "../../lib/db.ts";
import { csrfToken, currentAuth } from "../../web/session.ts";
import { catalog } from "../../services/queries.ts";
import { getBalance } from "../../services/tokens.ts";
import { eventBalancesOf } from "../../services/events.ts";
import { buyAction } from "../actions.ts";
import { getShopStatus } from "../../services/shop-status.ts";
import { Notice } from "../Notice.tsx";
import { Rich } from "../Rich.tsx";

export default async function Shop({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e, ok } = await searchParams;
  const db = getPrisma();
  const auth = await currentAuth();
  const categories = await catalog(db);
  const status = await getShopStatus(db);
  let balance: number | null = null;
  let eventBal = new Map<string, number>();
  if (auth?.user.status === "ACTIVE") {
    const acct = await db.minecraftAccount.findUnique({ where: { userId: auth.user.id } });
    if (acct) {
      balance = await getBalance(db, acct.id);
      eventBal = new Map((await eventBalancesOf(db, acct.id)).map((x) => [x.slug, x.balance]));
    }
  }
  const csrf = auth ? await csrfToken() : "";
  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between"><h1 className="text-2xl font-bold">Shop</h1>{balance !== null && <p className="text-sm text-zinc-400">Your balance: <b className="text-amber-400">{balance}</b></p>}</div>
      <Notice error={e} ok={ok} />
      {status.closed && <div role="alert" className="rounded-lg border border-red-800 bg-red-950/60 px-4 py-3 text-sm text-red-200"><b>Shop closed.</b> {status.message}</div>}
      {!auth && <p className="text-sm text-zinc-400"><Link href="/login">Sign in</Link> or <Link href="/register">register</Link> to buy.</p>}
      {auth && balance === null && <p className="text-sm text-zinc-400">Link your Minecraft account first: <Link href="/link">link now</Link>.</p>}
      {categories.length === 0 && <p className="text-zinc-400">The shop is empty right now.</p>}
      {categories.map((c) => (
        <section key={c.id} className="space-y-3">
          <h2 className="font-semibold text-zinc-300"><Rich text={c.name} /></h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {c.products.map((p) => (
              <div key={p.id} className="card flex flex-col justify-between gap-3">
                <div>
                  {p.imageUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="mb-3 h-36 w-full rounded-lg object-cover" />}
                  <h3 className="font-semibold"><Rich text={p.name} /></h3><p className="text-sm text-zinc-400"><Rich text={p.description} /></p>
                  {p.lore.length > 0 && <p className="mt-1 text-xs text-zinc-500"><Rich text={p.lore.join("\n")} /></p>}
                  {p.rankName && <p className="mt-1 text-xs text-amber-400">Gives you the <b>{p.rankName}</b> rank</p>}
                  {p.event && <p className="mt-1 text-xs text-orange-400">{p.event.name} item. On sale until {p.event.endsAt.toISOString().slice(0, 16).replace("T", " ")} UTC</p>}
                  {p.stockRemaining !== null && <p className="mt-1 text-xs text-zinc-500">{p.stockRemaining} left</p>}</div>
                <div className="flex items-center justify-between"><span className="font-bold text-amber-400">{p.price} {p.currency}</span>
                  {balance !== null && !status.closed && (
                    <form action={buyAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="productId" value={p.id} /><input type="hidden" name="idempotencyKey" value={randomUUID()} />
                      <button className="btn" disabled={(p.event ? (eventBal.get(p.event.slug) ?? 0) : balance) < p.price}>Buy</button></form>)}
                </div>
              </div>))}
          </div>
        </section>))}
    </div>
  );
}
