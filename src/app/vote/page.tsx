import { randomUUID } from "node:crypto";
import Link from "next/link";
import { getPrisma } from "../../lib/db.ts";
import { csrfToken, currentAuth } from "../../web/session.ts";
import { getVoteConfig, getVoteMode, listVoteSites, nextWebsiteVoteAt } from "../../services/votes.ts";
import { websiteVoteAction } from "../actions.ts";
import { Notice } from "../Notice.tsx";

export default async function Vote({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { e, ok } = await searchParams;
  const db = getPrisma();
  const auth = await currentAuth();
  const [cfg, mode, sites] = await Promise.all([getVoteConfig(db), getVoteMode(db), listVoteSites(db)]);
  const reward = cfg.tokens > 0 ? `Vote and get ${cfg.tokens} token(s), once every ${cfg.cooldownHours} hours.` : "Voting helps the server grow.";
  let account = null as { id: string } | null;
  let next: Date | null = null;
  if (auth?.user.status === "ACTIVE") {
    account = await db.minecraftAccount.findUnique({ where: { userId: auth.user.id }, select: { id: true } });
    if (account) next = await nextWebsiteVoteAt(db, account.id);
  }
  const csrf = auth ? await csrfToken() : "";
  const showWebsite = mode !== "external";
  const showSites = mode !== "website";
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Vote for the server</h1>
      <Notice error={e} ok={ok} />
      <p className="text-zinc-400">{reward} {showWebsite ? "Voting happens right here on this website." : "Use your exact Minecraft name when you vote."} Tokens are added to your balance straight away.</p>
      {showWebsite && (
        <section className="card space-y-3">
          {!auth && <p className="text-sm text-zinc-400"><Link href="/login">Sign in</Link> or <Link href="/register">register</Link> to vote.</p>}
          {auth && !account && <p className="text-sm text-zinc-400">Link your Minecraft account first so we know who to reward: <Link href="/link">link now</Link>.</p>}
          {account && next && <p className="text-sm text-zinc-300">You already voted. You can vote again at <b>{next.toISOString().slice(0, 16).replace("T", " ")} UTC</b>.</p>}
          {account && (
            <form action={websiteVoteAction}>
              <input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="idempotencyKey" value={randomUUID()} />
              <button className="btn" disabled={next !== null}>{next ? "Already voted" : "Vote for the server"}</button>
            </form>)}
        </section>)}
      {showSites && (sites.length === 0 ? <p className="text-zinc-400">No other vote sites have been added.</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {sites.map((s) => (
            <a key={s.serviceName} href={s.url} target="_blank" rel="noopener noreferrer" className="card block hover:border-amber-500">
              <span className="font-semibold text-zinc-100">{s.serviceName}</span><span className="block text-sm text-zinc-500">Open vote page</span>
            </a>))}
        </div>))}
    </div>
  );
}
