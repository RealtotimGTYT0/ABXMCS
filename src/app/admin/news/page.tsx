import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { listAnnouncements, listPosts } from "../../../services/news.ts";
import { announcementDeleteAction, announcementSaveAction, announcementToggleAction, postDeleteAction, postSaveAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { Notice } from "../../Notice.tsx";
import { Rich } from "../../Rich.tsx";

export const dynamic = "force-dynamic";
const stamp = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "");

export default async function AdminNews({ searchParams }: { searchParams: Promise<{ ok?: string; e?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const sp = await searchParams;
  const csrf = await csrfToken();
  const hidden = <input type="hidden" name="_csrf" value={csrf} />;
  let data;
  try { data = await Promise.all([listPosts(getPrisma(), { drafts: true }), listAnnouncements(getPrisma())]); } catch (err) {
    return (
      <div className="space-y-6"><AdminNav current="news" />
        <section className="card space-y-2"><h2 className="font-semibold text-red-400">News could not be read</h2>
          <p className="text-sm">Run the database update once, then reload: <code className="text-amber-400">npx prisma migrate deploy</code></p>
          <p className="break-all text-xs text-zinc-500">{(err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300)}</p></section></div>);
  }
  const [posts, anns] = data;
  const now = Date.now();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="news" />
      <Notice ok={sp.ok} error={sp.e} />

      <section className="card space-y-3">
        <h2 className="font-semibold">Announcement banners</h2>
        <p className="text-sm text-zinc-400">A short coloured bar at the top of every page (up to 3 are shown, newest first). Colours work: <code>&amp;6Gold</code>, <code>&amp;#ff8800</code>, <code>&lt;gradient:red:blue&gt;text&lt;/gradient&gt;</code>. Dates are optional, in UTC.</p>
        <form action={announcementSaveAction} className="grid gap-3 sm:grid-cols-4">{hidden}
          <div className="sm:col-span-4"><label className="label" htmlFor="atext">Text</label><input id="atext" name="text" className="input" maxLength={300} required placeholder="Double tokens this weekend!" /></div>
          <div><label className="label" htmlFor="astyle">Colour</label><select id="astyle" name="style" className="input"><option value="INFO">Info (blue)</option><option value="WARN">Warning (amber)</option><option value="GOOD">Good news (green)</option></select></div>
          <div><label className="label" htmlFor="astart">Show from (optional)</label><input id="astart" name="startsAt" type="datetime-local" className="input" /></div>
          <div><label className="label" htmlFor="aend">Hide after (optional)</label><input id="aend" name="endsAt" type="datetime-local" className="input" /></div>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="active" value="1" defaultChecked /> Switched on</label>
          <div className="sm:col-span-4"><button className="btn">Add announcement</button></div>
        </form>
        <ul className="space-y-2">{anns.map((a) => {
          const live = a.active && (!a.startsAt || a.startsAt.getTime() <= now) && (!a.endsAt || a.endsAt.getTime() > now);
          return (
            <li key={a.id} className="flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-2 text-sm">
              <span className={live ? "text-emerald-400" : "text-zinc-500"}>{live ? "Showing" : a.active ? "Scheduled / ended" : "Off"}</span>
              <span className="grow"><Rich text={a.text} /> <span className="text-xs text-zinc-500">{a.startsAt ? `from ${stamp(a.startsAt)} ` : ""}{a.endsAt ? `until ${stamp(a.endsAt)}` : ""}</span></span>
              <form action={announcementToggleAction}>{hidden}<input type="hidden" name="id" value={a.id} /><input type="hidden" name="active" value={a.active ? "0" : "1"} /><button className="btn-ghost">{a.active ? "Switch off" : "Switch on"}</button></form>
              <form action={announcementDeleteAction}>{hidden}<input type="hidden" name="id" value={a.id} /><button className="btn-danger">Delete</button></form>
            </li>); })}</ul>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">New post (shown on the News page)</h2>
        <form action={postSaveAction} className="space-y-3">{hidden}
          <div className="grid gap-3 sm:grid-cols-4">
            <div><label className="label" htmlFor="pkind">Type</label><select id="pkind" name="kind" className="input"><option value="NEWS">News</option><option value="CHANGELOG">Change-log</option></select></div>
            <div className="sm:col-span-3"><label className="label" htmlFor="ptitle">Title</label><input id="ptitle" name="title" className="input" maxLength={120} required /></div>
          </div>
          <div><label className="label" htmlFor="pbody">Text (new lines are kept; colours work like above)</label><textarea id="pbody" name="body" className="input min-h-32" maxLength={8000} required /></div>
          <div className="flex flex-wrap gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" name="published" value="1" defaultChecked /> Published (untick to keep a draft)</label><label className="flex items-center gap-2"><input type="checkbox" name="pinned" value="1" /> Pin to the top</label></div>
          <button className="btn">Create post</button>
        </form>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Posts</h2>
        {posts.length === 0 && <p className="text-sm text-zinc-400">No posts yet.</p>}
        {posts.map((p) => (
          <details key={p.id} className="card">
            <summary className="cursor-pointer text-sm"><b>{p.title}</b> <span className="text-zinc-500">· {p.kind === "CHANGELOG" ? "Change-log" : "News"} · {p.createdAt.toISOString().slice(0, 10)}{p.published ? "" : " · DRAFT"}{p.pinned ? " · pinned" : ""}</span></summary>
            <form action={postSaveAction} className="mt-3 space-y-3">{hidden}<input type="hidden" name="id" value={p.id} />
              <div className="grid gap-3 sm:grid-cols-4">
                <div><label className="label">Type</label><select name="kind" defaultValue={p.kind} className="input"><option value="NEWS">News</option><option value="CHANGELOG">Change-log</option></select></div>
                <div className="sm:col-span-3"><label className="label">Title</label><input name="title" defaultValue={p.title} className="input" maxLength={120} required /></div>
              </div>
              <textarea name="body" defaultValue={p.body} className="input min-h-32" maxLength={8000} required />
              <div className="flex flex-wrap gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" name="published" value="1" defaultChecked={p.published} /> Published</label><label className="flex items-center gap-2"><input type="checkbox" name="pinned" value="1" defaultChecked={p.pinned} /> Pinned</label></div>
              <button className="btn">Save post</button>
            </form>
            <form action={postDeleteAction} className="mt-2">{hidden}<input type="hidden" name="id" value={p.id} /><button className="btn-danger">Delete post</button></form>
          </details>))}
      </section>
    </div>
  );
}
