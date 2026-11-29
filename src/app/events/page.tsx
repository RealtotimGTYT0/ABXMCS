import Link from "next/link";
import { getPrisma } from "../../lib/db.ts";
import { csrfToken, currentAuth } from "../../web/session.ts";
import { eventBalancesOf, listEvents } from "../../services/events.ts";
import { redeemVoucherAction } from "../actions.ts";
import { Notice } from "../Notice.tsx";
import { decodeVoucherParam } from "../../lib/voucher-link.ts";

const when = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";

export default async function Events({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; ac?: string }> }) {
  const { e, ok, ac } = await searchParams;
  const fromLink = decodeVoucherParam(ac);
  const db = getPrisma();
  const auth = await currentAuth();
  const acct = auth?.user.status === "ACTIVE" ? await db.minecraftAccount.findUnique({ where: { userId: auth.user.id } }) : null;
  const mine = acct ? new Map((await eventBalancesOf(db, acct.id)).map((x) => [x.slug, x.balance])) : new Map<string, number>();
  const events = (await listEvents(db)).filter((x) => x.status === "live" || x.status === "soon");
  const csrf = auth ? await csrfToken() : "";
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Events</h1>
      <p className="text-zinc-400">Limited-time events (Halloween, Christmas, Easter...) have their own tokens. Find an event voucher in the game, type <code className="rounded bg-zinc-800 px-1">/redeem CODE</code> or paste it below, then spend the tokens on event items in the <Link href="/shop">Shop</Link> before the event ends.</p>
      <Notice error={e} ok={ok} />
      {events.length === 0 && <p className="text-zinc-400">No event is running right now. Check back soon!</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {events.map((ev) => (
          <div key={ev.slug} className="card space-y-1">
            <h2 className="font-semibold">{ev.name}</h2>
            <p className="text-sm text-zinc-400">{ev.status === "live" ? `Live until ${when(ev.endsAt)}` : `Starts ${when(ev.startsAt)}`}</p>
            {acct && <p className="text-sm">Your {ev.tokenName}: <b className="text-orange-400">{mine.get(ev.slug) ?? 0}</b></p>}
          </div>))}
      </div>
      {auth && acct ? (
        <form action={redeemVoucherAction} className="card flex flex-wrap items-end gap-3">
          <input type="hidden" name="_csrf" value={csrf} />
          <div className="grow"><label className="label" htmlFor="code">Event voucher code</label><input id="code" name="code" className="input font-mono" placeholder="HALLOWEENV-XXXX-XXXX" defaultValue={fromLink ?? undefined} required maxLength={64} autoComplete="off" /></div>
          <button className="btn">Redeem</button>
          {fromLink && <p className="w-full text-sm text-emerald-400">Code filled in from your link. Press Redeem to use it.</p>}
        </form>
      ) : <p className="text-sm text-zinc-400">{auth ? <>Link your Minecraft account to redeem vouchers: <Link href="/link">link now</Link>.</> : <><Link href="/login">Sign in</Link> to redeem a voucher.</>}</p>}
    </div>
  );
}
