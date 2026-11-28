import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flashUrl, verifyFlash } from "../src/lib/flash.ts";

const old = process.env.TOKENSTORE_SERVER_SECRET;
beforeAll(() => { process.env.TOKENSTORE_SERVER_SECRET = "unit-test-secret-0123456789"; });
afterAll(() => { process.env.TOKENSTORE_SERVER_SECRET = old; });

const parse = (u: string) => { const sp = new URL("http://x" + u).searchParams; return { ok: sp.get("ok"), e: sp.get("e"), ts: sp.get("ts"), sig: sp.get("sig") }; };

describe("signed address-bar messages", () => {
  it("round-trips", () => {
    const p = parse(flashUrl("/shop", "ok", "Saved!"));
    expect(verifyFlash("ok", p.ok, p.ts, p.sig)).toBe("Saved!");
  });
  it("rejects changed text, swapped colour, bad signature and missing parts", () => {
    const p = parse(flashUrl("/shop", "ok", "Saved!"));
    expect(verifyFlash("ok", "Hacked", p.ts, p.sig)).toBeNull();
    expect(verifyFlash("e", p.ok, p.ts, p.sig)).toBeNull();
    expect(verifyFlash("ok", p.ok, p.ts, "0".repeat(64))).toBeNull();
    expect(verifyFlash("ok", p.ok, p.ts, null)).toBeNull();
    expect(verifyFlash("ok", p.ok, null, p.sig)).toBeNull();
    expect(verifyFlash("ok", null, p.ts, p.sig)).toBeNull();
  });
  it("expires after 10 minutes and refuses far-future timestamps", () => {
    const now = Date.now();
    const p = parse(flashUrl("/", "e", "Old", now - 11 * 60 * 1000));
    expect(verifyFlash("e", p.e, p.ts, p.sig, now)).toBeNull();
    const f = parse(flashUrl("/", "e", "Future", now + 5 * 60 * 1000));
    expect(verifyFlash("e", f.e, f.ts, f.sig, now)).toBeNull();
    const ok = parse(flashUrl("/", "e", "Fresh", now - 60 * 1000));
    expect(verifyFlash("e", ok.e, ok.ts, ok.sig, now)).toBe("Fresh");
  });
  it("cleans control characters and long text before signing", () => {
    const p = parse(flashUrl("/", "ok", "a\u0000b\n\nc" + "x".repeat(700)));
    const m = verifyFlash("ok", p.ok, p.ts, p.sig)!;
    expect(m.length).toBeLessThanOrEqual(500);
    expect(m).not.toMatch(/[\u0000-\u001f]/);
  });
  it("without a secret no signature is made, so nothing can verify", () => {
    const keep = process.env.TOKENSTORE_SERVER_SECRET; delete process.env.TOKENSTORE_SERVER_SECRET;
    const u = flashUrl("/", "ok", "Hi"); const p = parse(u);
    expect(p.sig).toBeNull(); expect(verifyFlash("ok", p.ok, p.ts, p.sig)).toBeNull();
    process.env.TOKENSTORE_SERVER_SECRET = keep;
  });
});
