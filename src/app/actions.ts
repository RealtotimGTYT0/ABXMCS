"use server";

import { setSetting } from "../services/settings.ts";
import { LB_LINKED_ONLY_KEY } from "../services/queries.ts";
import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { queueCommand, setCommandsAllowed } from "../services/console.ts";
import { deleteAnnouncement, deletePost, savePost, saveAnnouncement, setAnnouncementActive } from "../services/news.ts";
import { redirect } from "next/navigation";
import { getPrisma } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { adminAdjustTokens } from "../services/admin-tokens.ts";
import { login, registerUser, reissueLinkCode } from "../services/auth.ts";
import { createPurchase } from "../services/purchases.ts";
import { requireAdmin, requireLinked } from "../services/authz.ts";
import { revokeSession } from "../services/sessions.ts";
import { setEarningFromAdmin, validateRate } from "../services/settings.ts";
import { findAccountByUsername } from "../services/queries.ts";
import { revalidatePath } from "next/cache";
import { ALL_THEMES, isAnimated, setAppearance } from "../services/appearance.ts";
import { setShopStatus } from "../services/shop-status.ts";
import { runProbe } from "../services/uptime.ts";
import { getServerInfo } from "../services/server-info.ts";
import { clearSkin, setSkin } from "../services/skins.ts";
import { clearProfileImage, saveProfileImage, saveProfileText, setStaffRanks } from "../services/profiles.ts";
import { setDiscordUrl, setServerInfo } from "../services/server-info.ts";
import { flashUrl } from "../lib/flash.ts";
import { applyTemplate } from "../services/templates.ts";
import { COLOR_KEYS, deleteCustomTheme, resetBuiltinOverride, saveBuiltinOverride, listCustomThemes, mineCookie, parseMine, saveCustomTheme } from "../services/themes.ts";
import { deleteCategory, deleteProduct, saveCategory, saveProduct } from "../services/catalog-admin.ts";
import { createVouchers, deleteEvent, parseEventDate, redeemVoucher, saveEvent, setEventEnabled } from "../services/events.ts";
import { createRank, deleteRank, updateRank } from "../services/ranks.ts";
import { saveImage } from "../services/images.ts";
import { nextWebsiteVoteAt, parseVoteSites, replaceVoteSites, setVoteConfig, setVoteMode, voteOnWebsite } from "../services/votes.ts";
import { clearSessionCookies, clientContext, currentAuth, FLASH_COOKIE, guard, safeMessage, setSessionCookies } from "../web/session.ts";

const fail = (to: string, e: unknown): never => redirect(flashUrl(to, "e", safeMessage(e)));
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

async function flashCode(code: string) {
  (await cookies()).set(FLASH_COOKIE, code, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/link", maxAge: 900 });
}

export async function registerAction(form: FormData) {
  let code: string;
  try {
    const r = await registerUser(getPrisma(), {
      displayName: str(form, "displayName"), minecraftUsername: str(form, "minecraftUsername"),
      accountType: str(form, "accountType"), password: str(form, "password"), confirmPassword: str(form, "confirmPassword"),
    }, await clientContext());
    await setSessionCookies(r.session);
    code = r.linkCode;
  } catch (e) { return fail("/register", e); }
  await flashCode(code);
  redirect("/link");
}

export async function loginAction(form: FormData) {
  try {
    const r = await login(getPrisma(), { username: str(form, "username"), password: str(form, "password") }, await clientContext());
    await setSessionCookies(r.session);
  } catch (e) { return fail("/login", e); }
  redirect("/account");
}

export async function logoutAction(form: FormData) {
  try {
    const ctx = await guard(form);
    await revokeSession(getPrisma(), ctx.session.id);
  } catch { /* already signed out */ }
  await clearSessionCookies();
  redirect("/");
}

export async function newCodeAction(form: FormData) {
  try {
    const ctx = await guard(form);
    const r = await reissueLinkCode(getPrisma(), ctx.user.id, await clientContext());
    await flashCode(r.linkCode);
  } catch (e) { return fail("/link", e); }
  redirect("/link");
}

export async function buyAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireLinked(await guard(form));
    const db = getPrisma();
    const account = await db.minecraftAccount.findUnique({ where: { userId: ctx.user.id } });
    if (!account) throw new AppError("ACCOUNT_NOT_LINKED", "Link your Minecraft account first");
    const key = str(form, "idempotencyKey");
    if (key.length < 8 || key.length > 128) throw new AppError("VALIDATION", "Please reload the page and try again");
    // Only the product id and the idempotency key come from the browser. Price and commands come from the database.
    const r = await createPurchase(db, { mcAccountId: account.id, userId: ctx.user.id, productId: str(form, "productId"), source: "WEB", idempotencyKey: `web-${key}` });
    message = r.replayed ? "That purchase was already completed." : `Bought ${r.purchase.productName}. It will be delivered next time you are online.${r.purchase.eventId ? "" : ` Balance: ${r.balance}`}`;
  } catch (e) { return fail("/shop", e); }
  redirect(flashUrl("/shop", "ok", message));
}

export async function adminAdjustAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const db = getPrisma();
    const action = str(form, "action");
    if (action !== "give" && action !== "take" && action !== "set") throw new AppError("VALIDATION", "Unknown action");
    const amount = Number(str(form, "amount"));
    const account = await findAccountByUsername(db, str(form, "username").trim());
    if (!account) throw new AppError("NOT_FOUND", "That player has never joined the server");
    const r = await adminAdjustTokens(db, {
      mcAccountId: account.id, action, amount, idempotencyKey: `web-admin-${randomUUID()}`,
      actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}`, reason: `${action} from admin panel`,
    });
    message = `${account.username}: new balance ${r.balance}`;
  } catch (e) { return fail("/admin", e); }
  redirect(flashUrl("/admin", "ok", message));
}

export async function adminRateAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    const minutes = Number(str(form, "minutes"));
    if (!Number.isFinite(minutes)) throw new AppError("VALIDATION", "Enter a number of minutes");
    const seconds = Math.round(minutes * 60);
    validateRate(seconds);
    await setEarningFromAdmin(getPrisma(), { secondsPerToken: seconds, source: "admin" });
    message = `Earning rate set: 1 token per ${minutes} minutes`;
  } catch (e) { return fail("/admin", e); }
  redirect(flashUrl("/admin", "ok", message));
}

export async function websiteVoteAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireLinked(await guard(form));
    const db = getPrisma();
    const account = await db.minecraftAccount.findUnique({ where: { userId: ctx.user.id } });
    if (!account) throw new AppError("ACCOUNT_NOT_LINKED", "Link your Minecraft account first");
    const key = str(form, "idempotencyKey");
    if (key.length < 8 || key.length > 100) throw new AppError("VALIDATION", "Please reload the page and try again");
    const r = await voteOnWebsite(db, account.id, `web-vote-${key}`);
    if (r.reason === "REWARDED") message = `Thank you for voting! +${r.awarded} token(s). Balance: ${r.balance}`;
    else if (r.reason === "DISABLED") message = "Thank you for voting! Vote rewards are switched off right now.";
    else {
      const next = await nextWebsiteVoteAt(db, account.id);
      const mins = next ? Math.max(1, Math.ceil((next.getTime() - Date.now()) / 60000)) : 0;
      message = `You already voted. You can vote again in ${Math.floor(mins / 60)}h ${mins % 60}m.`;
    }
  } catch (e) { return fail("/vote", e); }
  redirect(flashUrl("/vote", "ok", message));
}

export async function consoleCommandAction(form: FormData): Promise<{ ok: boolean; message: string }> {
  try {
    const ctx = requireAdmin(await guard(form));
    const { ip } = await clientContext();
    const row = await queueCommand(getPrisma(), str(form, "command"), { ...actorOf(ctx), ip });
    return { ok: true, message: `Sent to the server: ${row.command}` };
  } catch (e) {
    return { ok: false, message: safeMessage(e) };
  }
}

export async function consoleSwitchAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const on = form.get("enabled") === "1";
    await setCommandsAllowed(getPrisma(), on, actorOf(ctx));
    msg = on ? "Commands from the website are ON" : "Commands from the website are OFF (you can still read the log)";
  } catch (e) { return fail("/admin/console", e); }
  redirect(flashUrl("/admin/console", "ok", msg));
}

export async function postSaveAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const a = actorOf(ctx);
    await savePost(getPrisma(), str(form, "id") || null, { kind: str(form, "kind"), title: str(form, "title"), body: str(form, "body"), pinned: form.get("pinned") === "1", published: form.get("published") === "1" }, a);
    message = str(form, "id") ? "Post saved" : "Post created";
  } catch (e) { return fail("/admin/news", e); }
  revalidatePath("/news");
  redirect(flashUrl("/admin/news", "ok", message));
}

export async function postDeleteAction(form: FormData) {
  try { const ctx = requireAdmin(await guard(form)); await deletePost(getPrisma(), str(form, "id"), actorOf(ctx)); } catch (e) { return fail("/admin/news", e); }
  revalidatePath("/news");
  redirect(flashUrl("/admin/news", "ok", "Post deleted"));
}

export async function announcementSaveAction(form: FormData) {
  try {
    const ctx = requireAdmin(await guard(form));
    await saveAnnouncement(getPrisma(), { text: str(form, "text"), style: str(form, "style"), active: form.get("active") === "1", startsAt: str(form, "startsAt"), endsAt: str(form, "endsAt") }, actorOf(ctx));
  } catch (e) { return fail("/admin/news", e); }
  redirect(flashUrl("/admin/news", "ok", "Announcement added"));
}

export async function announcementToggleAction(form: FormData) {
  try { const ctx = requireAdmin(await guard(form)); await setAnnouncementActive(getPrisma(), str(form, "id"), form.get("active") === "1", actorOf(ctx)); } catch (e) { return fail("/admin/news", e); }
  redirect(flashUrl("/admin/news", "ok", "Announcement updated"));
}

export async function announcementDeleteAction(form: FormData) {
  try { const ctx = requireAdmin(await guard(form)); await deleteAnnouncement(getPrisma(), str(form, "id"), actorOf(ctx)); } catch (e) { return fail("/admin/news", e); }
  redirect(flashUrl("/admin/news", "ok", "Announcement deleted"));
}

export async function probeNowAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    const db = getPrisma();
    const info = await getServerInfo(db);
    if (!info.javaAddress && !info.bedrockAddress) throw new AppError("VALIDATION", "Set the server address first (Admin > Overview > Server address)");
    const r = await runProbe(db, info);
    const w = (v: boolean | null) => (v === null ? "not set" : v ? "online" : "OFFLINE");
    message = `Checked${r.throttled ? " (a check just ran, showing its result)" : ""}: Java ${w(r.java)}, Bedrock ${w(r.bedrock)}`;
  } catch (e) { return fail("/admin/uptime", e); }
  redirect(flashUrl("/admin/uptime", "ok", message));
}

export async function saveSkinAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireLinked(await guard(form));
    const db = getPrisma();
    const account = await db.minecraftAccount.findUnique({ where: { userId: ctx.user.id } });
    if (!account) throw new AppError("ACCOUNT_NOT_LINKED", "Link your Minecraft account first");
    if (str(form, "remove") === "1") { await clearSkin(db, account.id); message = "Skin removed"; }
    else {
      const type = str(form, "type") === "URL" ? "URL" : "MOJANG";
      await setSkin(db, account.id, { type, value: str(form, "value") });
      message = "Skin saved. It now shows next to you on the leaderboard.";
    }
  } catch (e) { return fail("/account", e); }
  revalidatePath("/");
  redirect(flashUrl("/account", "ok", message));
}

export async function adminDiscordAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    await setDiscordUrl(getPrisma(), str(form, "discordUrl"));
    message = str(form, "discordUrl").trim() ? "Discord link saved. /discord now sends people there." : "Discord link removed";
  } catch (e) { return fail("/admin", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin", "ok", message));
}

export async function profileTextAction(form: FormData) {
  try {
    const ctx = requireLinked(await guard(form));
    await saveProfileText(getPrisma(), ctx.user.id, { bio: str(form, "bio"), isPublic: form.get("isPublic") === "1" });
  } catch (e) { return fail("/account", e); }
  revalidatePath("/u/[name]", "page");
  redirect(flashUrl("/account", "ok", "Profile saved") + "#profile");
}

export async function profileImageAction(form: FormData) {
  let message = "";
  try {
    const ctx = requireLinked(await guard(form));
    const kind = str(form, "kind") === "banner" ? "banner" : "avatar";
    const db = getPrisma();
    if (str(form, "remove") === "1") { await clearProfileImage(db, ctx.user.id, kind); message = `${kind === "avatar" ? "Avatar" : "Banner"} removed`; }
    else {
      const f = form.get("file");
      if (!(f instanceof File) || f.size === 0) throw new AppError("VALIDATION", "Choose a picture file first");
      if (f.size > 2_800_000) throw new AppError("VALIDATION", "That picture is too big");
      const info = await saveProfileImage(db, ctx.user, kind, new Uint8Array(await f.arrayBuffer()));
      message = `${kind === "avatar" ? "Avatar" : "Banner"} saved${info.animated ? " (moving picture)" : ""}`;
    }
  } catch (e) { return fail("/account", e); }
  revalidatePath("/u/[name]", "page");
  redirect(flashUrl("/account", "ok", message) + "#profile");
}

export async function adminProfileStaffAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    const list = await setStaffRanks(getPrisma(), str(form, "ranks"));
    message = list.length ? `Staff ranks for moving pictures: ${list.join(", ")}` : "Only website admins can use moving pictures now";
  } catch (e) { return fail("/admin", e); }
  redirect(flashUrl("/admin", "ok", message));
}

export async function adminServerInfoAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    await setServerInfo(getPrisma(), {
      javaAddress: str(form, "javaAddress"), bedrockAddress: str(form, "bedrockAddress"),
      bedrockPort: Number(str(form, "bedrockPort") || "19132"), showStatus: str(form, "showStatus") === "1",
      bedrockConnectUrl: str(form, "bedrockConnectUrl"), motd: str(form, "motd"),
    });
    message = "Server info saved";
  } catch (e) { return fail("/admin", e); }
  revalidatePath("/");
  redirect(flashUrl("/admin", "ok", message));
}

export async function adminVoteAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    const db = getPrisma();
    const sites = parseVoteSites(str(form, "sites"));
    await setVoteConfig(db, { tokens: Number(str(form, "tokens")), cooldownHours: Number(str(form, "cooldownHours")) });
    await setVoteMode(db, str(form, "mode"));
    await replaceVoteSites(db, sites);
    message = `Voting saved: ${sites.length} site(s)`;
  } catch (e) { return fail("/admin", e); }
  redirect(flashUrl("/admin", "ok", message));
}

export async function leaderboardLinkedOnlyAction(form: FormData) {
  let message = "";
  try {
    requireAdmin(await guard(form));
    const on = str(form, "linkedOnly") === "1";
    await setSetting(getPrisma(), LB_LINKED_ONLY_KEY, on ? "1" : "0");
    message = on ? "Leaderboard now lists only players with a website account" : "Leaderboard lists every player again";
  } catch (e) { return fail("/admin", e); }
  redirect(flashUrl("/admin", "ok", message));
}

// ------------------------------------------------------------------ theme
const themeCookie = (v: string, maxAge = 60 * 60 * 24 * 365) => ({ value: v, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge });

export async function setThemeAction(form: FormData) {
  const theme = str(form, "theme");
  const ctx = await currentAuth();
  const jar = await cookies();
  // Animated themes are admin-only. Enforced here (and again when rendering), so a crafted request gets nothing.
  let ok = false;
  if (ALL_THEMES.includes(theme)) ok = !isAnimated(theme) || ctx?.user.role === "ADMIN";
  else if (theme === "mine") ok = parseMine(jar.get("ts_mine")?.value) !== null;
  else { const c = (await listCustomThemes(getPrisma()).catch(() => [])).find((t) => t.id === theme); ok = !!c && (c.fx === "none" || ctx?.user.role === "ADMIN"); }
  if (!ok) return;
  jar.set("ts_theme", theme, themeCookie(theme));
  revalidatePath("/", "layout");
}

/** Every visitor can make one colours-only theme of their own (kept in their browser, no animation, always readable). */
export async function setMyThemeAction(form: FormData) {
  const value = mineCookie(Object.fromEntries(COLOR_KEYS.map((k) => [k, str(form, k)])));
  if (!value) return;
  const jar = await cookies();
  jar.set("ts_mine", value, themeCookie(value));
  jar.set("ts_theme", "mine", themeCookie("mine"));
  revalidatePath("/", "layout");
}

export async function applyTemplateAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const t = await applyTemplate(getPrisma(), str(form, "template"), str(form, "branding") === "1", { actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
    msg = `Template "${t.label}" is on`;
  } catch (e) { return fail("/admin/appearance", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin/appearance", "ok", msg));
}

export async function saveThemeAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const t = await saveCustomTheme(getPrisma(), {
      slug: str(form, "slug"), name: str(form, "name"), colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, str(form, k)])),
      fx: str(form, "fx") || "none", fx1: str(form, "fx1"), fx2: str(form, "fx2"),
    }, { actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
    msg = `Theme "${t.name}" saved`;
  } catch (e) { return fail("/admin/themes", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin/themes", "ok", msg));
}

export async function saveBuiltinThemeAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const id = str(form, "id");
    await saveBuiltinOverride(getPrisma(), id, Object.fromEntries(COLOR_KEYS.map((k) => [k, str(form, k)])), ALL_THEMES, { actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
    msg = `Colours of "${id}" saved`;
  } catch (e) { return fail("/admin/themes", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin/themes", "ok", msg));
}

export async function resetBuiltinThemeAction(form: FormData) {
  try {
    const ctx = requireAdmin(await guard(form));
    await resetBuiltinOverride(getPrisma(), str(form, "id"), { actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
  } catch (e) { return fail("/admin/themes", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin/themes", "ok", "Original colours restored"));
}

export async function deleteThemeAction(form: FormData) {
  try {
    const ctx = requireAdmin(await guard(form));
    await deleteCustomTheme(getPrisma(), str(form, "id"), { actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
  } catch (e) { return fail("/admin/themes", e); }
  revalidatePath("/", "layout");
  redirect(flashUrl("/admin/themes", "ok", "Theme deleted"));
}

// ------------------------------------------------------------------ shop editor
const actorOf = (ctx: { user: { id: string; minecraftUsername: string } }) => ({ actorUserId: ctx.user.id, actorLabel: `web:${ctx.user.minecraftUsername}` });
/** An uploaded picture file wins over the link box; with no file, the link box (https link, or an earlier /img/ upload) is used. */
async function pictureFrom(form: FormData, fileKey: string, linkKey: string, ctx: Parameters<typeof actorOf>[0]): Promise<string> {
  const f = form.get(fileKey);
  if (f instanceof File && f.size > 0) {
    const a = actorOf(ctx);
    return saveImage(getPrisma(), new Uint8Array(await f.arrayBuffer()), a.actorLabel, a.actorUserId);
  }
  return str(form, linkKey);
}
const back = (to: string, m: { ok?: string; e?: string }) => redirect(flashUrl(to, m.e ? "e" : "ok", m.e ?? m.ok ?? ""));

export async function saveShopStatusAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const st = await setShopStatus(getPrisma(), { closed: str(form, "closed") === "1", message: str(form, "message") }, actorOf(ctx));
    msg = st.closed ? "Shop is now CLOSED" : "Shop is now open";
  } catch (e) { return back("/admin/shop", { e: safeMessage(e) }); }
  revalidatePath("/shop");
  back("/admin/shop", { ok: msg });
}

export async function saveCategoryAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    await saveCategory(getPrisma(), { id: str(form, "id") || undefined, name: str(form, "name"), description: str(form, "description"),
      iconMaterial: str(form, "iconMaterial"), sortOrder: str(form, "sortOrder") || "0", enabled: form.get("enabled") === "on" }, actorOf(ctx));
    msg = "Category saved";
  } catch (e) { return back("/admin/shop", { e: safeMessage(e) }); }
  back("/admin/shop", { ok: msg });
}

export async function deleteCategoryAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const r = await deleteCategory(getPrisma(), str(form, "id"), actorOf(ctx));
    msg = r === "deleted" ? "Category deleted" : "Category hidden (removed items still refer to it)";
  } catch (e) { return back("/admin/shop", { e: safeMessage(e) }); }
  back("/admin/shop", { ok: msg });
}

export async function saveProductAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    await saveProduct(getPrisma(), {
      id: str(form, "id") || undefined, categoryId: str(form, "categoryId"), name: str(form, "name"), description: str(form, "description"),
      imageUrl: await pictureFrom(form, "imageFile", "imageUrl", ctx), rankName: str(form, "rankName"), eventSlug: str(form, "eventSlug"), price: str(form, "price"), type: str(form, "type") || "ITEM", iconMaterial: str(form, "iconMaterial"),
      lore: str(form, "lore"), commands: str(form, "commands"), stockLimit: str(form, "stockLimit"), perPlayerLimit: str(form, "perPlayerLimit"),
      sortOrder: str(form, "sortOrder") || "0", enabled: form.get("enabled") === "on",
    }, actorOf(ctx));
    msg = "Item saved";
  } catch (e) { return back("/admin/shop", { e: safeMessage(e) }); }
  back("/admin/shop", { ok: msg });
}

export async function deleteProductAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    await deleteProduct(getPrisma(), str(form, "id"), actorOf(ctx));
    msg = "Item removed from the shop";
  } catch (e) { return back("/admin/shop", { e: safeMessage(e) }); }
  back("/admin/shop", { ok: msg });
}

export async function saveAppearanceAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    await setAppearance(getPrisma(), { siteName: str(form, "siteName"), logoUrl: await pictureFrom(form, "logoFile", "logoUrl", ctx), backgroundUrl: await pictureFrom(form, "backgroundFile", "backgroundUrl", ctx), faviconUrl: await pictureFrom(form, "faviconFile", "faviconUrl", ctx), defaultTheme: str(form, "defaultTheme") }, actorOf(ctx));
    revalidatePath("/", "layout");
    msg = "Appearance saved";
  } catch (e) { return back("/admin/appearance", { e: safeMessage(e) }); }
  back("/admin/appearance", { ok: msg });
}

export async function saveRankAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const name = str(form, "name").toLowerCase();
    const priority = Number.parseInt(str(form, "priority") || "0", 10);
    if (!Number.isInteger(priority)) throw new Error("Priority must be a whole number");
    const data = { name, displayName: str(form, "displayName") || name, priority, animated: form.get("animated") === "on", lpGroup: str(form, "lpGroup") };
    const db = getPrisma();
    if (form.get("isNew") === "1") { await createRank(db, data, actorOf(ctx)); msg = `Rank ${name} created`; }
    else { await updateRank(db, data, actorOf(ctx)); msg = `Rank ${name} saved`; }
  } catch (e) { return back("/admin/ranks", { e: safeMessage(e) }); }
  back("/admin/ranks", { ok: msg });
}

export async function deleteRankAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const name = str(form, "name");
    const r = await deleteRank(getPrisma(), name, actorOf(ctx));
    msg = `Rank ${name} deleted` + (r.holders ? ` (${r.holders} player(s) had it; their in-game permissions are not changed)` : "");
  } catch (e) { return back("/admin/ranks", { e: safeMessage(e) }); }
  back("/admin/ranks", { ok: msg });
}

export async function redeemVoucherAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireLinked(await guard(form));
    const db = getPrisma();
    const account = await db.minecraftAccount.findUnique({ where: { userId: ctx.user.id } });
    if (!account) throw new AppError("ACCOUNT_NOT_LINKED", "Link your Minecraft account first");
    const r = await redeemVoucher(db, { mcAccountId: account.id, code: str(form, "code") });
    msg = `+${r.tokens} ${r.tokenName}! You now have ${r.balance}. Spend them in the Shop while ${r.eventName} lasts.`;
  } catch (e) { return fail("/events", e); }
  redirect(flashUrl("/events", "ok", msg));
}

export async function saveEventAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const slug = str(form, "slug").toLowerCase();
    await saveEvent(getPrisma(), { slug, name: str(form, "name") || undefined, tokenName: str(form, "tokenName") || undefined,
      startsAt: parseEventDate(str(form, "startsAt"), false), endsAt: parseEventDate(str(form, "endsAt"), true), enabled: form.get("enabled") === "on" },
      actorOf(ctx), { create: form.get("isNew") === "1" });
    msg = `Event ${slug} saved`;
  } catch (e) { return back("/admin/events", { e: safeMessage(e) }); }
  back("/admin/events", { ok: msg });
}

export async function deleteEventAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    await deleteEvent(getPrisma(), str(form, "slug"), actorOf(ctx));
    msg = "Event deleted";
  } catch (e) { return back("/admin/events", { e: safeMessage(e) }); }
  back("/admin/events", { ok: msg });
}

export async function makeVouchersAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const codes = await createVouchers(getPrisma(), { slug: str(form, "slug"), count: Number.parseInt(str(form, "count") || "1", 10), tokens: Number.parseInt(str(form, "tokens") || "1", 10) }, actorOf(ctx));
    msg = `Made ${codes.length} voucher code(s). They are listed under the event below.`;
  } catch (e) { return back("/admin/events", { e: safeMessage(e) }); }
  back("/admin/events", { ok: msg });
}

export async function toggleEventAction(form: FormData) {
  let msg = "";
  try {
    const ctx = requireAdmin(await guard(form));
    const on = str(form, "enabled") === "1";
    await setEventEnabled(getPrisma(), str(form, "slug"), on, actorOf(ctx));
    msg = on ? "Event switched on" : "Event switched off";
  } catch (e) { return back("/admin/events", { e: safeMessage(e) }); }
  back("/admin/events", { ok: msg });
}
