import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { checkProfileImage, cleanBio, dropMovingIfNotStaff, isStaff, loadProfile, parseRankList, saveProfileImage, saveProfileText, setStaffRanks, clearProfileImage } from "../src/services/profiles.ts";
import { autoSkin, isPremiumUuid, setSkin, textureUrl, type Getter } from "../src/services/skins.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });

const png = (w: number, h: number) => new Uint8Array(PNG.sync.write(new PNG({ width: w, height: h })));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function apng(w: number, h: number): Uint8Array {
  const base = png(w, h), end = 8 + 8 + 13 + 4;
  return Uint8Array.from([...base.subarray(0, end), ...be32(8), ...Buffer.from("acTL"), 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, ...base.subarray(end)]);
}
const gif = (frames: number, w = 200, h = 200) => {
  const out: number[] = [...Buffer.from("GIF89a"), w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0];
  for (let i = 0; i < frames; i++) out.push(0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0x80, 0, 0, 0, 255, 255, 255, 2, 3, 0x4c, 1, 0, 0);
  out.push(0x3b); return Uint8Array.from(out);
};

async function mkUser(name: string, role: "PLAYER" | "ADMIN" = "PLAYER", uuid?: string) {
  const user = await t.prisma.user.create({ data: { displayName: name, minecraftUsername: name, minecraftUsernameLower: name.toLowerCase(), accountType: "PREMIUM", passwordHash: "x", role, status: "ACTIVE" } });
  const acct = await t.prisma.minecraftAccount.create({ data: { mcUuid: uuid ?? crypto.randomUUID(), username: name, userId: user.id, accountType: "PREMIUM" } });
  return { user, acct };
}

describe("profile pictures", () => {
  it("lets everyone upload still pictures and refuses moving ones for non-staff", () => {
    expect(checkProfileImage("avatar", png(128, 128), false).info.animated).toBe(false);
    expect(() => checkProfileImage("avatar", gif(3), false)).toThrow(/staff only/);
    expect(() => checkProfileImage("banner", apng(600, 200), false)).toThrow(/staff only/);
    expect(checkProfileImage("avatar", gif(1), false).info.animated).toBe(false);   // a one-frame GIF does not move
  });
  it("lets staff upload moving pictures", () => {
    expect(checkProfileImage("avatar", gif(3), true).info.animated).toBe(true);
    expect(checkProfileImage("banner", apng(600, 200), true).info.animated).toBe(true);
  });
  it("enforces size and shape", () => {
    expect(() => checkProfileImage("avatar", png(16, 16), true)).toThrow(/too small/);
    expect(() => checkProfileImage("avatar", png(2000, 2000), true)).toThrow(/too large/);
    expect(() => checkProfileImage("avatar", png(900, 100), true)).toThrow(/square/);
    expect(() => checkProfileImage("avatar", new Uint8Array(0), true)).toThrow();
    expect(() => checkProfileImage("avatar", Buffer.from("<svg onload=alert(1)></svg>"), true)).toThrow();
    expect(() => checkProfileImage("avatar", new Uint8Array(3_000_000), true)).toThrow(/too big/);
  });
  it("stores, replaces and removes a picture, with a short wait between uploads", async () => {
    const { user } = await mkUser("PicPlayer");
    const t0 = new Date("2026-11-30T10:00:00Z");
    await saveProfileText(t.prisma, user.id, { bio: "just text", isPublic: true });   // saving text must not start the upload wait
    await saveProfileImage(t.prisma, user, "avatar", png(100, 100), t0);
    await expect(saveProfileImage(t.prisma, user, "banner", png(600, 200), new Date(t0.getTime() + 2000))).rejects.toThrow(/wait/);
    await saveProfileImage(t.prisma, user, "banner", png(600, 200), new Date(t0.getTime() + 20_000));
    let p = await t.prisma.profile.findUniqueOrThrow({ where: { userId: user.id } });
    expect(p.avatarMime).toBe("image/png"); expect(p.bannerMime).toBe("image/png");
    await clearProfileImage(t.prisma, user.id, "avatar");
    p = await t.prisma.profile.findUniqueOrThrow({ where: { userId: user.id } });
    expect(p.avatar).toBeNull(); expect(p.banner).not.toBeNull();
  });
});

describe("staff", () => {
  it("is an admin, or a holder of a listed rank", async () => {
    expect(parseRankList(" Mod, helper;;ADMIN  bad!name ")).toEqual(["mod", "helper", "admin", "badname"]);
    const { user: admin } = await mkUser("TheAdmin", "ADMIN");
    const { user: mod, acct } = await mkUser("TheMod");
    const { user: plain } = await mkUser("ThePlain");
    expect(await isStaff(t.prisma, admin)).toBe(true);
    expect(await isStaff(t.prisma, mod)).toBe(false);
    const rank = await t.prisma.rank.create({ data: { name: "moderator", displayName: "Mod" } });
    await t.prisma.accountRank.create({ data: { mcAccountId: acct.id, rankId: rank.id } });
    expect(await isStaff(t.prisma, mod)).toBe(false);
    await setStaffRanks(t.prisma, "moderator, helper");
    expect(await isStaff(t.prisma, mod)).toBe(true);
    expect(await isStaff(t.prisma, plain)).toBe(false);
    await saveProfileImage(t.prisma, mod, "avatar", gif(3));
    await t.prisma.accountRank.deleteMany({ where: { mcAccountId: acct.id } });
    await dropMovingIfNotStaff(t.prisma, mod);
    expect((await t.prisma.profile.findUniqueOrThrow({ where: { userId: mod.id } })).avatar).toBeNull();
  });
});

describe("bio and public profile", () => {
  it("cleans and limits the bio", () => {
    expect(cleanBio("  hi\u0007 there\n\n\n\n\nbye ")).toBe("hi there\n\nbye");
    expect(() => cleanBio("x".repeat(301))).toThrow();
  });
  it("loads by name (any case), hides tokens for hidden players, ignores unlinked ones", async () => {
    const { user, acct } = await mkUser("ShowOff");
    await saveProfileText(t.prisma, user.id, { bio: "Hello!", isPublic: true });
    await t.prisma.tokenBalance.create({ data: { mcAccountId: acct.id, balance: 42 } });
    const p = await loadProfile(t.prisma, "showoff");
    expect(p).toMatchObject({ username: "ShowOff", bio: "Hello!", balance: 42, showTokens: true, hasAvatar: false });
    await t.prisma.minecraftAccount.update({ where: { id: acct.id }, data: { lbHidden: true } });
    expect((await loadProfile(t.prisma, "SHOWOFF"))?.balance).toBeNull();
    expect(await loadProfile(t.prisma, "Nobody")).toBeNull();
    expect(await loadProfile(t.prisma, "bad name!")).toBeNull();
    await saveProfileText(t.prisma, user.id, { bio: "", isPublic: false });
    expect((await loadProfile(t.prisma, "showoff"))?.isPublic).toBe(false);
  });
});

describe("default profile picture from the skin", () => {
  const skinPng = Buffer.from((() => { const p = new PNG({ width: 64, height: 64 }); p.data.fill(200); return PNG.sync.write(p); })());
  const tex = (hash: string) => Buffer.from(JSON.stringify({ textures: { SKIN: { url: `http://textures.minecraft.net/texture/${hash}` } } })).toString("base64");
  const H1 = "a".repeat(40), H2 = "b".repeat(40);
  const getter = (calls: string[], profile?: string): Getter => async (url) => {
    calls.push(url);
    if (url.startsWith("https://sessionserver.mojang.com/")) { if (!profile) throw new Error("204"); return Buffer.from(JSON.stringify({ properties: [{ name: "textures", value: profile }] })); }
    if (url.startsWith("https://textures.minecraft.net/texture/")) return skinPng;
    throw new Error("unexpected " + url);
  };

  it("understands textures values and premium UUIDs", () => {
    expect(textureUrl(tex(H1))).toBe(`https://textures.minecraft.net/texture/${H1}`);
    expect(textureUrl(Buffer.from(JSON.stringify({ textures: { SKIN: { url: "https://evil.example/x.png" } } })).toString("base64"))).toBeNull();
    expect(textureUrl("not base64 json")).toBeNull();
    expect(isPremiumUuid("069a79f4-44e9-4726-a5be-fca90e38aaf5")).toBe(true);
    expect(isPremiumUuid("0d3b7f2a-1c5e-3b9d-8a40-123456789abc")).toBe(false);
  });
  it("uses the UUID's Mojang skin first, then SkinRestorer", async () => {
    const { acct } = await mkUser("PremiumGuy", "PLAYER", "069a79f4-44e9-4726-a5be-fca90e38aaf5");
    const calls: string[] = [];
    expect(await autoSkin(t.prisma, acct, tex(H2), getter(calls, tex(H1)))).toBe("UUID");
    expect((await t.prisma.skin.findUniqueOrThrow({ where: { mcAccountId: acct.id } })).sourceValue).toContain(H1);
    expect(calls[0]).toContain("sessionserver.mojang.com/session/minecraft/profile/069a79f444e94726a5befca90e38aaf5");
    const again: string[] = [];
    expect(await autoSkin(t.prisma, acct, tex(H2), getter(again, tex(H1)))).toBe("KEPT");
    expect(again).toEqual([]);   // no network inside the 6 hour window
  });
  it("falls back to SkinRestorer when Mojang does not know the UUID (offline accounts never ask Mojang)", async () => {
    const off = await mkUser("OfflineGuy", "PLAYER", "0d3b7f2a-1c5e-3b9d-8a40-123456789abc");
    const calls: string[] = [];
    expect(await autoSkin(t.prisma, off.acct, tex(H2), getter(calls))).toBe("SKINREST");
    expect(calls.some((c) => c.includes("sessionserver"))).toBe(false);
    expect((await t.prisma.skin.findUniqueOrThrow({ where: { mcAccountId: off.acct.id } })).sourceType).toBe("SKINREST");
    const prem = await mkUser("PremiumNoMojang", "PLAYER", "169a79f4-44e9-4726-a5be-fca90e38aaf6");
    expect(await autoSkin(t.prisma, prem.acct, tex(H2), getter([]))).toBe("SKINREST");   // Mojang answers nothing -> SkinRestorer
    const nothing = await mkUser("NoSkinAnywhere", "PLAYER", "0d3b7f2a-1c5e-3b9d-8a40-123456789abd");
    expect(await autoSkin(t.prisma, nothing.acct, undefined, getter([]))).toBe("NONE");
  });
  it("updates when SkinRestorer's skin changes, and never overrides the skin a player chose", async () => {
    const { acct } = await mkUser("Changer", "PLAYER", "0d3b7f2a-1c5e-3b9d-8a40-123456789abe");
    expect(await autoSkin(t.prisma, acct, tex(H1), getter([]))).toBe("SKINREST");
    expect(await autoSkin(t.prisma, acct, tex(H1), getter([]))).toBe("KEPT");
    expect(await autoSkin(t.prisma, acct, tex(H2), getter([]))).toBe("SKINREST");
    expect((await t.prisma.skin.findUniqueOrThrow({ where: { mcAccountId: acct.id } })).sourceValue).toContain(H2);
    await setSkin(t.prisma, acct.id, { type: "URL", value: "https://example.com/mine.png" }, async () => skinPng);   // own choice right after an automatic one: no 30 s wait
    expect(await autoSkin(t.prisma, acct, tex(H1), getter([]))).toBe("KEPT");
    expect((await t.prisma.skin.findUniqueOrThrow({ where: { mcAccountId: acct.id } })).sourceType).toBe("URL");
  });
});
