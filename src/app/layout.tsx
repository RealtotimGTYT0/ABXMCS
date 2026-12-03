import "./globals.css";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { getPrisma } from "../lib/db.ts";
import { ALL_THEMES, STATIC_THEMES, ANIMATED_THEMES, effectiveTheme, getAppearance, type Appearance } from "../services/appearance.ts";
import { COLOR_KEYS, COLOR_LABELS, type ThemeColors, listBuiltinOverrides, listCustomThemes, parseMine, themeVars } from "../services/themes.ts";
import { currentAuth, csrfToken } from "../web/session.ts";
import { getDiscordUrl } from "../services/server-info.ts";
import { Announcements } from "./Announcements.tsx";
import { logoutAction, setMyThemeAction, setThemeAction } from "./actions.ts";

export async function generateMetadata(): Promise<Metadata> {
  const look = await getAppearance(getPrisma()).catch(() => null);
  return { title: look?.siteName || "TokenStore", description: "Earn tokens by playing. Spend them in the shop.", icons: { icon: look?.faviconUrl || "/default-icon.svg" } };
}
export const dynamic = "force-dynamic";

const FALLBACK: Appearance = { siteName: "TokenStore", logoUrl: null, backgroundUrl: null, defaultTheme: "dark" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const auth = await currentAuth().catch(() => null);
  const csrf = auth ? await csrfToken() : "";
  const look = await getAppearance(getPrisma()).catch(() => FALLBACK);
  const discordOn = !!(await getDiscordUrl(getPrisma()).catch(() => ""));
  const isAdmin = auth?.user.role === "ADMIN";
  const jar = await cookies();   // set by proxy.ts, and only for messages this site signed
  const customs = await listCustomThemes(getPrisma()).catch(() => []);
  const mine = parseMine(jar.get("ts_mine")?.value);
  const askedTheme = jar.get("ts_theme")?.value;
  const theme = askedTheme === "mine" && mine ? "mine" : effectiveTheme(askedTheme, look.defaultTheme, isAdmin, customs.map((c) => ({ id: c.id, animated: c.fx !== "none" })));
  const custom = customs.find((c) => c.id === theme);
  const overrides: Record<string, ThemeColors> = await listBuiltinOverrides(getPrisma()).catch(() => ({}));
  const colors = theme === "mine" ? mine : custom?.colors ?? overrides[theme];
  const htmlStyle = colors ? (themeVars(colors, custom ? { fx1: custom.fx1, fx2: custom.fx2 } : undefined) as CSSProperties) : undefined;
  const editColors = mine ?? custom?.colors ?? { bg: "#0f1115", card: "#181b22", line: "#2f3542", text: "#f2f4f8", muted: "#8b93a7", accent: "#fbbf24" };
  const bgStyle = look.backgroundUrl ? ({ "--bg-image": `url("${look.backgroundUrl}")` } as CSSProperties) : undefined;
  const choices: readonly string[] = isAdmin ? ALL_THEMES : STATIC_THEMES;
  return (
    <html lang="en" data-theme={theme} data-fx={custom?.fx ?? "none"} style={htmlStyle}>
      <body className={look.backgroundUrl ? "has-bg" : undefined} style={bgStyle}>
        <header className="border-b border-zinc-800">
          <nav className="mx-auto flex max-w-4xl flex-wrap items-center gap-4 px-4 py-3 text-sm">
            <Link href="/" className="flex items-center gap-2 font-bold text-zinc-100">
              {look.logoUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={look.logoUrl} alt="" className="h-7 w-auto" referrerPolicy="no-referrer" />}
              <span>{look.siteName}</span>
            </Link>
            <Link href="/shop">Shop</Link>
            <Link href="/vote">Vote</Link>
            <Link href="/events">Events</Link>
            <Link href="/news">News</Link>
            {discordOn && <a href="/discord">Discord</a>}
            <span className="flex-1" />
            <details className="relative">
              <summary className="btn-ghost cursor-pointer list-none">Theme</summary>
              <div className="absolute right-0 z-10 mt-2 w-56 space-y-1 rounded-lg border border-zinc-700 bg-zinc-900 p-2 shadow-lg">
                {choices.map((t) => (
                  <form key={t} action={setThemeAction}><input type="hidden" name="theme" value={t} />
                    <button className={`w-full rounded px-2 py-1 text-left text-sm hover:bg-zinc-800 ${t === theme ? "text-amber-400" : "text-zinc-300"}`}>
                      {t[0]!.toUpperCase() + t.slice(1)}{(ANIMATED_THEMES as readonly string[]).includes(t) ? " (animated)" : ""}
                    </button></form>))}
                {customs.filter((c) => c.fx === "none" || isAdmin).map((c) => (
                  <form key={c.id} action={setThemeAction}><input type="hidden" name="theme" value={c.id} />
                    <button className={`w-full rounded px-2 py-1 text-left text-sm hover:bg-zinc-800 ${c.id === theme ? "text-amber-400" : "text-zinc-300"}`}>{c.name}{c.fx !== "none" ? " (animated)" : ""}</button></form>))}
                <details className="border-t border-zinc-800 pt-1">
                  <summary className={`cursor-pointer rounded px-2 py-1 text-sm hover:bg-zinc-800 ${theme === "mine" ? "text-amber-400" : "text-zinc-300"}`}>My own colours…</summary>
                  <form action={setMyThemeAction} className="mt-2 space-y-1 px-1">
                    {COLOR_KEYS.map((k) => (
                      <label key={k} className="flex items-center justify-between gap-2 text-xs text-zinc-400">{COLOR_LABELS[k]}
                        <input type="color" name={k} defaultValue={editColors[k]} className="h-6 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent" /></label>))}
                    <button className="btn-ghost w-full border border-zinc-700">Use my colours</button>
                    <p className="text-[11px] text-zinc-500">Only you see this, colours only. Unreadable text is fixed for you.</p>
                  </form>
                </details>
              </div>
            </details>
            {auth ? (
              <>
                {isAdmin && <Link href="/admin">Admin</Link>}
                <Link href="/account">{auth.user.minecraftUsername}</Link>
                <form action={logoutAction}><input type="hidden" name="_csrf" value={csrf} /><button className="btn-ghost">Sign out</button></form>
              </>
            ) : (
              <><Link href="/login">Sign in</Link><Link href="/register" className="btn">Register</Link></>
            )}
          </nav>
        </header>
        <Announcements />
        <main className="mx-auto max-w-4xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
