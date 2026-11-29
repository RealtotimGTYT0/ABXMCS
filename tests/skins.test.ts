import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { createTestDb, makeAccount, type TestDb } from "./helpers/db.ts";
import { clearSkin, mojangSkin, normalizeSkinPng, safeGet, setSkin, skinVersions, type Getter } from "../src/services/skins.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });

function png(w: number, h: number, rgba: [number, number, number, number] = [200, 10, 10, 255]): Buffer {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { p.data[i * 4] = rgba[0]; p.data[i * 4 + 1] = rgba[1]; p.data[i * 4 + 2] = rgba[2]; p.data[i * 4 + 3] = rgba[3]; }
  return PNG.sync.write(p);
}

describe("skin pictures", () => {
  it("accepts 64x64 and pads the old 64x32 format", () => {
    expect(PNG.sync.read(normalizeSkinPng(png(64, 64))).height).toBe(64);
    const padded = PNG.sync.read(normalizeSkinPng(png(64, 32)));
    expect([padded.width, padded.height]).toEqual([64, 64]);
    expect(padded.data[(40 * 64) * 4 + 3]).toBe(0);   // the added lower half is transparent
    expect(padded.data[3]).toBe(255);
  });
  it("refuses wrong sizes, non-PNG files and damaged PNGs", () => {
    expect(() => normalizeSkinPng(png(128, 128))).toThrow(/64x64/);
    expect(() => normalizeSkinPng(Buffer.from("GIF89a....................................."))).toThrow(/PNG/);
    expect(() => normalizeSkinPng(Buffer.concat([png(64, 64).subarray(0, 60)]))).toThrow();
    const lie = png(64, 64); lie.writeUInt32BE(40000, 16);   // header says 40000 wide: refused before decoding
    expect(() => normalizeSkinPng(lie)).toThrow(/64x64/);
  });
});

describe("downloads", () => {
  it("only fetches public https links", async () => {
    for (const bad of ["http://example.com/a.png", "https://user:pw@example.com/a.png", "https://127.0.0.1/a.png", "https://10.0.0.5/a.png", "https://[::1]/a.png", "https://example.com:8443/a.png", "not a url", "https://localhost/a.png"])
      await expect(safeGet(bad, 1000), bad).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("choosing a skin", () => {
  const skinUrl = "https://textures.minecraft.net/texture/" + "a".repeat(40);
  const fakeMojang = (calls: string[]): Getter => async (url) => {
    calls.push(url);
    if (url.startsWith("https://api.mojang.com/users/profiles/minecraft/")) return Buffer.from(JSON.stringify({ id: "0123456789abcdef0123456789abcdef", name: "Notch" }));
    if (url.startsWith("https://sessionserver.mojang.com/session/minecraft/profile/")) return Buffer.from(JSON.stringify({ properties: [{ name: "textures", value: Buffer.from(JSON.stringify({ textures: { SKIN: { url: skinUrl } } })).toString("base64") }] }));
    if (url === skinUrl) return png(64, 64);
    throw new Error("unexpected " + url);
  };

  it("follows a Mojang username to the skin picture", async () => {
    const calls: string[] = [];
    expect(PNG.sync.read(await mojangSkin("Notch", fakeMojang(calls))).width).toBe(64);
    expect(calls.length).toBe(3);
    await expect(mojangSkin("bad name!", fakeMojang([]))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(mojangSkin("Nobody", async () => { throw new Error("404"); })).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("refuses a texture address that is not Mojang's", async () => {
    const evil: Getter = async (url) => url.includes("api.mojang") ? Buffer.from('{"id":"0123456789abcdef0123456789abcdef"}')
      : Buffer.from(JSON.stringify({ properties: [{ name: "textures", value: Buffer.from(JSON.stringify({ textures: { SKIN: { url: "https://evil.example/x.png" } } })).toString("base64") }] }));
    await expect(mojangSkin("Notch", evil)).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("saves, replaces after the cooldown, lists versions and clears", async () => {
    const a = await makeAccount(t.prisma);
    const t0 = new Date("2026-11-28T10:00:00Z");
    await setSkin(t.prisma, a.id, { type: "URL", value: "https://example.com/s.png" }, async () => png(64, 32), t0);
    expect((await skinVersions(t.prisma, [a.id])).get(a.id)).toBe(t0.getTime());
    await expect(setSkin(t.prisma, a.id, { type: "URL", value: "https://example.com/s.png" }, async () => png(64, 64), new Date(t0.getTime() + 5000))).rejects.toThrow(/half a minute/);
    await setSkin(t.prisma, a.id, { type: "MOJANG", value: "Notch" }, fakeMojang([]), new Date(t0.getTime() + 60_000));
    const row = await t.prisma.skin.findUnique({ where: { mcAccountId: a.id } });
    expect(row?.sourceType).toBe("MOJANG");
    await expect(setSkin(t.prisma, a.id, { type: "URL", value: "" }, async () => png(64, 64), new Date(t0.getTime() + 999_000))).rejects.toMatchObject({ code: "VALIDATION" });
    await clearSkin(t.prisma, a.id);
    expect((await skinVersions(t.prisma, [a.id])).size).toBe(0);
  });
  it("a bad picture changes nothing", async () => {
    const a = await makeAccount(t.prisma);
    await expect(setSkin(t.prisma, a.id, { type: "URL", value: "https://example.com/x.png" }, async () => Buffer.from("nope"))).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await t.prisma.skin.count({ where: { mcAccountId: a.id } })).toBe(0);
  });
});
