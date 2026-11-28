import type { Db } from "../lib/db.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError } from "../lib/errors.ts";
import { parseImageRef } from "../lib/commands.ts";
import { getSetting, setSetting } from "./settings.ts";
import { listCustomThemes } from "./themes.ts";

export const STATIC_THEMES = ["dark", "light", "midnight", "ocean", "forest", "sunset", "halloween", "christmas", "easter", "summer"] as const;
/** Animated themes can only be chosen by admins (personally or as the site default). */
export const ANIMATED_THEMES = ["aurora", "starfield", "neon", "lava", "matrix", "sakura", "snow", "synthwave", "tide", "candy", "halloween-night", "christmas-lights", "easter-meadow", "summer-beach"] as const;
export const ALL_THEMES: readonly string[] = [...STATIC_THEMES, ...ANIMATED_THEMES];
export const isAnimated = (t: string) => (ANIMATED_THEMES as readonly string[]).includes(t);

const K = { siteName: "site.name", logo: "site.logo_url", background: "site.background_url", theme: "site.theme", favicon: "site.favicon_url" } as const;

export interface Appearance { siteName: string; logoUrl: string | null; backgroundUrl: string | null; defaultTheme: string; faviconUrl?: string | null }

export async function getAppearance(db: Db): Promise<Appearance> {
  const [name, logo, bg, theme, fav] = await Promise.all([K.siteName, K.logo, K.background, K.theme, K.favicon].map((k) => getSetting(db, k)));
  return { siteName: name || "TokenStore", logoUrl: logo || null, backgroundUrl: bg || null, defaultTheme: theme && (ALL_THEMES.includes(theme) || /^c-[a-z0-9-]{2,24}$/.test(theme)) ? theme : "dark", faviconUrl: fav || null };
}

export async function setAppearance(db: Db, p: Appearance, actor: { actorUserId?: string | null; actorLabel?: string | null }) {
  const siteName = p.siteName.trim();
  if (!siteName || siteName.length > 40) throw new AppError("VALIDATION", "Site name must be 1 to 40 characters");
  const logo = parseImageRef(p.logoUrl ?? "", "Logo link");
  const bg = parseImageRef(p.backgroundUrl ?? "", "Background image link");
  // undefined = leave the current tab icon alone (older callers); "" = back to the default icon
  const fav = p.faviconUrl === undefined ? undefined : parseImageRef(p.faviconUrl ?? "", "Tab icon link");
  if (!ALL_THEMES.includes(p.defaultTheme) && !(await listCustomThemes(db)).some((t) => t.id === p.defaultTheme)) throw new AppError("VALIDATION", "Unknown theme");
  await db.$transaction(async (tx) => {
    await setSetting(tx, K.siteName, siteName);
    await setSetting(tx, K.logo, logo ?? "");
    await setSetting(tx, K.background, bg ?? "");
    await setSetting(tx, K.theme, p.defaultTheme);
    if (fav !== undefined) await setSetting(tx, K.favicon, fav ?? "");
    await writeAudit(tx, { ...actor, action: "appearance.update", details: { theme: p.defaultTheme } });
  });
}

/**
 * Which theme to actually show. A personal choice wins, but an animated one is only honoured for admins,
 * so a regular player cannot get one by editing a cookie.
 */
export function effectiveTheme(personal: string | undefined, siteDefault: string, isAdmin: boolean, customs: { id: string; animated: boolean }[] = []): string {
  const pick = (t: string): { ok: boolean; animated: boolean } => {
    if (ALL_THEMES.includes(t)) return { ok: true, animated: isAnimated(t) };
    const c = customs.find((x) => x.id === t);
    return { ok: !!c, animated: !!c?.animated };
  };
  if (personal) { const p = pick(personal); if (p.ok && (!p.animated || isAdmin)) return personal; }
  return pick(siteDefault).ok ? siteDefault : "dark";
}

/** Colours of each theme (kept in step with globals.css) for pages that cannot use the site stylesheet, such as the Discord embed. */
export const THEME_COLORS: Record<string, { bg: string; card: string; line: string; text: string; muted: string; accent: string }> = {
  dark: { bg: "#09090b", card: "#18181b", line: "#3f3f46", text: "#f4f4f5", muted: "#a1a1aa", accent: "#fbbf24" },
  light: { bg: "#fafafa", card: "#ffffff", line: "#d4d4d8", text: "#18181b", muted: "#52525b", accent: "#b45309" },
  midnight: { bg: "#0b1020", card: "#131a33", line: "#2c3a6b", text: "#eef1ff", muted: "#9aa5cc", accent: "#a78bfa" },
  ocean: { bg: "#06161d", card: "#0b2530", line: "#1d516a", text: "#eaf8ff", muted: "#8dbdd0", accent: "#22d3ee" },
  forest: { bg: "#0a140d", card: "#112016", line: "#2a4d38", text: "#effaf1", muted: "#9bc2a6", accent: "#a3e635" },
  sunset: { bg: "#1a0d12", card: "#29121b", line: "#5e2a3c", text: "#fff0f3", muted: "#cc9aa9", accent: "#fb923c" },
  halloween: { bg: "#120a05", card: "#1f1209", line: "#5a3312", text: "#fff3e6", muted: "#c79e78", accent: "#ff7a1a" },
  christmas: { bg: "#0b1a12", card: "#12281b", line: "#2f5d3f", text: "#fff7f7", muted: "#a3c7ad", accent: "#ef4444" },
  easter: { bg: "#fdf7ff", card: "#ffffff", line: "#dcc4f0", text: "#2a1740", muted: "#6b4a88", accent: "#7c3aed" },
  summer: { bg: "#fffbea", card: "#ffffff", line: "#f7d774", text: "#2b2105", muted: "#6b5210", accent: "#c2410c" },
  "aurora": { bg: "#050b14", card: "#0b1626", line: "#1d3a57", text: "#eef8ff", muted: "#93b4cf", accent: "#5eead4" },
  "starfield": { bg: "#02030a", card: "#0a0d1c", line: "#252d52", text: "#f3f4ff", muted: "#9aa3cf", accent: "#facc15" },
  "neon": { bg: "#0a0612", card: "#140b24", line: "#33205c", text: "#f6f0ff", muted: "#a995d3", accent: "#e879f9" },
  "lava": { bg: "#0f0503", card: "#1c0a05", line: "#5a2410", text: "#fff3ec", muted: "#d09a80", accent: "#fb923c" },
  "matrix": { bg: "#010a03", card: "#04140a", line: "#0f4a22", text: "#eafff0", muted: "#7cc794", accent: "#4ade80" },
  "sakura": { bg: "#150a12", card: "#24101d", line: "#65304f", text: "#fff0f7", muted: "#dba6c1", accent: "#f9a8d4" },
  "snow": { bg: "#07111c", card: "#0d1c2e", line: "#285075", text: "#f4faff", muted: "#a3c3dc", accent: "#7dd3fc" },
  "synthwave": { bg: "#0d0221", card: "#1a0536", line: "#4b1a8a", text: "#f8f1ff", muted: "#bf9cf0", accent: "#f472b6" },
  "tide": { bg: "#02121a", card: "#062030", line: "#136079", text: "#eefbff", muted: "#92cbdd", accent: "#22d3ee" },
  "candy": { bg: "#12081a", card: "#1e0f2c", line: "#582d80", text: "#fcf3ff", muted: "#cba7e6", accent: "#f0abfc" },
  "halloween-night": { bg: "#0d0614", card: "#1a0f26", line: "#4a2a6b", text: "#fff1e0", muted: "#c8a5d9", accent: "#ff7a1a" },
  "christmas-lights": { bg: "#08150e", card: "#0f2418", line: "#2f5d3f", text: "#fff7f7", muted: "#a3c7ad", accent: "#ef4444" },
  "easter-meadow": { bg: "#f8f4ff", card: "#ffffff", line: "#cfe9c8", text: "#1f2f1d", muted: "#4f6f4a", accent: "#db2777" },
  "summer-beach": { bg: "#e9f8ff", card: "#ffffff", line: "#a9dcef", text: "#08293a", muted: "#1f5c76", accent: "#ea580c" },
};
