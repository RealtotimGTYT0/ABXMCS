import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { contrast, deleteCustomTheme, listCustomThemes, mineCookie, normHex, parseMine, saveCustomTheme, themeVars } from "../src/services/themes.ts";
import { effectiveTheme, getAppearance, setAppearance } from "../src/services/appearance.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const actor = { actorLabel: "web:Boss" };
const colors = { bg: "#0f1115", card: "#181b22", line: "#2f3542", text: "#f2f4f8", muted: "#8b93a7", accent: "#fbbf24" };
const make = (slug: string, over: Record<string, unknown> = {}) =>
  saveCustomTheme(t.prisma, { slug, name: `Theme ${slug}`, colors, fx: "none", fx1: "#ff0000", fx2: "#00ff00", ...over } as never, actor);

describe("custom themes", () => {
  it("saves, updates in place, lists, and validates", async () => {
    const a = await make("night");
    expect(a.id).toBe("c-night");
    await make("night", { name: "Renamed", fx: "snow" });
    const list = await listCustomThemes(t.prisma);
    expect(list.filter((x) => x.id === "c-night")).toHaveLength(1);
    expect(list.find((x) => x.id === "c-night")).toMatchObject({ name: "Renamed", fx: "snow", fx1: "#ff0000" });
    await expect(make("x")).rejects.toMatchObject({ code: "VALIDATION" });                                   // id too short
    await expect(make("bad id!")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(make("okay", { fx: "evil-css" })).rejects.toMatchObject({ code: "VALIDATION" });           // only listed animations
    await expect(make("okay", { colors: { ...colors, bg: "red; background:url(x)" } })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(make("okay", { colors: { ...colors, text: "#101216" } })).rejects.toMatchObject({ code: "VALIDATION" });   // unreadable
  });

  it("only valid hex colours ever reach the CSS variables", () => {
    for (const v of Object.values(themeVars({ bg: "#000000", card: "#111111", line: "#222222", text: "#ffffff", muted: "#999999", accent: "#ff00ff" }))) {
      expect(v).toMatch(/^(#[0-9a-f]{6}|color-mix\(in srgb, #[0-9a-f]{6} \d+%, (#[0-9a-f]{6}|white|black)\))$/);
    }
    expect(normHex("FFAA00")).toBe("#ffaa00");
    expect(normHex("#12345")).toBeNull();
    expect(normHex("javascript:1")).toBeNull();
  });

  it("is usable as the site default, and deleting it resets the default", async () => {
    await make("party", { fx: "stars" });
    await setAppearance(t.prisma, { siteName: "S", logoUrl: null, backgroundUrl: null, defaultTheme: "c-party" }, actor);
    expect((await getAppearance(t.prisma)).defaultTheme).toBe("c-party");
    await expect(setAppearance(t.prisma, { siteName: "S", logoUrl: null, backgroundUrl: null, defaultTheme: "c-ghost" }, actor)).rejects.toMatchObject({ code: "VALIDATION" });
    await deleteCustomTheme(t.prisma, "c-party", actor);
    expect((await getAppearance(t.prisma)).defaultTheme).toBe("dark");
    await expect(deleteCustomTheme(t.prisma, "c-party", actor)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("animated custom themes are admin-only; still ones are for everybody; unknown ones fall back", () => {
    const customs = [{ id: "c-still", animated: false }, { id: "c-moving", animated: true }];
    expect(effectiveTheme("c-still", "dark", false, customs)).toBe("c-still");
    expect(effectiveTheme("c-moving", "dark", false, customs)).toBe("dark");
    expect(effectiveTheme("c-moving", "dark", true, customs)).toBe("c-moving");
    expect(effectiveTheme("c-gone", "ocean", true, customs)).toBe("ocean");
    expect(effectiveTheme(undefined, "c-gone", true, customs)).toBe("dark");
    expect(effectiveTheme(undefined, "c-moving", false, customs)).toBe("c-moving");   // the admin chose it as the site default
  });
});

describe("a visitor's own colours", () => {
  it("round-trips, rejects junk and fixes unreadable text", () => {
    const v = mineCookie(colors)!;
    expect(parseMine(v)).toEqual(colors);
    expect(mineCookie({ ...colors, bg: "nope" })).toBeNull();
    expect(parseMine("zzzzzz-1-2-3-4-5")).toBeNull();
    expect(parseMine(undefined)).toBeNull();
    const fixed = parseMine(mineCookie({ ...colors, text: "#101216" })!)!;   // dark text on a dark page
    expect(contrast(fixed.text, fixed.bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("seasonal themes", () => {
  it("are all known; the four still ones can be used in embeds, the animated ones are admin only", async () => {
    const { ALL_THEMES, STATIC_THEMES, ANIMATED_THEMES, THEME_COLORS, isAnimated } = await import("../src/services/appearance.ts");
    for (const t of ["halloween", "christmas", "easter", "summer"]) { expect(STATIC_THEMES).toContain(t); expect(THEME_COLORS[t]).toBeTruthy(); expect(isAnimated(t)).toBe(false); }
    for (const t of ["halloween-night", "christmas-lights", "easter-meadow", "summer-beach"]) { expect(ANIMATED_THEMES).toContain(t); expect(isAnimated(t)).toBe(true); expect(ALL_THEMES).toContain(t); }
  });
});

describe("editing built-in themes", () => {
  it("saves, validates and resets colours of a built-in theme", async () => {
    const { listBuiltinOverrides, saveBuiltinOverride, resetBuiltinOverride } = await import("../src/services/themes.ts");
    const { ALL_THEMES, THEME_COLORS } = await import("../src/services/appearance.ts");
    for (const id of ALL_THEMES) expect(THEME_COLORS[id], id).toBeTruthy();
    const a = { actorLabel: "t" };
    const good = { bg: "#101010", card: "#202020", line: "#303030", text: "#f0f0f0", muted: "#a0a0a0", accent: "#ff00aa" };
    await saveBuiltinOverride(t.prisma, "ocean", good, ALL_THEMES, a);
    expect((await listBuiltinOverrides(t.prisma)).ocean).toEqual(good);
    await expect(saveBuiltinOverride(t.prisma, "nope", good, ALL_THEMES, a)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveBuiltinOverride(t.prisma, "ocean", { ...good, text: "#111111" }, ALL_THEMES, a)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveBuiltinOverride(t.prisma, "ocean", { ...good, accent: "red; x" }, ALL_THEMES, a)).rejects.toMatchObject({ code: "VALIDATION" });
    await resetBuiltinOverride(t.prisma, "ocean", a);
    expect((await listBuiltinOverrides(t.prisma)).ocean).toBeUndefined();
  });
});
