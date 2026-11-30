import Link from "next/link";
import { getPrisma } from "../../lib/db.ts";
import { listPosts } from "../../services/news.ts";
import { Rich } from "../Rich.tsx";

export const dynamic = "force-dynamic";
const TABS: [string, string][] = [["", "All"], ["news", "News"], ["changelog", "Change-log"]];
const when = (d: Date) => d.toISOString().slice(0, 10);

export default async function News({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  const k = kind === "news" || kind === "changelog" ? kind : "";
  const posts = await listPosts(getPrisma(), { kind: k || undefined }).catch(() => null);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">News and changes</h1>
      <div className="flex gap-2">{TABS.map(([v, label]) => <Link key={v} href={v ? `/news?kind=${v}` : "/news"} className={`rounded-lg px-3 py-1 text-sm ${k === v ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:bg-zinc-900"}`}>{label}</Link>)}</div>
      {posts === null ? <p className="text-sm text-zinc-400">News is not available right now.</p>
        : posts.length === 0 ? <p className="text-sm text-zinc-400">Nothing here yet.</p>
        : posts.map((p) => (
          <article key={p.id} className="card space-y-2" id={p.id}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-full px-2 py-0.5 ${p.kind === "CHANGELOG" ? "bg-violet-900/60 text-violet-200" : "bg-sky-900/60 text-sky-200"}`}>{p.kind === "CHANGELOG" ? "Change-log" : "News"}</span>
              {p.pinned && <span className="rounded-full bg-amber-900/60 px-2 py-0.5 text-amber-200">Pinned</span>}
              <span className="text-zinc-500">{when(p.createdAt)}</span>
            </div>
            <h2 className="text-lg font-semibold">{p.title}</h2>
            <p className="text-sm"><Rich text={p.body} /></p>
          </article>))}
    </div>
  );
}
