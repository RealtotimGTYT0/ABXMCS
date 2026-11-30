import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { motdSegments } from "../src/lib/motd.ts";
import { bedrockConnectLink, getServerInfo, setServerInfo, validateConnectUrl } from "../src/services/server-info.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const text = (d: unknown) => motdSegments(d).map((s) => s.text).join("");

describe("motd colours", () => {
  it("reads old section-sign codes, including hex", () => {
    const s = motdSegments("§6§lAB Blitz §r§7plays §x§f§f§0§0§0§0red");
    expect(s[0]).toMatchObject({ text: "AB Blitz ", color: "#ffaa00", bold: true });
    expect(s[1]).toMatchObject({ text: "plays ", color: "#aaaaaa" });
    expect(s[2]).toMatchObject({ text: "red", color: "#ff0000" });
  });
  it("reads JSON components with nesting and inherited style", () => {
    const s = motdSegments({ text: "", extra: [{ text: "Hello ", color: "gold", bold: true, extra: [{ text: "deep" }] }, { text: "x", color: "#00ff88" }] });
    expect(s.find((x) => x.text === "Hello ")).toMatchObject({ color: "#ffaa00", bold: true });
    expect(s.find((x) => x.text === "deep")).toMatchObject({ color: "#ffaa00", bold: true });
    expect(s.find((x) => x.text === "x")?.color).toBe("#00ff88");
  });
  it("reads MiniMessage that a server showed raw", () => {
    const s = motdSegments("<gradient:#ff0000:#0000ff>Gradient</gradient> <bold>bold</bold>");
    expect(text("<gradient:#ff0000:#0000ff>Gradient</gradient>")).toBe("Gradient");
    expect(new Set(s.filter((x) => x.text !== " ").map((x) => x.color)).size).toBeGreaterThan(2);
  });
  it("never lets a bad colour or odd input through", () => {
    for (const x of motdSegments({ text: "a", color: "red;background:url(x)" })) expect(x.color ?? "").not.toMatch(/url|;/);
    expect(motdSegments(null)).toEqual([]);
    expect(motdSegments(12)).toEqual([]);
    expect(text("a".repeat(5000)).length).toBeLessThanOrEqual(400);
    const deep: Record<string, unknown> = { text: "x" }; let cur = deep; for (let i = 0; i < 50; i++) { const n = { text: "y" }; cur.extra = [n]; cur = n; }
    expect(() => motdSegments(deep)).not.toThrow();
  });
});

describe("bedrock connect link", () => {
  it("is built from the address and port unless the admin typed one", () => {
    expect(bedrockConnectLink({ bedrockAddress: "play.example.com", bedrockPort: 19133, bedrockConnectUrl: "" })).toBe("minecraft://?addExternalServer=play.example.com|play.example.com:19133");
    expect(bedrockConnectLink({ bedrockAddress: "", bedrockPort: 19132, bedrockConnectUrl: "" })).toBeNull();
    expect(bedrockConnectLink({ bedrockAddress: "a.b", bedrockPort: 1, bedrockConnectUrl: "minecraft://connect/?serverUrl=a.b&serverPort=1" })).toBe("minecraft://connect/?serverUrl=a.b&serverPort=1");
  });
  it("only accepts safe links", () => {
    expect(validateConnectUrl(" minecraft://?addExternalServer=X|a.b:19132 ")).toBe("minecraft://?addExternalServer=X|a.b:19132");
    expect(validateConnectUrl("https://example.com/join")).toBe("https://example.com/join");
    expect(validateConnectUrl("")).toBe("");
    expect(validateConnectUrl("minecraft://?addExternalServer=AB Blitz|a.b:19132")).toBe("minecraft://?addExternalServer=AB%20Blitz|a.b:19132");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x", "minecraft://a\tb", "https://x\"onclick=1"]) expect(() => validateConnectUrl(bad)).toThrow();
  });
  it("is saved with the server info, and kept when the other fields are saved alone", async () => {
    const base = { javaAddress: "play.example.com", bedrockAddress: "play.example.com", bedrockPort: 19132, showStatus: true };
    await setServerInfo(t.prisma, { ...base, bedrockConnectUrl: "minecraft://?addExternalServer=Mine|play.example.com:19132", motd: "&6Hello" });
    let i = await getServerInfo(t.prisma);
    expect(i.bedrockConnectUrl).toContain("addExternalServer=Mine"); expect(i.motd).toBe("&6Hello");
    await setServerInfo(t.prisma, base);
    i = await getServerInfo(t.prisma);
    expect(i.bedrockConnectUrl).toContain("addExternalServer=Mine"); expect(i.motd).toBe("&6Hello");
    await expect(setServerInfo(t.prisma, { ...base, bedrockConnectUrl: "javascript:alert(1)" })).rejects.toThrow();
  });
});
