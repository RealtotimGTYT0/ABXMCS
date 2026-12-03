import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { currentAuth } from "../../../web/session.ts";
import { loadProfile } from "../../../services/profiles.ts";
import { ranksOf } from "../../../services/ranks.ts";
import { Rich } from "../../Rich.tsx";
import { ProfileAvatar } from "../../ProfileAvatar.tsx";

export const dynamic = "force-dynamic";
const day = (d: Date) => d.toISOString().slice(0, 10);

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  return { title: `${name.slice(0, 16)} - profile` };
}

export default async function Profile({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const db = getPrisma();
  const p = await loadProfile(db, name).catch(() => null);
  const me = await currentAuth().catch(() => null);
  if (!p) notFound();
  const mine = me?.user.id === p.userId;
  if (!p.isPublic && !mine) {
    return <div className="card space-y-2"><h1 className="text-xl font-bold">{p.username}</h1><p className="text-sm text-zinc-400">This profile is private.</p></div>;
  }
  const [ranks, skin] = await Promise.all([ranksOf(db, p.accountId), db.skin.findUnique({ where: { mcAccountId: p.accountId }, select: { updatedAt: true } })]);
  const h = Math.floor(p.playtimeSeconds / 3600);
  return (
    <article className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-zinc-800">
        <div className="h-32 w-full sm:h-44" style={p.hasBanner ? undefined : { background: "linear-gradient(135deg, var(--a500), var(--z800, #222))" }}>
          {p.hasBanner && <img src={`/api/profile/${p.userId}/banner?v=${p.version}`} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="flex flex-wrap items-end gap-4 bg-zinc-900/60 px-4 pb-4">
          <div className="-mt-12"><ProfileAvatar userId={p.userId} hasAvatar={p.hasAvatar} version={p.version} skin={skin ? { id: p.accountId, v: skin.updatedAt.getTime() } : null} name={p.username} /></div>
          <div className="min-w-0 grow pt-3">
            <h1 className="truncate text-2xl font-bold">{p.displayName}</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-400">
              <span>{p.username}</span>
              {p.staff && <span className="rounded-full bg-amber-900/60 px-2 py-0.5 text-xs text-amber-200">Staff</span>}
              {ranks.map((r) => <span key={r.name}><Rich text={r.displayName} animated={r.animated} /></span>)}
            </p>
          </div>
          {mine && <Link href="/account#profile" className="btn-ghost">Edit profile</Link>}
        </div>
      </div>
      {p.bio && <section className="card"><p className="whitespace-pre-wrap break-words text-sm">{p.bio}</p></section>}
      <section className="grid gap-3 sm:grid-cols-4">
        {p.balance !== null && <div className="card"><p className="label">Tokens</p><p className="text-2xl font-bold text-amber-400">{p.balance}</p></div>}
        <div className="card"><p className="label">Playtime</p><p className="text-2xl font-bold">{h}h</p></div>
        <div className="card"><p className="label">First seen</p><p className="text-lg font-semibold">{day(p.joinedAt)}</p></div>
        <div className="card"><p className="label">Last seen</p><p className="text-lg font-semibold">{day(p.lastSeenAt)}</p></div>
      </section>
    </article>
  );
}
