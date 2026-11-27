import type { Db } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { getAppearance, setAppearance } from "./appearance.ts";
import { getSetting, setSetting } from "./settings.ts";

/**
 * Site templates: ready-made wording for the home page (plus a site name and starting theme) for each community that runs
 * this store. Pure presets, nothing here touches tokens or the shop.
 * "{every}" is replaced with the real earning interval (e.g. "1 hour").
 */
export interface SiteTemplate {
  id: string;
  label: string;
  about: string;
  siteName: string;
  theme: string;
  eyebrow: string;
  words: [string, string, string];
  tagline: string;
  coin: string;
  primary: string;
  secondary: string;
  steps: [string, string][];   // [title, text] x3
}

export const TEMPLATES: SiteTemplate[] = [
  {
    id: "default", label: "Plain token shop", about: "The original wording: Play. Earn. Spend.", siteName: "TokenStore", theme: "dark",
    eyebrow: "Minecraft token shop", words: ["Play.", "Earn.", "Spend."],
    tagline: "You earn 1 token for every {every} you play on the server (AFK time does not count). Tokens have no real-money value.",
    coin: "T", primary: "Create account", secondary: "Browse the shop",
    steps: [["Play", "Join the server and just play. Every {every} of real playtime pays 1 token."], ["Earn", "Tokens land in your account on their own. Link your Minecraft name on the site so they find you."], ["Spend", "Trade tokens for ranks, cosmetics and perks in the shop. Items are delivered in game."]],
  },
  {
    id: "arrow-blitz", label: "Arrow Blitz × MC", about: "For the Arrow Blitz community (Roblox) and its Minecraft server.", siteName: "Arrow Blitz × MC", theme: "sunset",
    eyebrow: "Arrow Blitz × Minecraft", words: ["Aim.", "Earn.", "Spend."],
    tagline: "One community, two worlds. Hop onto our Minecraft server and earn 1 token for every {every} you play (AFK time does not count). Tokens have no real-money value.",
    coin: "A", primary: "Join the squad", secondary: "Open the shop",
    steps: [["Join", "Arrow Blitz players, jump onto the Minecraft server. Same community, new world."], ["Earn", "Every {every} of real playtime pays 1 token. Link your Minecraft name on the site so it finds you."], ["Spend", "Trade tokens for ranks, cosmetics and perks. Everything is delivered in game."]],
  },
  {
    id: "sky-dash", label: "Sky Dash Gens", about: "For the Sky Dash Gens generator server.", siteName: "Sky Dash Gens", theme: "ocean",
    eyebrow: "Sky Dash Gens", words: ["Gen.", "Earn.", "Spend."],
    tagline: "Keep your gens running and earn 1 token for every {every} you play (AFK time does not count). Spend tokens on ranks and gen perks. Tokens have no real-money value.",
    coin: "S", primary: "Start generating", secondary: "Visit the shop",
    steps: [["Gen", "Place your generators and play. Every {every} of real playtime pays 1 token."], ["Earn", "Tokens land in your account on their own. Link your Minecraft name on the site so they find you."], ["Spend", "Trade tokens for ranks, cosmetics and perks in the shop. Items are delivered in game."]],
  },
];

const KEY = "site.template";
export const templateById = (id: string | null | undefined): SiteTemplate => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0]!;

export async function getTemplate(db: Db): Promise<SiteTemplate> {
  return templateById(await getSetting(db, KEY));
}

/** Switches the home-page wording; optionally also the site name and the site-wide theme. */
export async function applyTemplate(db: Db, id: string, alsoBranding: boolean, actor: { actorUserId?: string | null; actorLabel?: string | null }): Promise<SiteTemplate> {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new AppError("VALIDATION", "Unknown template");
  await setSetting(db, KEY, t.id);
  if (alsoBranding) {
    const cur = await getAppearance(db);
    await setAppearance(db, { siteName: t.siteName, logoUrl: cur.logoUrl, backgroundUrl: cur.backgroundUrl, defaultTheme: t.theme }, actor);
  }
  return t;
}
