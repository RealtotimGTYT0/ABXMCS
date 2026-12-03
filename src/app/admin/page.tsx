import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../lib/db.ts";
import { csrfToken, currentAuth } from "../../web/session.ts";
import { getEarningConfig } from "../../services/settings.ts";
import { getStaffRanks } from "../../services/profiles.ts";
import { getDiscordUrl } from "../../services/server-info.ts";
import { adminAdjustAction, adminDiscordAction, adminProfileStaffAction, adminRateAction, adminServerInfoAction, adminVoteAction, leaderboardLinkedOnlyAction } from "../actions.ts";
import { getServerInfo } from "../../services/server-info.ts";
import { getVoteConfig, getVoteMode, listVoteSites } from "../../services/votes.ts";
import { LB_LINKED_ONLY_KEY } from "../../services/queries.ts";
import { Rich } from "../Rich.tsx";
import { Notice } from "../Notice.tsx";
import { AdminNav } from "./AdminNav.tsx";

export default async function Admin({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const { e, ok } = await searchParams;
  const db = getPrisma();
  const csrf = await csrfToken();
  const linkedOnly = (await db.setting.findUnique({ where: { key: LB_LINKED_ONLY_KEY } }))?.value === "1";
  const discordUrl = await getDiscordUrl(db);
  const staffRanks = await getStaffRanks(db);
  const [serverInfo, cfg, purchases, review, servers, voteCfg, voteMode, voteSites] = await Promise.all([
    getServerInfo(db),
    getEarningConfig(db),
    db.purchase.findMany({ orderBy: { createdAt: "desc" }, take: 15, include: { account: { select: { username: true } } } }),
    db.rewardQueue.findMany({ where: { status: { in: ["NEEDS_REVIEW", "FAILED"] } }, orderBy: { updatedAt: "desc" }, take: 20, include: { purchase: { select: { productName: true } }, account: { select: { username: true } } } }),
    db.serverInstance.findMany({ orderBy: { lastSeenAt: "desc" }, take: 5 }),
    getVoteConfig(db),
    getVoteMode(db),
    listVoteSites(db),
  ]);
  const hidden = <input type="hidden" name="_csrf" value={csrf} />;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="overview" />
      <Notice error={e} ok={ok} />
      <section className="card"><h2 className="mb-2 font-semibold">Connected servers</h2>
        {servers.length === 0 ? <p className="text-sm text-zinc-400">No server has contacted the site yet.</p> : servers.map((s) => <p key={s.id} className="text-sm">{s.name} <span className="text-zinc-500">last seen {s.lastSeenAt?.toISOString().slice(0, 16).replace("T", " ")}</span></p>)}</section>
      <section className="card space-y-2"><h2 className="font-semibold">Discord link</h2>
        <p className="text-sm text-zinc-400">Visitors who open <code className="text-amber-400">/discord</code> on your site are sent to this invite link (and a Discord button appears in the top menu). Use a permanent invite so it never expires.</p>
        <form action={adminDiscordAction} className="flex flex-wrap items-end gap-3">{hidden}
          <div className="min-w-[16rem] flex-1"><label className="label" htmlFor="discordUrl">Discord invite link (empty = off)</label><input id="discordUrl" name="discordUrl" defaultValue={discordUrl} placeholder="https://discord.gg/yourcode" className="input" maxLength={200} /></div>
          <button className="btn">Save Discord link</button>
        </form>
      </section>
      <section className="card space-y-2"><h2 className="font-semibold">Profiles: who may use moving pictures</h2>
        <p className="text-sm text-zinc-400">Everyone can set a still avatar and banner on their profile (PNG, JPG or WebP). Moving ones (GIF and animated WebP/PNG) are for staff. Website admins always count as staff. Also allow players holding these ranks (rank names, separated by commas):</p>
        <form action={adminProfileStaffAction} className="flex flex-wrap items-end gap-3">{hidden}
          <div className="min-w-[16rem] flex-1"><label className="label" htmlFor="staffRanks">Staff ranks</label><input id="staffRanks" name="ranks" defaultValue={staffRanks.join(", ")} placeholder="moderator, helper" className="input" maxLength={300} /></div>
          <button className="btn">Save staff ranks</button>
        </form>
      </section>
      <section className="card"><h2 className="mb-2 font-semibold">Server address and live status</h2>
        <form action={adminServerInfoAction} className="space-y-3">{hidden}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-3"><label className="label" htmlFor="javaAddress">Java server address (add :port only if it is not 25565)</label><input id="javaAddress" name="javaAddress" defaultValue={serverInfo.javaAddress} placeholder="play.example.com" className="input" maxLength={260} /></div>
            <div className="sm:col-span-2"><label className="label" htmlFor="bedrockAddress">Bedrock address (leave empty if you have none)</label><input id="bedrockAddress" name="bedrockAddress" defaultValue={serverInfo.bedrockAddress} placeholder="play.example.com" className="input" maxLength={260} /></div>
            <div><label className="label" htmlFor="bedrockPort">Bedrock port</label><input id="bedrockPort" name="bedrockPort" type="number" min="1" max="65535" defaultValue={serverInfo.bedrockPort} className="input" /></div>
            <div className="sm:col-span-3"><label className="label" htmlFor="bedrockConnectUrl">Bedrock "Connect" button link (optional; leave empty and one is made from the address and port above)</label><input id="bedrockConnectUrl" name="bedrockConnectUrl" defaultValue={serverInfo.bedrockConnectUrl} placeholder="minecraft://?addExternalServer=My Server|play.example.com:19132" className="input" maxLength={300} /></div>
            <div className="sm:col-span-3"><label className="label" htmlFor="motd">Message of the day to show when the server cannot be reached (optional; colours like &6Gold, &#ff8800, &lt;gradient:red:blue&gt;text&lt;/gradient&gt;). The live one from the server is shown whenever it answers.</label><input id="motd" name="motd" defaultValue={serverInfo.motd} className="input" maxLength={400} /></div>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="showStatus" value="1" defaultChecked={serverInfo.showStatus} /> Show live status (online/offline and player count) on the home page</label>
          <button className="btn">Save</button>
        </form>
        <p className="mt-2 text-xs text-zinc-500">The website asks the server for its status itself, at most once every 30 seconds. Private addresses (like 192.168.x.x) are never contacted. Bedrock status uses UDP; some hosts block it, and then Bedrock shows as offline even though it works for players.</p></section>
      <section className="card"><h2 className="mb-2 font-semibold">Earning rate</h2>
        <p className="mb-3 text-sm text-zinc-400">Currently 1 token per {Math.round(cfg.secondsPerToken / 60)} minutes (source: {cfg.source}).</p>
        <form action={adminRateAction} className="flex gap-2">{hidden}<input name="minutes" type="number" min="1" step="1" defaultValue={Math.round(cfg.secondsPerToken / 60)} className="input max-w-32" /><button className="btn">Save</button></form></section>
      <section className="card"><h2 className="mb-2 font-semibold">Voting</h2>
        <form action={adminVoteAction} className="space-y-3">{hidden}
          <div className="flex flex-wrap gap-3">
            <div><label className="label" htmlFor="tokens">Tokens per vote (0 = off)</label><input id="tokens" name="tokens" type="number" min="0" max="1000" defaultValue={voteCfg.tokens} className="input w-40" /></div>
            <div><label className="label" htmlFor="cooldownHours">Hours between rewards per site</label><input id="cooldownHours" name="cooldownHours" type="number" min="1" max="168" defaultValue={voteCfg.cooldownHours} className="input w-40" /></div>
          </div>
          <div><label className="label" htmlFor="mode">Where can players vote?</label>
            <select id="mode" name="mode" defaultValue={voteMode} className="input max-w-md">
              <option value="website">Only on this website (the Vote button)</option>
              <option value="external">Only on vote-list sites (Votifier)</option>
              <option value="both">Both</option>
            </select></div>
          <div><label className="label" htmlFor="sites">Vote-list sites (used when the mode is not &quot;website only&quot;): one per line, <code>name | https://link</code></label>
            <textarea id="sites" name="sites" rows={4} className="input font-mono" defaultValue={voteSites.map((v) => `${v.serviceName} | ${v.url}`).join("\n")} /></div>
          <button className="btn">Save voting</button>
        </form>
        <p className="mt-2 text-xs text-zinc-500">The name must match the service name the list site sends through Votifier (it is shown in the Votifier console message when a vote arrives).</p></section>
      <section className="card"><h2 className="mb-2 font-semibold">Leaderboard</h2>
        <form action={leaderboardLinkedOnlyAction} className="space-y-2">{hidden}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="linkedOnly" value="1" defaultChecked={linkedOnly} /> Only list players who have a website account (hides names nobody registered)</label>
          <button className="btn">Save</button></form>
        <p className="mt-2 text-xs text-zinc-500">Applies to the website, the Discord embed and /tokens top. For single players use /tokens admin lb hide|ban.</p></section>
      <section className="card"><h2 className="mb-2 font-semibold">Adjust a player&apos;s tokens</h2>
        <form action={adminAdjustAction} className="flex flex-wrap gap-2">{hidden}
          <input name="username" placeholder="Minecraft name" className="input max-w-48" required />
          <select name="action" className="input max-w-32"><option value="give">give</option><option value="take">take</option><option value="set">set</option></select>
          <input name="amount" type="number" min="0" placeholder="amount" className="input max-w-32" required /><button className="btn">Apply</button></form>
        <p className="mt-2 text-xs text-zinc-500">Every change is written to the audit log.</p></section>
      <section className="card"><h2 className="mb-2 font-semibold">Rewards needing attention</h2>
        {review.length === 0 ? <p className="text-sm text-zinc-400">None.</p> : review.map((r) => <p key={r.id} className="text-sm"><b>{r.account.username}</b> · <Rich text={r.purchase.productName} /> · {r.status} <span className="text-zinc-500">{r.lastError ?? ""}</span></p>)}
        <p className="mt-2 text-xs text-zinc-500">NEEDS_REVIEW means the server may or may not have run the commands. Check in-game before re-giving anything.</p></section>
      <section className="card"><h2 className="mb-2 font-semibold">Recent purchases</h2>
        <table className="w-full text-sm"><tbody>{purchases.map((p) => <tr key={p.id} className="border-t border-zinc-800"><td className="py-1 text-zinc-400">{p.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td><td>{p.account.username}</td><td><Rich text={p.productName} /></td><td>{p.unitPrice}</td><td className="text-right text-zinc-500">{p.status}</td></tr>)}</tbody></table></section>
    </div>
  );
}
