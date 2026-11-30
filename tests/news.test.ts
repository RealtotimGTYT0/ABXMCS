import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { activeAnnouncements, deleteAnnouncement, deletePost, listPosts, parseWhen, saveAnnouncement, savePost, setAnnouncementActive } from "../src/services/news.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const actor = { actorUserId: null, actorLabel: "web:Boss" };
const post = (o: Partial<Parameters<typeof savePost>[2]> = {}) => ({ kind: "NEWS", title: "Hello", body: "First line\nSecond line", pinned: false, published: true, ...o });

describe("posts", () => {
  it("creates, lists pinned first then newest, hides drafts from visitors", async () => {
    const t0 = new Date("2026-11-01T10:00:00Z");
    await savePost(t.prisma, null, post({ title: "Old", kind: "CHANGELOG" }), actor, t0);
    await savePost(t.prisma, null, post({ title: "New" }), actor, new Date(t0.getTime() + 86_400_000));
    await savePost(t.prisma, null, post({ title: "Pinned", pinned: true }), actor, new Date(t0.getTime() - 86_400_000));
    await savePost(t.prisma, null, post({ title: "Secret draft", published: false }), actor, t0);
    expect((await listPosts(t.prisma)).map((p) => p.title)).toEqual(["Pinned", "New", "Old"]);
    expect((await listPosts(t.prisma, { kind: "changelog" })).map((p) => p.title)).toEqual(["Old"]);
    expect((await listPosts(t.prisma, { drafts: true })).map((p) => p.title)).toContain("Secret draft");
    expect((await listPosts(t.prisma, { kind: "bogus; drop table" })).length).toBe(3);
  });
  it("edits, audits and deletes", async () => {
    const p = await savePost(t.prisma, null, post({ title: "Editable" }), actor);
    const e = await savePost(t.prisma, p.id, post({ title: "Edited", published: false }), actor);
    expect(e.title).toBe("Edited"); expect(e.published).toBe(false); expect(e.authorLabel).toBe("web:Boss");
    await deletePost(t.prisma, p.id, actor);
    expect(await t.prisma.post.findUnique({ where: { id: p.id } })).toBeNull();
    expect(await t.prisma.adminAuditLog.count({ where: { action: { in: ["post.create", "post.edit", "post.delete"] } } })).toBeGreaterThanOrEqual(3);
    await expect(deletePost(t.prisma, p.id, actor)).rejects.toThrow(/does not exist/);
    await expect(savePost(t.prisma, "not-an-id", post(), actor)).rejects.toThrow();
  });
  it("refuses bad input", async () => {
    await expect(savePost(t.prisma, null, post({ kind: "GOSSIP" }), actor)).rejects.toThrow();
    await expect(savePost(t.prisma, null, post({ title: "   " }), actor)).rejects.toThrow();
    await expect(savePost(t.prisma, null, post({ title: "x".repeat(121) }), actor)).rejects.toThrow();
    await expect(savePost(t.prisma, null, post({ body: "" }), actor)).rejects.toThrow();
    await expect(savePost(t.prisma, null, post({ body: "x".repeat(8001) }), actor)).rejects.toThrow();
  });
});

describe("announcements", () => {
  it("parses the date picker value as UTC and refuses junk", () => {
    expect(parseWhen("2026-12-01T18:30", "Start")?.toISOString()).toBe("2026-12-01T18:30:00.000Z");
    expect(parseWhen("", "Start")).toBeNull();
    expect(() => parseWhen("tomorrow", "Start")).toThrow();
    expect(() => parseWhen("2026-13-45T99:99", "Start")).toThrow();
  });
  it("shows only switched-on ones inside their window, at most 3", async () => {
    await t.prisma.announcement.deleteMany({});
    const now = new Date("2026-12-01T12:00:00Z");
    const mk = (text: string, extra: Record<string, unknown> = {}) => t.prisma.announcement.create({ data: { text, style: "INFO", active: true, ...extra } });
    await mk("always");
    await mk("off", { active: false });
    await mk("future", { startsAt: new Date("2026-12-02T00:00:00Z") });
    await mk("ended", { endsAt: new Date("2026-11-30T00:00:00Z") });
    await mk("now", { startsAt: new Date("2026-12-01T00:00:00Z"), endsAt: new Date("2026-12-02T00:00:00Z") });
    expect((await activeAnnouncements(t.prisma, now)).map((a) => a.text).sort()).toEqual(["always", "now"]);
    for (let i = 0; i < 5; i++) await mk("extra" + i);
    expect((await activeAnnouncements(t.prisma, now)).length).toBe(3);
  });
  it("creates, switches and deletes with audit, and checks input", async () => {
    const a = await saveAnnouncement(t.prisma, { text: "  Double   tokens!  ", style: "good", active: true, startsAt: "2026-12-01T10:00", endsAt: "2026-12-02T10:00" }, actor);
    expect(a.text).toBe("Double tokens!"); expect(a.style).toBe("GOOD");
    await setAnnouncementActive(t.prisma, a.id, false, actor);
    expect((await t.prisma.announcement.findUniqueOrThrow({ where: { id: a.id } })).active).toBe(false);
    await deleteAnnouncement(t.prisma, a.id, actor);
    await expect(deleteAnnouncement(t.prisma, a.id, actor)).rejects.toThrow();
    await expect(saveAnnouncement(t.prisma, { text: "", style: "INFO", active: true }, actor)).rejects.toThrow();
    await expect(saveAnnouncement(t.prisma, { text: "x", style: "RED", active: true }, actor)).rejects.toThrow();
    await expect(saveAnnouncement(t.prisma, { text: "x", style: "INFO", active: true, startsAt: "2026-12-02T10:00", endsAt: "2026-12-01T10:00" }, actor)).rejects.toThrow(/after the start/);
  });
});
