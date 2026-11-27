import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db.ts";
import { TEMPLATES, applyTemplate, getTemplate, templateById } from "../src/services/templates.ts";
import { ALL_THEMES, getAppearance } from "../src/services/appearance.ts";

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.close(); });
const actor = { actorLabel: "web:Boss" };

describe("site templates", () => {
  it("there are the plain one plus Arrow Blitz x MC and Sky Dash Gens, and their themes exist", () => {
    expect(TEMPLATES.map((x) => x.id)).toEqual(["default", "arrow-blitz", "sky-dash"]);
    for (const x of TEMPLATES) { expect(ALL_THEMES).toContain(x.theme); expect(x.steps).toHaveLength(3); expect(x.words).toHaveLength(3); }
    expect(templateById("nonsense").id).toBe("default");
  });
  it("applying a template changes the wording; branding only when asked", async () => {
    expect((await getTemplate(t.prisma)).id).toBe("default");
    const before = await getAppearance(t.prisma);
    await applyTemplate(t.prisma, "sky-dash", false, actor);
    expect((await getTemplate(t.prisma)).id).toBe("sky-dash");
    expect(await getAppearance(t.prisma)).toMatchObject({ siteName: before.siteName, defaultTheme: before.defaultTheme });
    await applyTemplate(t.prisma, "arrow-blitz", true, actor);
    expect(await getAppearance(t.prisma)).toMatchObject({ siteName: "Arrow Blitz × MC", defaultTheme: "sunset" });
    await expect(applyTemplate(t.prisma, "nope", false, actor)).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
