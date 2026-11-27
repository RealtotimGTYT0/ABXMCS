import { notFound, redirect } from "next/navigation";
import { getPrisma } from "../../../lib/db.ts";
import { csrfToken, currentAuth } from "../../../web/session.ts";
import { ANIMATED_THEMES, STATIC_THEMES, getAppearance } from "../../../services/appearance.ts";
import { listCustomThemes } from "../../../services/themes.ts";
import { TEMPLATES, getTemplate } from "../../../services/templates.ts";
import { applyTemplateAction, saveAppearanceAction } from "../../actions.ts";
import { AdminNav } from "../AdminNav.tsx";
import { Notice } from "../../Notice.tsx";

export default async function AdminAppearance({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const auth = await currentAuth();
  if (!auth) redirect("/login");
  if (auth.user.role !== "ADMIN" || auth.user.status !== "ACTIVE") notFound();
  const { e, ok } = await searchParams;
  const a = await getAppearance(getPrisma());
  const customs = await listCustomThemes(getPrisma());
  const tpl = await getTemplate(getPrisma());
  const csrf = await csrfToken();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <AdminNav current="appearance" />
      <Notice error={e} ok={ok} />
      <form action={applyTemplateAction} className="card space-y-3">
        <input type="hidden" name="_csrf" value={csrf} />
        <h2 className="font-semibold">Site template</h2>
        <p className="text-sm text-zinc-400">Ready-made home page wording for your server. Now using: <b>{tpl.label}</b>.</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {TEMPLATES.map((t) => (
            <label key={t.id} className="flex cursor-pointer gap-2 rounded-lg border border-zinc-700 p-3 text-sm has-[:checked]:border-amber-400">
              <input type="radio" name="template" value={t.id} defaultChecked={t.id === tpl.id} className="mt-1" />
              <span><b>{t.label}</b><br /><span className="text-zinc-400">{t.about}</span></span>
            </label>))}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="branding" value="1" /> Also set the site name and the starting theme that go with it</label>
        <button className="btn">Use this template</button>
      </form>
      <form action={saveAppearanceAction} className="card space-y-4" encType="multipart/form-data">
        <input type="hidden" name="_csrf" value={csrf} />
        <div><label className="label" htmlFor="siteName">Site name</label><input id="siteName" name="siteName" defaultValue={a.siteName} className="input" required maxLength={40} /></div>
        <div><label className="label" htmlFor="logoFile">Logo: upload a file</label><input id="logoFile" name="logoFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="input" /></div>
        <div><label className="label" htmlFor="logoUrl">…or logo link (https://…, empty = no logo)</label><input id="logoUrl" name="logoUrl" defaultValue={a.logoUrl ?? ""} className="input" placeholder="https://i.imgur.com/logo.png" /></div>
        <div><label className="label" htmlFor="faviconFile">Tab icon (favicon): upload a file</label><input id="faviconFile" name="faviconFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="input" /></div>
        <div><label className="label" htmlFor="faviconUrl">…or tab icon link (https://…, empty = default gold coin)</label><input id="faviconUrl" name="faviconUrl" defaultValue={a.faviconUrl ?? ""} className="input" placeholder="https://example.com/icon.png" /></div>
        <div><label className="label" htmlFor="backgroundFile">Background: upload a file</label><input id="backgroundFile" name="backgroundFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="input" /></div>
        <div><label className="label" htmlFor="backgroundUrl">…or background link (https://…, empty = none)</label><input id="backgroundUrl" name="backgroundUrl" defaultValue={a.backgroundUrl ?? ""} className="input" placeholder="https://i.imgur.com/background.jpg" /></div>
        <div><label className="label" htmlFor="defaultTheme">Default theme for visitors</label>
          <select id="defaultTheme" name="defaultTheme" defaultValue={a.defaultTheme} className="input">
            <optgroup label="Normal">{STATIC_THEMES.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
            <optgroup label="Animated (only admins can pick these for themselves)">{ANIMATED_THEMES.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
            {customs.length > 0 && <optgroup label="Your own themes (Admin > Themes)">{customs.map((t) => <option key={t.id} value={t.id}>{t.name}{t.fx !== "none" ? " (animated)" : ""}</option>)}</optgroup>}
          </select></div>
        <button className="btn">Save appearance</button>
        <p className="text-xs text-zinc-500">Uploaded pictures (PNG, JPG, GIF, WebP, up to 1.5 MB) are stored in your database. A new upload replaces the link above it. Links must be https. Every visitor can pick their own normal theme from the Theme menu; animated themes can only be chosen by admins.</p>
      </form>
    </div>
  );
}
