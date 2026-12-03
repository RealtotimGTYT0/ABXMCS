import Link from "next/link";
import type { CSSProperties } from "react";
import { getPrisma } from "../lib/db.ts";
import { leaderboard } from "../services/queries.ts";
import { getEarningConfig } from "../services/settings.ts";
import { topRankNames } from "../services/ranks.ts";
import { TEMPLATES, getTemplate } from "../services/templates.ts";
import { Rich } from "./Rich.tsx";
import { SkinHead } from "./SkinHead.tsx";
import { skinVersions } from "../services/skins.ts";
import { ServerInfo } from "./ServerInfo.tsx";

const delay = (s: number) => ({ "--d": `${s}s` }) as CSSProperties;
const MEDALS = ["#fbbf24", "#cbd5e1", "#d97706"];   // gold, silver, bronze

function Coin({ glyph }: { glyph: string }) {
  return (
    <div className="coin-stage" aria-hidden="true">
      <div className="coin-glow" />
      <div className="coin-float">
        <svg viewBox="0 0 120 120" className="coin-spin" width="170" height="170">
          <defs>
            <linearGradient id="coinFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--a300)" /><stop offset="1" stopColor="var(--a500)" /></linearGradient>
          </defs>
          <circle cx="60" cy="60" r="54" fill="url(#coinFace)" stroke="var(--a500)" strokeWidth="5" />
          <circle cx="60" cy="60" r="41" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeDasharray="3 6" />
          <text x="60" y="80" textAnchor="middle" fontSize="58" fontWeight="800" fill="rgba(0,0,0,.45)" fontFamily="system-ui, sans-serif">{glyph}</text>
        </svg>
      </div>
      <span className="spark" style={{ top: "12%", left: "18%", ...delay(0) }} /><span className="spark" style={{ top: "70%", left: "8%", ...delay(.9) }} />
      <span className="spark" style={{ top: "22%", left: "88%", ...delay(1.7) }} /><span className="spark" style={{ top: "80%", left: "82%", ...delay(.4) }} />
    </div>
  );
}

export default async function Home() {
  const db = getPrisma();
  const now = new Date();
  const [tpl, rows, cfg, events] = await Promise.all([
    getTemplate(db).catch(() => null),
    leaderboard(db, 10).catch(() => []),
    getEarningConfig(db).catch(() => ({ secondsPerToken: 3600 })),
    db.shopEvent.findMany({ where: { enabled: true, startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { endsAt: "asc" }, take: 3 }).catch(() => []),
  ]);
  const t = tpl ?? TEMPLATES[0]!;
  const accts = rows.length ? await db.minecraftAccount.findMany({ where: { username: { in: rows.map((r) => r.username) } }, select: { id: true, username: true } }).catch(() => []) : [];
  const skins = await skinVersions(db, accts.map((a) => a.id)).catch(() => new Map<string, number>());
  const skinOf = (u: string) => { const a = accts.find((x) => x.username === u); return a ? { id: a.id, v: skins.get(a.id) } : null; };
  const ranks = await topRankNames(db, accts.map((a) => a.id)).catch(() => new Map<string, string>());
  const rankOf = (u: string) => { const a = accts.find((x) => x.username === u); return a ? ranks.get(a.id) : undefined; };
  const minutes = Math.round(cfg.secondsPerToken / 60);
  const every = minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `${minutes} minutes`;
  const fill = (x: string) => x.replaceAll("{every}", every);
  return (
    <div className="space-y-12">
      {events.length > 0 && (
        <Link href="/events" className="event-banner rise" style={delay(0)}>
          <span className="live-dot" /> <b>{events.map((e) => e.name).join(" · ")}</b> is live now, with limited-time items. Get your voucher and spend it before it ends →
        </Link>
      )}

      <section className="hero">
        <div className="hero-dots" aria-hidden="true" />
        <div className="hero-text">
          <p className="eyebrow rise" style={delay(0)}>{t.eyebrow}</p>
          <h1 aria-label={t.words.join(" ")} className="hero-title">
            <span className="rise" style={delay(.08)}>{t.words[0]}</span> <span className="rise" style={delay(.2)}>{t.words[1]}</span> <span className="rise shimmer" style={delay(.32)}>{t.words[2]}</span>
          </h1>
          <p className="mt-4 max-w-xl text-zinc-400 rise" style={delay(.5)}>{fill(t.tagline)}</p>
          <div className="mt-6 flex flex-wrap gap-3 rise" style={delay(.65)}>
            <Link href="/register" className="btn glow-btn">{t.primary}</Link>
            <Link href="/shop" className="btn-ghost">{t.secondary}</Link>
          </div>
        </div>
        <Coin glyph={t.coin} />
      </section>

      <ServerInfo />

      <section>
        <h2 className="mb-4 text-center text-sm font-semibold uppercase tracking-widest text-zinc-400 rise" style={delay(0)}>How it works</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {t.steps.map(([title, text], i) => (
            <div key={title} className="card step rise" style={delay(.1 + i * .12)}>
              <span className="step-no">{i + 1}</span>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-zinc-400">{fill(text)}</p>
            </div>))}
        </div>
      </section>

      <section className="card rise" style={delay(.1)}>
        <h2 className="mb-3 font-semibold">Top token holders</h2>
        {rows.length === 0 ? <p className="text-sm text-zinc-400">Nobody yet. Be the first!</p> : (
          <ol className="space-y-1 text-sm">
            {rows.map((r, i) => (
              <li key={r.rank} className="lb-row" style={delay(.15 + i * .06)}>
                <span className="flex items-center gap-2">
                  <span className="medal" style={i < 3 ? { background: MEDALS[i], color: "#1a1a1a" } : undefined}>{r.rank}</span>
                  {skinOf(r.username) && <SkinHead id={skinOf(r.username)!.id} v={skinOf(r.username)!.v} size={22} />}
                  {rankOf(r.username) && <Rich text={rankOf(r.username)!} />} <Link href={`/u/${r.username}`} className="hover:underline">{r.username}</Link>
                </span>
                <span className="font-semibold text-amber-400">{r.balance}</span>
              </li>))}
          </ol>)}
      </section>
    </div>
  );
}
