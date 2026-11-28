import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, key, makeAccount, makeCategory, type TestDb } from "./helpers/db.ts";
import { allBalances, eventSnapshot, adminChangeEventTokens, createVouchers, deleteEvent, eventBalancesOf, parseEventDate, redeemVoucher, saveEvent, setEventEnabled } from "../src/services/events.ts";
import { saveProduct } from "../src/services/catalog-admin.ts";
import { cancelPurchase, createPurchase } from "../src/services/purchases.ts";
import { catalog } from "../src/services/queries.ts";
import { getBalance } from "../src/services/tokens.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const actor = { actorLabel: "in-game:Boss" };
const DAY = 86_400_000;
const live = (slug: string) => saveEvent(t.prisma, { slug, name: slug, tokenName: `${slug} Tokens`, startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY) }, actor, { create: true });
const eventBal = async (accountId: string, slug: string) => (await eventBalancesOf(t.prisma, accountId)).find((e) => e.slug === slug)?.balance;

describe("events and vouchers", () => {
  it("dates: a plain date starts at 00:00 UTC and an end date lasts the whole day; nonsense is refused", () => {
    expect(parseEventDate("2026-10-25", false).toISOString()).toBe("2026-10-25T00:00:00.000Z");
    expect(parseEventDate("2026-10-25", true).toISOString()).toBe("2026-10-26T00:00:00.000Z");
    expect(parseEventDate("2026-10-25T18:30", false).toISOString()).toBe("2026-10-25T18:30:00.000Z");
    expect(() => parseEventDate("tomorrow", false)).toThrow();
    expect(() => parseEventDate("2026-13-40", false)).toThrow();
  });

  it("creates an event, makes codes, and a code can be used exactly once", async () => {
    await live("halloween");
    await expect(live("halloween")).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(saveEvent(t.prisma, { slug: "bad", startsAt: new Date(), endsAt: new Date(Date.now() - 1000) }, actor, { create: true })).rejects.toMatchObject({ code: "VALIDATION" });
    const [code] = await createVouchers(t.prisma, { slug: "halloween", count: 1, tokens: 5 }, actor);
    expect(code).toMatch(/^HALLOWEENV-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const a = await makeAccount(t.prisma, { username: "Trick" });
    const b = await makeAccount(t.prisma, { username: "Treat" });
    const r = await redeemVoucher(t.prisma, { mcAccountId: a.id, code: ` ${code!.toLowerCase()} ` });   // case and spaces don't matter
    expect(r).toMatchObject({ tokens: 5, balance: 5, tokenName: "halloween Tokens" });
    await expect(redeemVoucher(t.prisma, { mcAccountId: a.id, code: code! })).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(redeemVoucher(t.prisma, { mcAccountId: b.id, code: code! })).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect(await eventBal(a.id, "halloween")).toBe(5);
    expect(await eventBal(b.id, "halloween")).toBe(0);
    expect(await getBalance(t.prisma, a.id)).toBe(0);   // normal tokens untouched
    await expect(redeemVoucher(t.prisma, { mcAccountId: a.id, code: "HALLOWEENV-AAAA-BBBB" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(redeemVoucher(t.prisma, { mcAccountId: a.id, code: "hello" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("two people racing for the same code: only one wins", async () => {
    const [code] = await createVouchers(t.prisma, { slug: "halloween", count: 1, tokens: 3 }, actor);
    const a = await makeAccount(t.prisma), b = await makeAccount(t.prisma);
    const res = await Promise.allSettled([redeemVoucher(t.prisma, { mcAccountId: a.id, code: code! }), redeemVoucher(t.prisma, { mcAccountId: b.id, code: code! })]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await eventBal(a.id, "halloween") ?? 0) + (await eventBal(b.id, "halloween") ?? 0)).toBe(3);
  });

  it("a voucher for an ended or switched-off event is refused", async () => {
    await saveEvent(t.prisma, { slug: "easter", startsAt: new Date(Date.now() - 3 * DAY), endsAt: new Date(Date.now() + DAY) }, actor, { create: true });
    const [code] = await createVouchers(t.prisma, { slug: "easter", count: 1, tokens: 2 }, actor);
    const a = await makeAccount(t.prisma);
    await setEventEnabled(t.prisma, "easter", false, actor);
    await expect(redeemVoucher(t.prisma, { mcAccountId: a.id, code: code! })).rejects.toMatchObject({ code: "INVALID_STATE" });
    await setEventEnabled(t.prisma, "easter", true, actor);
    await expect(redeemVoucher(t.prisma, { mcAccountId: a.id, code: code!, now: new Date(Date.now() + 2 * DAY) })).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect((await redeemVoucher(t.prisma, { mcAccountId: a.id, code: code! })).tokens).toBe(2);
  });

  it("limits on making codes", async () => {
    await expect(createVouchers(t.prisma, { slug: "halloween", count: 0, tokens: 1 }, actor)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createVouchers(t.prisma, { slug: "halloween", count: 1000, tokens: 1 }, actor)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createVouchers(t.prisma, { slug: "halloween", count: 1, tokens: 0 }, actor)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(createVouchers(t.prisma, { slug: "nope", count: 1, tokens: 1 }, actor)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const many = await createVouchers(t.prisma, { slug: "halloween", count: 50, tokens: 1 }, actor);
    expect(new Set(many).size).toBe(50);
  });
});

describe("event items", () => {
  it("are paid with event tokens, only while the event runs, and a cancel gives event tokens back", async () => {
    await live("xmas");
    const cat = await makeCategory(t.prisma);
    const base = { categoryId: cat.id, name: "Santa Hat", price: "4", type: "COSMETIC", commands: "give {player} leather_helmet", eventSlug: "xmas" };
    await expect(saveProduct(t.prisma, { ...base, eventSlug: "nope" }, actor)).rejects.toMatchObject({ code: "VALIDATION" });
    const id = await saveProduct(t.prisma, base, actor);
    expect((await catalog(t.prisma)).flatMap((c) => c.products).find((p) => p.id === id)).toMatchObject({ currency: "xmas Tokens", event: { slug: "xmas" } });

    const a = await makeAccount(t.prisma, { balance: 1000 });   // lots of NORMAL tokens: they must not pay for it
    await expect(createPurchase(t.prisma, { mcAccountId: a.id, productId: id, source: "GAME", idempotencyKey: key("ev") })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    expect(await getBalance(t.prisma, a.id)).toBe(1000);
    await adminChangeEventTokens(t.prisma, { mcAccountId: a.id, slug: "xmas", amount: 10, key: key("give") }, actor);

    const k = key("ev");
    const r = await createPurchase(t.prisma, { mcAccountId: a.id, productId: id, source: "GAME", idempotencyKey: k });
    expect(r.purchase.eventId).not.toBeNull();
    expect(await eventBal(a.id, "xmas")).toBe(6);
    expect(await getBalance(t.prisma, a.id)).toBe(1000);
    const again = await createPurchase(t.prisma, { mcAccountId: a.id, productId: id, source: "GAME", idempotencyKey: k });
    expect(again.replayed).toBe(true);
    expect(await eventBal(a.id, "xmas")).toBe(6);   // charged once

    expect(await cancelPurchase(t.prisma, { purchaseId: r.purchase.id, actorLabel: "test" })).toMatchObject({ cancelled: true, refunded: 4 });
    expect(await eventBal(a.id, "xmas")).toBe(10);
    expect(await getBalance(t.prisma, a.id)).toBe(1000);
    expect((await cancelPurchase(t.prisma, { purchaseId: r.purchase.id, actorLabel: "test" })).cancelled).toBe(false);
    expect(await eventBal(a.id, "xmas")).toBe(10);   // refunded once

    await setEventEnabled(t.prisma, "xmas", false, actor);
    expect((await catalog(t.prisma)).flatMap((c) => c.products).find((p) => p.id === id)).toBeUndefined();
    await expect(createPurchase(t.prisma, { mcAccountId: a.id, productId: id, source: "GAME", idempotencyKey: key("ev") })).rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE" });
    await setEventEnabled(t.prisma, "xmas", true, actor);
    const ended = await t.prisma.shopEvent.update({ where: { slug: "xmas" }, data: { endsAt: new Date(Date.now() - 1000) } });
    expect(ended.endsAt.getTime()).toBeLessThan(Date.now());
    expect((await catalog(t.prisma)).flatMap((c) => c.products).find((p) => p.id === id)).toBeUndefined();
    await expect(createPurchase(t.prisma, { mcAccountId: a.id, productId: id, source: "GAME", idempotencyKey: key("ev") })).rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE" });
    expect(await eventBal(a.id, "xmas")).toBeUndefined();   // ended events are no longer listed for players
  });

  it("an event that players used can't be deleted, an unused one can", async () => {
    await expect(deleteEvent(t.prisma, "xmas", actor)).rejects.toMatchObject({ code: "INVALID_STATE" });
    await live("temp");
    await deleteEvent(t.prisma, "temp", actor);
    expect(await t.prisma.shopEvent.findUnique({ where: { slug: "temp" } })).toBeNull();
  });
});

describe("the Luffy cosmetic that comes with every install", () => {
  it("is in the shop, in Cosmetics, and its commands are sane", async () => {
    const p = (await catalog(t.prisma)).flatMap((c) => c.products.map((x) => ({ ...x, cat: c.name }))).find((x) => x.name.includes("Gomu Gomu"));
    expect(p).toMatchObject({ cat: "Cosmetics", type: "COSMETIC", price: 15, event: null, currency: "tokens" });
    const row = await t.prisma.product.findUniqueOrThrow({ where: { slug: "luffy-gomu-gomu" } });
    expect(row.commands.length).toBeGreaterThan(3);
    expect(row.commands.every((c) => !c.startsWith("/") && c.length <= 256)).toBe(true);
    expect(row.commands.join("\n")).toContain("{player}");
  });
});

describe("event snapshot for the plugin's placeholders", () => {
  it("one call gives events, balances per player and each running event's top (hidden players left out)", async () => {
    const snapEvent = await live("snapshot");
    await saveEvent(t.prisma, { slug: "snap-soon", tokenName: "Soon Tokens", startsAt: new Date(Date.now() + DAY), endsAt: new Date(Date.now() + 2 * DAY) }, actor, { create: true });
    await saveEvent(t.prisma, { slug: "snap-over", tokenName: "Old Tokens", startsAt: new Date(Date.now() - 3 * DAY), endsAt: new Date(Date.now() - DAY) }, actor, { create: true });
    const [a, b, hidden] = [await makeAccount(t.prisma, { username: "SnapA" }), await makeAccount(t.prisma, { username: "SnapB" }), await makeAccount(t.prisma, { username: "SnapH" })];
    await t.prisma.minecraftAccount.update({ where: { id: hidden.id }, data: { lbHidden: true } });
    for (const [acc, amount] of [[a, 30], [b, 50], [hidden, 99]] as const) await adminChangeEventTokens(t.prisma, { mcAccountId: acc.id, slug: "snapshot", amount, key: key() }, actor);
    const snap = await eventSnapshot(t.prisma, [a.mcUuid.toUpperCase(), b.mcUuid], 5);
    const bySlug = Object.fromEntries(snap.events.map((e) => [e.slug, e]));
    expect(bySlug["snapshot"]).toMatchObject({ active: true, tokenName: "snapshot Tokens" });
    expect(bySlug["snap-soon"]).toMatchObject({ active: false, top: [] });   // upcoming: listed, not active
    expect(bySlug["snap-over"]).toBeUndefined();                              // ended events are gone
    expect(snap.balances[a.mcUuid]).toEqual({ snapshot: 30 });
    expect(snap.balances[b.mcUuid]).toEqual({ snapshot: 50 });
    expect(bySlug["snapshot"]!.top.map((r) => [r.username, r.balance])).toEqual([["SnapB", 50], ["SnapA", 30]]);   // the hidden player is not listed
    expect(snap.balances[hidden.mcUuid]).toBeUndefined();                     // only players that were asked about
    expect((await eventSnapshot(t.prisma, [], 0)).events.find((e) => e.slug === "snapshot")!.top).toEqual([]);
    void snapEvent;
  });
});

describe("all balances (for leaderboard plugins that ask about offline players)", () => {
  it("lists everybody's tokens and event tokens by uuid", async () => {
    const a = await makeAccount(t.prisma, { balance: 30 });
    const b = await makeAccount(t.prisma, { balance: 0 });
    const ev = await live("everyone");
    await t.prisma.eventBalance.create({ data: { mcAccountId: b.id, eventId: ev.id, balance: 9 } });
    const rows = (await allBalances(t.prisma, 5000)).rows;
    const ra = rows.find((r) => r.u === a.mcUuid)!, rb = rows.find((r) => r.u === b.mcUuid)!;
    expect(ra.b).toBe(30);
    expect(rb.e).toEqual({ everyone: 9 });
    expect((await allBalances(t.prisma, 1)).rows.length).toBeLessThanOrEqual(2);
  });
});
