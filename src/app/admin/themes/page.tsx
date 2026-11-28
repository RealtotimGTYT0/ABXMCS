import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { COLOR_KEYS, COLOR_LABELS, FX_LABELS, FX_NAMES, listBuiltinOverrides, listCustomThemes, type CustomTheme } from "../../../services/themes.ts";
import { ALL_THEMES, THEME_COLORS, isAnimated } from "../../../services/appearance.ts";
import { deleteThemeAction, resetBuiltinThemeAction, saveBuiltinThemeAction, saveThemeAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { Notice } from "../../Notice.tsx";

const DEFAULT: CustomTheme = {
  id: "", name: "", fx: "none", fx1: "#fbbf24", fx2: "#a78bfa",
  colors: { bg: "#0f1115", card: "#181b22", line: "#2f3542", text: "#f2f4f8", muted: "#8b93a7", accent: "#fbbf24" },
};

function ThemeForm({ t, csrf, isNew }: { t: CustomTheme; csrf: string; isNew: boolean }) {
  return (
    <form action={saveThemeAction} className="space-y-3">
      <input type="hidden" name="_csrf" value={csrf} />
      <div className="flex flex-wrap gap-3">
        <div><label className="label">Theme id</label><input name="slug" defaultValue={t.id.replace(/^c-/, "")} className="input w-40" required minLength={2} maxLength={22} pattern="[a-zA-Z0-9\-]+" readOnly={!isNew} placeholder="ocean-night" /></div>
        <div><label className="label">Name shown in the menu</label><input name="name" defaultValue={t.name} className="input w-48" required maxLength={24} /></div>
        <div><label className="label">Animation</label>
          <select name="fx" defaultValue={t.fx} className="input w-56">{FX_NAMES.map((f) => <option key={f} value={f}>{FX_LABELS[f]}</option>)}</select></div>
      </div>
      <div className="flex flex-wrap gap-4">
        {COLOR_KEYS.map((k) => (
          <div key={k}><label className="label">{COLOR_LABELS[k]}</label><input type="color" name={k} defaultValue={t.colors[k]} className="h-9 w-16 cursor-pointer rounded border border-zinc-700 bg-transparent" /></div>))}
        <div><label className="label">Animation colour 1</label><input type="color" name="fx1" defaultValue={t.fx1} className="h-9 w-16 cursor-pointer rounded border border-zinc-700 bg-transparent" /></div>
        <div><label className="label">Animation colour 2</label><input type="color" name="fx2" defaultValue={t.fx2} className="h-9 w-16 cursor-pointer rounded border border-zinc-700 bg-transparent" /></div>
      </div>
      <button className="btn">{isNew ? "Create theme" : "Save theme"}</button>
    </form>
  );
}

export default async function AdminThemes({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const { e, ok } = await searchParams;
  const themes = await listCustomThemes(getPrisma());
  const overrides = await listBuiltinOverrides(getPrisma());
  const csrf = await csrfToken();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="themes" />
      <Notice error={e} ok={ok} />
      <section className="card space-y-3">
        <h2 className="font-semibold">New theme</h2>
        <ThemeForm t={DEFAULT} csrf={csrf} isNew />
        <p className="text-xs text-zinc-500">Pick the colours, and optionally an animation (only admins can switch animated themes on for themselves; you can make one the default for everybody in Appearance). Themes with &quot;None&quot; are still themes: every visitor can pick them from the Theme menu, and they work in the Discord leaderboard embed (?theme=their-id, written c-their-id). Text must be easy to read on the page background.</p>
      </section>
      <section className="card space-y-3">
        <h2 className="font-semibold">Your themes ({themes.length})</h2>
        {themes.length === 0 && <p className="text-sm text-zinc-400">None yet.</p>}
        {themes.map((t) => (
          <details key={t.id} className="rounded-lg border border-zinc-800 p-3">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3">
              <span className="flex overflow-hidden rounded border border-zinc-700">{COLOR_KEYS.map((k) => <span key={k} style={{ background: t.colors[k], width: 18, height: 18, display: "inline-block" }} />)}</span>
              <b>{t.name}</b> <span className="font-mono text-xs text-zinc-500">{t.id}</span>
              <span className="text-xs text-zinc-400">{t.fx === "none" ? "still" : `animated: ${FX_LABELS[t.fx]}`}</span>
            </summary>
            <div className="mt-3 space-y-3">
              <ThemeForm t={t} csrf={csrf} isNew={false} />
              <form action={deleteThemeAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="id" value={t.id} /><button className="btn-ghost text-red-400">Delete theme</button></form>
            </div>
          </details>))}
      </section>
      <section className="card space-y-3">
        <h2 className="font-semibold">Built-in themes ({ALL_THEMES.length})</h2>
        <p className="text-xs text-zinc-500">You can change the six colours of any built-in theme, still or animated (the moving effects themselves stay the same). Everybody who uses that theme sees your colours. &quot;Restore original&quot; brings the colours back.</p>
        {ALL_THEMES.map((id) => {
          const c = overrides[id] ?? THEME_COLORS[id]!;
          return (
            <details key={id} className="rounded-lg border border-zinc-800 p-3">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                <span className="flex overflow-hidden rounded border border-zinc-700">{COLOR_KEYS.map((k) => <span key={k} style={{ background: c[k], width: 18, height: 18, display: "inline-block" }} />)}</span>
                <b>{id}</b> <span className="text-xs text-zinc-400">{isAnimated(id) ? "animated" : "still"}{overrides[id] ? ", colours changed" : ""}</span>
              </summary>
              <div className="mt-3 space-y-3">
                <form action={saveBuiltinThemeAction} className="flex flex-wrap items-end gap-4">
                  <input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="id" value={id} />
                  {COLOR_KEYS.map((k) => (
                    <div key={k}><label className="label">{COLOR_LABELS[k]}</label><input type="color" name={k} defaultValue={c[k]} className="h-9 w-16 cursor-pointer rounded border border-zinc-700 bg-transparent" /></div>))}
                  <button className="btn">Save colours</button>
                </form>
                {overrides[id] && <form action={resetBuiltinThemeAction}><input type="hidden" name="_csrf" value={csrf} /><input type="hidden" name="id" value={id} /><button className="btn-ghost">Restore original</button></form>}
              </div>
            </details>);
        })}
      </section>
    </div>
  );
}
