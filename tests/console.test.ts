import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { addLines, claimCommands, cleanLine, commandsAllowed, COMMAND_TTL_MS, feed, markWatching, nextPollSeconds, queueCommand, recordResults, setCommandsAllowed, validateCommand } from "../src/services/console.ts";
import { decodeVoucherParam, encodeVoucherParam, voucherLink } from "../src/lib/voucher-link.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const actor = { actorUserId: null, actorLabel: "web:Boss" };

describe("voucher links", () => {
  it("round-trips a code through Base64URL", () => {
    const code = "HALLOWEENV-ABCD-1234";
    const p = encodeVoucherParam(code);
    expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeVoucherParam(p)).toBe(code);
    expect(voucherLink("https://x.test/", code)).toBe(`https://x.test/events?ac=${p}`);
  });
  it("refuses junk instead of showing it", () => {
    for (const bad of [undefined, "", "!!!", "a".repeat(200), Buffer.from("<script>alert(1)</script>").toString("base64url"), Buffer.from("ab").toString("base64url")]) expect(decodeVoucherParam(bad)).toBeNull();
  });
});

describe("console text and commands", () => {
  it("strips colour codes and control characters from log lines", () => {
    expect(cleanLine("\u001b[31;1mRed\u001b[0m §aGreen\u0007 text  ")).toBe("Red Green text");
  });
  it("validates commands", () => {
    expect(validateCommand("  /say hi ")).toBe("say hi");
    expect(() => validateCommand("   ")).toThrow();
    expect(() => validateCommand("say a\nstop")).toThrow();
    expect(() => validateCommand("x".repeat(501))).toThrow();
  });
});

describe("console log and queue", () => {
  it("stores lines and serves them in order, only the new ones after a given id", async () => {
    await addLines(t.prisma, [{ level: "INFO", text: "one" }, { level: "warn", text: "two" }, { level: "WEIRD", text: "three" }, { level: "INFO", text: "   " }]);
    const a = await feed(t.prisma, 0n);
    expect(a.lines.map((l) => l.text)).toEqual(["one", "two", "three"]);
    expect(a.lines.map((l) => l.level)).toEqual(["INFO", "WARN", "INFO"]);
    await addLines(t.prisma, [{ level: "INFO", text: "four" }]);
    const b = await feed(t.prisma, BigInt(a.lastId));
    expect(b.lines.map((l) => l.text)).toEqual(["four"]);
  });
  it("hands each command to exactly one caller, then records the result", async () => {
    const c = await queueCommand(t.prisma, "/say hello", actor);
    const [one, two] = await Promise.all([claimCommands(t.prisma), claimCommands(t.prisma)]);
    expect(one.length + two.length).toBe(1);
    const got = [...one, ...two][0]!;
    expect(got).toEqual({ id: c.id, command: "say hello" });
    expect((await claimCommands(t.prisma)).length).toBe(0);
    await recordResults(t.prisma, [{ id: c.id, ok: false, error: "Unknown command" }]);
    const row = await t.prisma.consoleCommand.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.status).toBe("FAILED"); expect(row.error).toBe("Unknown command");
  });
  it("never runs a command that waited too long", async () => {
    const old = new Date(Date.now() - COMMAND_TTL_MS - 5000);
    const c = await queueCommand(t.prisma, "stop", actor, old);
    expect(await claimCommands(t.prisma)).toEqual([]);
    expect((await t.prisma.consoleCommand.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("EXPIRED");
  });
  it("audits every command and can be switched off", async () => {
    const before = await t.prisma.adminAuditLog.count({ where: { action: "console.command" } });
    await queueCommand(t.prisma, "list", actor);
    expect(await t.prisma.adminAuditLog.count({ where: { action: "console.command" } })).toBe(before + 1);
    await setCommandsAllowed(t.prisma, false, actor);
    expect(await commandsAllowed(t.prisma)).toBe(false);
    await expect(queueCommand(t.prisma, "list", actor)).rejects.toThrow(/switched off/);
    await setCommandsAllowed(t.prisma, true, actor);
    expect(await commandsAllowed(t.prisma)).toBe(true);
  });
  it("polls fast only while an admin is watching", async () => {
    await t.prisma.consoleCommand.deleteMany({});
    const now = new Date();
    expect(await nextPollSeconds(t.prisma, now)).toBe(20);
    await markWatching(t.prisma, now);
    expect(await nextPollSeconds(t.prisma, new Date(now.getTime() + 5000))).toBe(2);
    expect(await nextPollSeconds(t.prisma, new Date(now.getTime() + 60_000))).toBe(20);
  });
});
