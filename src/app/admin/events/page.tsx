import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { listEvents, listVouchers } from "../../../services/events.ts";
import { deleteEventAction, makeVouchersAction, saveEventAction, toggleEventAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { Notice } from "../../Notice.tsx";
import { CopyButton } from "../../CopyButton.tsx";
import { headers } from "next/headers";
import { voucherLink } from "../../../lib/voucher-link.ts";

type Ev = Awaited<ReturnType<typeof listEvents>>[number];
const local = (d: Date) => d.toISOString().slice(0, 16);   // shown and entered in UTC

function EventForm({ csrf, e }: { csrf: string; e?: Ev }) {
  return (
    <form action={saveEventAction} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="isNew" value={e ? "0" : "1"} />
      <div><label className="label">Id (small letters, e.g. halloween)</label><input name="slug" defaultValue={e?.slug ?? ""} readOnly={Boolean(e)} className="input font-mono" required maxLength={32} pattern="[a-z0-9][a-z0-9_\-]{0,31}" /></div>
      <div><label className="label">Name</label><input name="name" defaultValue={e?.name ?? ""} className="input" maxLength={64} placeholder="Halloween 2026" /></div>
      <div><label className="label">What its tokens are called</label><input name="tokenName" defaultValue={e?.tokenName ?? ""} className="input" maxLength={40} placeholder="Pumpkin Tokens" /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={e ? e.enabled : true} /> Switched on</label>
      <div><label className="label">Starts (UTC)</label><input name="startsAt" type="datetime-local" defaultValue={e ? local(e.startsAt) : ""} className="input" required /></div>
      <div><label className="label">Ends (UTC)</label><input name="endsAt" type="datetime-local" defaultValue={e ? local(e.endsAt) : ""} className="input" required /></div>
      <div className="sm:col-span-2"><button className="btn">{e ? "Save event" : "Create event"}</button></div>
    </form>
  );
}

const BADGE: Record<string, string> = { live: "bg-green-900 text-green-300", soon: "bg-sky-900 text-sky-300", ended: "bg-zinc-800 text-zinc-400", off: "bg-zinc-800 text-zinc-500" };

export default async function AdminEvents({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const sp = await searchParams;
  const csrf = await csrfToken();
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost"}`;
  const db = getPrisma();
  const events = await listEvents(db);
  const vouchers = new Map(await Promise.all(events.map(async (e) => [e.slug, (await listVouchers(db, e.slug, 200)).filter((v) => !v.redeemedAt)] as const)));
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="events" />
      <Notice ok={sp.ok} error={sp.e} />
      <section className="card space-y-3"><h2 className="font-semibold">New event</h2><EventForm csrf={csrf} /></section>
      <section className="card space-y-3">
        <h2 className="font-semibold">Events</h2>
        <p className="text-sm text-zinc-400">Make shop items belong to an event in Admin &gt; Shop (the Event id box). They then cost event tokens and are only on sale while the event runs.</p>
        {events.length === 0 ? <p className="text-sm text-zinc-400">No events yet.</p> : events.map((e) => (
          <details key={e.slug} className="rounded-lg border border-zinc-800 p-3">
            <summary className="cursor-pointer"><span className="mr-3 font-mono">{e.slug}</span><span className={`rounded px-2 py-0.5 text-xs ${BADGE[e.status]}`}>{e.status}</span>
              <span className="ml-3 text-xs text-zinc-500">{e.tokenName} · {e.products} item(s) · {e.vouchersLeft} voucher(s) left, {e.vouchersUsed} used</span></summary>
            <div className="mt-3 space-y-4">
              <EventForm csrf={csrf} e={e} />
              <form action={makeVouchersAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="slug" value={e.slug} />
                <div><label className="label">How many codes</label><input name="count" type="number" min="1" max="200" defaultValue="10" className="input w-28" /></div>
                <div><label className="label">Tokens each</label><input name="tokens" type="number" min="1" max="100000" defaultValue="5" className="input w-28" /></div>
                <button className="btn">Make voucher codes</button>
              </form>
              {(vouchers.get(e.slug) ?? []).length > 0 && (
                <div><label className="label">Unused codes (hide them in chests, crates or quests, or hand them out). Each works once. The link fills the code in for the player.</label>
                  <ul className="space-y-1">{(vouchers.get(e.slug) ?? []).map((v) => { const link = voucherLink(origin, v.code); return (
                    <li key={v.code} className="flex flex-wrap items-center gap-2 text-xs"><code className="font-mono text-amber-400">{v.code}</code><span className="text-zinc-500">({v.tokens})</span><code className="break-all text-zinc-400">{link}</code><CopyButton text={link} /></li>); })}</ul></div>)}
              <div className="flex gap-3">
                <form action={toggleEventAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="slug" value={e.slug} /><input type="hidden" name="enabled" value={e.enabled ? "0" : "1"} /><button className="btn-ghost">{e.enabled ? "Switch off" : "Switch on"}</button></form>
                <form action={deleteEventAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="slug" value={e.slug} /><button className="btn-danger">Delete (only if unused)</button></form>
              </div>
            </div>
          </details>))}
      </section>
    </div>
  );
}
