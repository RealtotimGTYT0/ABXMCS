import type { Db } from "../lib/db.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError } from "../lib/errors.ts";
import { getSetting, setSetting } from "./settings.ts";

/**
 * Custom themes. Everything here is plain data (six hex colours, an animation picked from a fixed list), never CSS text, so a
 * theme can not smuggle styles or scripts into the page. Admins keep a list of site themes (still or animated);
 * every visitor can make one personal colours-only theme, stored in a cookie.
 */
export interface ThemeColors { bg: string; card: string; line: string; text: string; muted: string; accent: string }
export const COLOR_KEYS = ["bg", "card", "line", "text", "muted", "accent"] as const;
export const COLOR_LABELS: Record<(typeof COLOR_KEYS)[number], string> = {
  bg: "Page background", card: "Boxes / cards", line: "Borders", text: "Text", muted: "Quiet text", accent: "Buttons / links",
};

export const FX_NAMES = ["none", "gradient", "shift", "stars", "snow", "petals", "rain", "grid", "glow"] as const;
export type Fx = (typeof FX_NAMES)[number];
export const FX_LABELS: Record<Fx, string> = {
  none: "None (still)", gradient: "Drifting colour clouds", shift: "Slow colour wave", stars: "Twinkling stars", snow: "Falling snow",
  petals: "Falling petals", rain: "Rain", grid: "Scrolling grid", glow: "Pulsing glow",
};

export interface CustomTheme { id: string; name: string; colors: ThemeColors; fx: Fx; fx1: string; fx2: string }

const KEY = "themes.custom";
const MAX_THEMES = 40;
const HEX = /^#[0-9a-f]{6}$/;
export const normHex = (v: unknown): string | null => {
  const s = String(v ?? "").trim().toLowerCase();
  const m = /^#?([0-9a-f]{6})$/.exec(s);
  return m ? `#${m[1]}` : null;
};

const lum = (hex: string): number => {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
};
export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The CSS variables the whole site is built from (see globals.css). Only validated hex values ever reach here. */
export function themeVars(c: ThemeColors, fx: { fx1: string; fx2: string } = { fx1: c.accent, fx2: c.text }): Record<string, string> {
  return {
    "--z950": c.bg, "--z900": c.card, "--z800": `color-mix(in srgb, ${c.card} 55%, ${c.line})`, "--z700": c.line,
    "--z500": c.muted, "--z400": `color-mix(in srgb, ${c.muted} 65%, ${c.text})`, "--z300": `color-mix(in srgb, ${c.text} 82%, ${c.bg})`, "--z100": c.text,
    "--a300": `color-mix(in srgb, ${c.accent} 70%, white)`, "--a400": c.accent, "--a500": `color-mix(in srgb, ${c.accent} 85%, black)`,
    "--fx1": fx.fx1, "--fx2": fx.fx2,
  };
}

function colorsOf(input: Record<string, unknown>, what: string): ThemeColors {
  const out: Partial<ThemeColors> = {};
  for (const k of COLOR_KEYS) {
    const v = normHex(input[k]);
    if (!v) throw new AppError("VALIDATION", `${COLOR_LABELS[k]} must be a colour like #1a2b3c`);
    out[k] = v;
  }
  void what;
  return out as ThemeColors;
}

function parseList(raw: string | null): CustomTheme[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const list: CustomTheme[] = [];
    for (const t of arr as Record<string, unknown>[]) {
      const id = String(t.id ?? "");
      const fx = String(t.fx ?? "none") as Fx;
      const c = (t.colors ?? {}) as Record<string, unknown>;
      if (!/^c-[a-z0-9-]{2,24}$/.test(id) || !FX_NAMES.includes(fx)) continue;
      const colors = COLOR_KEYS.every((k) => HEX.test(String(c[k] ?? ""))) ? (c as unknown as ThemeColors) : null;
      const fx1 = normHex(t.fx1), fx2 = normHex(t.fx2);
      if (!colors || !fx1 || !fx2) continue;
      list.push({ id, name: String(t.name ?? id).slice(0, 24), colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, colors[k]])) as unknown as ThemeColors, fx, fx1, fx2 });
    }
    return list;
  } catch { return []; }
}

export async function listCustomThemes(db: Db): Promise<CustomTheme[]> {
  return parseList(await getSetting(db, KEY));
}

export interface ThemeInput { slug: string; name: string; colors: Record<string, unknown>; fx: string; fx1: string; fx2: string }

export async function saveCustomTheme(db: Db, input: ThemeInput, actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<CustomTheme> {
  const slug = input.slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{2,22}$/.test(slug)) throw new AppError("VALIDATION", "Theme id: 2 to 22 letters, numbers or dashes");
  const name = input.name.trim();
  if (!name || name.length > 24) throw new AppError("VALIDATION", "Theme name must be 1 to 24 characters");
  const colors = colorsOf(input.colors, "theme");
  if (contrast(colors.text, colors.bg) < 3) throw new AppError("VALIDATION", "Text and page background are too close in colour, so nobody could read the site. Pick a lighter text on a dark background (or the other way round).");
  if (!FX_NAMES.includes(input.fx as Fx)) throw new AppError("VALIDATION", "Unknown animation");
  const fx1 = normHex(input.fx1) ?? colors.accent, fx2 = normHex(input.fx2) ?? colors.text;
  const theme: CustomTheme = { id: `c-${slug}`, name, colors, fx: input.fx as Fx, fx1, fx2 };
  return db.$transaction(async (tx) => {
    const list = parseList(await getSetting(tx, KEY));
    const at = list.findIndex((t) => t.id === theme.id);
    if (at >= 0) list[at] = theme; else {
      if (list.length >= MAX_THEMES) throw new AppError("VALIDATION", `At most ${MAX_THEMES} custom themes`);
      list.push(theme);
    }
    await setSetting(tx, KEY, JSON.stringify(list));
    await writeAudit(tx, { ...actor, action: "theme.save", details: { id: theme.id, fx: theme.fx } });
    return theme;
  });
}

export async function deleteCustomTheme(db: Db, id: string, actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<void> {
  await db.$transaction(async (tx) => {
    const list = parseList(await getSetting(tx, KEY));
    if (!list.some((t) => t.id === id)) throw new AppError("NOT_FOUND", "That theme does not exist");
    await setSetting(tx, KEY, JSON.stringify(list.filter((t) => t.id !== id)));
    // a deleted theme must not stay the default for everybody
    if ((await getSetting(tx, "site.theme")) === id) await setSetting(tx, "site.theme", "dark");
    await writeAudit(tx, { ...actor, action: "theme.delete", details: { id } });
  });
}

// ---- a visitor's own colours-only theme (cookie "ts_mine": six hex values without # joined by "-") ----
export function parseMine(cookie: string | undefined): ThemeColors | null {
  const parts = (cookie ?? "").split("-");
  if (parts.length !== 6 || !parts.every((p) => /^[0-9a-f]{6}$/.test(p))) return null;
  const [bg, card, line, text, muted, accent] = parts.map((p) => `#${p}`) as [string, string, string, string, string, string];
  return { bg, card, line, text, muted, accent };
}

/** Builds the cookie value from form colours. Unreadable text is quietly swapped for white or black, so a visitor can't make the site unusable for themselves. */
export function mineCookie(colors: Record<string, unknown>): string | null {
  const c: Partial<ThemeColors> = {};
  for (const k of COLOR_KEYS) { const v = normHex(colors[k]); if (!v) return null; c[k] = v; }
  const t = c as ThemeColors;
  if (contrast(t.text, t.bg) < 4.5) t.text = contrast("#ffffff", t.bg) >= contrast("#000000", t.bg) ? "#ffffff" : "#000000";
  if (contrast(t.accent, t.bg) < 3) t.accent = t.text;
  return COLOR_KEYS.map((k) => t[k].slice(1)).join("-");
}

// ---- changed colours of the built-in themes (the animations stay as they are; only the six colours can be edited) ----
const OVERRIDE_KEY = "themes.builtin";
function parseOverrides(raw: string | null): Record<string, ThemeColors> {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    const out: Record<string, ThemeColors> = {};
    for (const [id, c] of Object.entries(obj)) {
      if (!/^[a-z-]{2,24}$/.test(id) || !c || !COLOR_KEYS.every((k) => HEX.test(String(c[k] ?? "")))) continue;
      out[id] = Object.fromEntries(COLOR_KEYS.map((k) => [k, String(c[k])])) as unknown as ThemeColors;
    }
    return out;
  } catch { return {}; }
}
export async function listBuiltinOverrides(db: Db): Promise<Record<string, ThemeColors>> {
  return parseOverrides(await getSetting(db, OVERRIDE_KEY));
}
export async function saveBuiltinOverride(db: Db, id: string, colors: Record<string, unknown>, known: readonly string[], actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<void> {
  if (!known.includes(id)) throw new AppError("VALIDATION", "Unknown built-in theme");
  const c = colorsOf(colors, "theme");
  if (contrast(c.text, c.bg) < 3) throw new AppError("VALIDATION", "Text and page background are too close in colour, so nobody could read the site. Pick a lighter text on a dark background (or the other way round).");
  await db.$transaction(async (tx) => {
    const all = parseOverrides(await getSetting(tx, OVERRIDE_KEY));
    all[id] = c;
    await setSetting(tx, OVERRIDE_KEY, JSON.stringify(all));
    await writeAudit(tx, { ...actor, action: "theme.builtin.save", details: { id } });
  });
}
export async function resetBuiltinOverride(db: Db, id: string, actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<void> {
  await db.$transaction(async (tx) => {
    const all = parseOverrides(await getSetting(tx, OVERRIDE_KEY));
    delete all[id];
    await setSetting(tx, OVERRIDE_KEY, JSON.stringify(all));
    await writeAudit(tx, { ...actor, action: "theme.builtin.reset", details: { id } });
  });
}
