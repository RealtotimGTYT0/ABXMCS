import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { BUCKET_MS, incidents, overview, probeKeyOk, probeToken, recordCheck, runProbe, summarize } from "../src/services/uptime.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); process.env.TOKENSTORE_SERVER_SECRET = "unit-test-secret-0123456789"; });
afterAll(async () => { await t.close(); });

describe("uptime numbers", () => {
  it("counts a heartbeat bucket with no report as down, but only after the first report", () => {
    const m = new Map<number, boolean>([[10, true], [11, true], [14, true]]);
    const s = summarize(m, 15, 8, 10, true);   // buckets 8..15
    expect(s.states).toEqual(["none", "none", "up", "up", "down", "down", "up", "none"]);   // 15 is the unfinished one
    expect(s.pct).toBe(60);
  });
  it("leaves probe buckets without a check as unknown and counts a failed check as down", () => {
    const s = summarize(new Map([[1, true], [2, false]]), 4, 4, 1, false);
    expect(s.states).toEqual(["up", "down", "none", "none"]);
    expect(s.pct).toBe(50);
    expect(summarize(new Map(), 4, 4, null, true).pct).toBeNull();
  });
  it("lists offline periods newest first", () => {
    const st = ["up", "down", "down", "up", "down", "none"] as const;
    const inc = incidents([...st], 100);   // buckets 95..100
    expect(inc.map((i) => i.minutes)).toEqual([5, 10]);
    expect(inc[1]!.start.getTime()).toBe(96 * BUCKET_MS);
  });
});

describe("recording and reading", () => {
  it("shows a plugin as online while the heartbeat is fresh and offline after it stops", async () => {
    const now = new Date("2026-11-29T12:00:00Z");
    for (let i = 0; i < 30; i++) await recordCheck(t.prisma, { source: "PLUGIN", up: true, players: 4, maxPlayers: 50, tps: 19.9, at: new Date(now.getTime() - (30 - i) * 60_000) });
    let v = await overview(t.prisma, "PLUGIN", now);
    expect(v.current).toBe("up"); expect(v.players).toBe(4); expect(v.tps).toBeCloseTo(19.9);
    expect(v.day.pct).toBe(100);
    v = await overview(t.prisma, "PLUGIN", new Date(now.getTime() + 20 * 60_000));
    expect(v.current).toBe("down");
    expect(v.day.pct!).toBeLessThan(100);
    expect(v.incidents.length).toBe(1);
  });
  it("a backup server's heartbeat never makes the main server look online", async () => {
    const now = new Date("2026-11-29T12:00:00Z");
    await t.prisma.uptimeCheck.deleteMany();
    await recordCheck(t.prisma, { source: "BACKUP", up: true, players: 2, maxPlayers: 20, at: new Date(now.getTime() - 30_000) });
    expect((await overview(t.prisma, "PLUGIN", now)).current).toBe("none");
    expect((await overview(t.prisma, "BACKUP", now)).current).toBe("up");
  });
  it("has no data for a source that never reported", async () => {
    const v = await overview(t.prisma, "BEDROCK");
    expect(v.current).toBe("none"); expect(v.day.pct).toBeNull();
  });
});

describe("check address", () => {
  it("only the secret key works", () => {
    const k = probeToken()!;
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(probeKeyOk(k)).toBe(true);
    expect(probeKeyOk(k.slice(0, 31) + (k.endsWith("0") ? "1" : "0"))).toBe(false);
    expect(probeKeyOk(null)).toBe(false); expect(probeKeyOk("")).toBe(false);
    const keep = process.env.TOKENSTORE_SERVER_SECRET; delete process.env.TOKENSTORE_SERVER_SECRET;
    expect(probeToken()).toBeNull(); expect(probeKeyOk(k)).toBe(false);
    process.env.TOKENSTORE_SERVER_SECRET = keep;
  });
  it("records a probe and refuses to run again within 20 seconds", async () => {
    const now = new Date("2026-11-29T13:00:00Z");
    const info = { javaAddress: "10.0.0.1", bedrockAddress: "", bedrockPort: 19132, showStatus: true, bedrockConnectUrl: "", motd: "" };   // private address: answers "offline" without any network
    const a = await runProbe(t.prisma, info, now);
    expect(a).toMatchObject({ java: false, bedrock: null, throttled: false });
    const b = await runProbe(t.prisma, info, new Date(now.getTime() + 5000));
    expect(b).toMatchObject({ java: false, throttled: true });
    expect(await t.prisma.uptimeCheck.count({ where: { source: "JAVA" } })).toBe(1);
    expect((await overview(t.prisma, "JAVA", new Date(now.getTime() + 6000))).current).toBe("down");
  });
});
