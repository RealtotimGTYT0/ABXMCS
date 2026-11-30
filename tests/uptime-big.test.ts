import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { overview } from "../src/services/uptime.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });

it("copes with a month of real-looking data (gaps, odd numbers) and gives dates and numbers the page can print", async () => {
  const now = new Date();
  const rows: { at: Date; source: string; up: boolean; players: number | null; maxPlayers: number | null; tps: number | null }[] = [];
  for (let m = 0; m < 30 * 1440; m++) {
    if (m % 977 < 40) continue;                       // outages
    const at = new Date(now.getTime() - m * 60_000);
    rows.push({ at, source: "PLUGIN", up: true, players: m % 7, maxPlayers: 100, tps: m % 3 === 0 ? 19.999999999 : m % 5 === 0 ? 0 : 20 });
    if (m % 5 === 0) { rows.push({ at, source: "JAVA", up: m % 11 !== 0, players: null, maxPlayers: null, tps: null }); rows.push({ at, source: "BEDROCK", up: false, players: null, maxPlayers: null, tps: null }); }
  }
  for (let i = 0; i < rows.length; i += 5000) await t.prisma.uptimeCheck.createMany({ data: rows.slice(i, i + 5000) });
  const t0 = Date.now();
  for (const s of ["PLUGIN", "JAVA", "BEDROCK"] as const) {
    const v = await overview(t.prisma, s, now);
    JSON.stringify(v);
    for (const d of [v.lastAt, ...v.incidents.map((i) => i.start)]) if (d) expect(Number.isNaN(d.getTime())).toBe(false);
    for (const p of [v.day.pct, v.week.pct, v.month.pct]) if (p !== null) { expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(100); }
    expect(v.day.states.length).toBe(288);
    if (v.tps !== null) expect(typeof v.tps).toBe("number");
  }
  expect(Date.now() - t0).toBeLessThan(5000);
}, 120_000);
