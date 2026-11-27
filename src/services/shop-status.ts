import type { Db, DbOrTx } from "../lib/db.ts";
import { writeAudit } from "../lib/audit.ts";
import { AppError } from "../lib/errors.ts";
import { getSetting, setSetting } from "./settings.ts";

export const SHOP_CLOSED_KEY = "shop.closed";
export const SHOP_CLOSED_MESSAGE_KEY = "shop.closed_message";
export const DEFAULT_CLOSED_MESSAGE = "The shop is closed right now. Please check back later.";
export const CLOSED_MESSAGE_MAX = 200;

export type ShopStatus = { closed: boolean; message: string };

/** Plain text only: control characters removed, whitespace collapsed, length capped. */
export function cleanClosedMessage(m: string): string {
  return m.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, CLOSED_MESSAGE_MAX);
}

export async function getShopStatus(db: DbOrTx): Promise<ShopStatus> {
  const closed = (await getSetting(db, SHOP_CLOSED_KEY)) === "1";
  const message = cleanClosedMessage((await getSetting(db, SHOP_CLOSED_MESSAGE_KEY)) ?? "") || DEFAULT_CLOSED_MESSAGE;
  return { closed, message };
}

export async function setShopStatus(
  db: Db, input: { closed: boolean; message: string }, actor: { actorUserId?: string | null; actorLabel: string },
): Promise<ShopStatus> {
  const message = cleanClosedMessage(input.message);
  if (typeof input.closed !== "boolean") throw new AppError("VALIDATION", "Closed must be true or false");
  return db.$transaction(async (tx) => {
    await setSetting(tx, SHOP_CLOSED_KEY, input.closed ? "1" : "0");
    await setSetting(tx, SHOP_CLOSED_MESSAGE_KEY, message);
    await writeAudit(tx, { ...actor, action: "shop.closed", details: { closed: input.closed } });
    return getShopStatus(tx);
  });
}

/** Throws when the shop is closed. Used by the buy flow. */
export async function assertShopOpen(db: DbOrTx): Promise<void> {
  const s = await getShopStatus(db);
  if (s.closed) throw new AppError("SHOP_CLOSED", s.message);
}
