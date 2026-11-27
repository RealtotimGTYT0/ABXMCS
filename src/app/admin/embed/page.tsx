import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { getPrisma } from "../../../lib/db.ts";
import { currentAuth } from "../../../web/session.ts";
import { STATIC_THEMES } from "../../../services/appearance.ts";
import { listCustomThemes } from "../../../services/themes.ts";
import { AdminNav } from "../AdminNav.tsx";

const COLOURS = ["RED", "ORANGE", "YELLOW", "GREEN", "AQUA", "BLUE", "PURPLE", "PINK", "GRAY", "WHITE"];
type Q = { theme?: string; limit?: string; hidden?: string; banned?: string; color?: string; hb?: string };

/** Builds the link for the "Top token holders" embed, so nobody has to remember the address options. */
export default async function AdminEmbed({ searchParams }: { searchParams: Promise<Q> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const q = await searchParams;
  const customs = (await listCustomThemes(getPrisma()).catch(() => [])).filter((t) => t.fx === "none");
  const themes: string[] = [...STATIC_THEMES, ...customs.map((t) => t.id)];
  const theme = q.theme && themes.includes(q.theme) ? q.theme : "";
  const limit = Math.min(Math.max(parseInt(q.limit ?? "10", 10) || 10, 1), 25);
  const color = q.color && COLOURS.includes(q.color) ? q.color : "";
  const params = new URLSearchParams();
  if (theme) params.set("theme", theme);
  params.set("limit", String(limit));
  if (q.hidden === "1") params.set("show-hidden", "true");
  if (q.banned === "1" || color) params.set("show-leaderboard_banned", "true");
  if (color) params.set("show-leaderboard_banned-color", color);
  if (q.hb === "1") params.set("show-hidden-lb-banned", "true");
  const path = `/embed/leaderboard?${params.toString()}`;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "your-site";
  const proto = h.get("x-forwarded-proto") ?? "https";
  const full = `${proto}://${host}${path}`;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="embed" />
      <section className="card space-y-3">
        <h2 className="font-semibold">Top token holders embed</h2>
        <p className="text-sm text-zinc-400">A small page showing the top token holders. Paste the link into a Discord channel and it turns into a preview card; the page itself also works in a browser or an iframe. It never shows animated themes.</p>
        <form className="flex flex-wrap items-end gap-3" method="get">
          <div><label className="label" htmlFor="theme">Theme</label>
            <select id="theme" name="theme" defaultValue={theme} className="input w-44"><option value="">Site default</option>{themes.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
          <div><label className="label" htmlFor="limit">Places (1 to 25)</label><input id="limit" name="limit" type="number" min={1} max={25} defaultValue={limit} className="input w-24" /></div>
          <div><label className="label" htmlFor="color">Banned players colour</label>
            <select id="color" name="color" defaultValue={color} className="input w-40"><option value="">Do not show them</option>{COLOURS.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hidden" value="1" defaultChecked={q.hidden === "1"} /> Show hidden players</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hb" value="1" defaultChecked={q.hb === "1"} /> Show hidden + banned</label>
          <button className="btn">Update link</button>
        </form>
        <div><label className="label">Link to paste</label><input readOnly value={full} className="input w-full font-mono text-xs" /></div>
        <div><label className="label">Or as a web page frame</label><input readOnly value={`<iframe src="${full}" width="420" height="520" style="border:0"></iframe>`} className="input w-full font-mono text-xs" /></div>
      </section>
      <section className="card">
        <h2 className="mb-2 font-semibold">Preview</h2>
        <iframe src={path} title="Embed preview" className="h-[560px] w-full rounded-lg border border-zinc-800" />
      </section>
    </div>
  );
}
