import type { Db, Tx } from "../lib/db.ts";
import { grantCommandsOf } from "./ranks.ts";
import { isUniqueViolation } from "../lib/db.ts";
import { AppError } from "../lib/errors.ts";
import { applyLocked, lockBalance } from "./tokens.ts";
import { applyEventLocked, isEventActive, lockEventBalance } from "./events.ts";
import type { Purchase, PurchaseSource, RewardQueue } from "../generated/prisma/client.ts";
import { assertShopOpen } from "./shop-status.ts";

export interface PurchaseRequest {
  mcAccountId: string;
  /** Website user who bought it, if any. */
  userId?: string;
  productId: string;
  source: PurchaseSource;
  /** Same key => same purchase. A repeated request returns the original and charges nothing. */
  idempotencyKey: string;
}

export interface PurchaseResult {
  purchase: Purchase;
  reward: RewardQueue | null;
  replayed: boolean;
  balance: number;
}

interface ClaimedProduct {
  id: string;
  name: string;
  price: number;
  commands: string[];
  rankName: string | null;
  eventId: string | null;
}

/**
 * Buys a product. Everything happens in ONE database transaction:
 *  lock account -> idempotency check -> per-player limit -> reserve stock (and read the price,
 *  atomically) -> create purchase -> debit tokens -> queue the reward.
 * If any step fails (e.g. not enough tokens) the whole thing rolls back, stock included.
 * Price, commands and availability always come from the database, never from the caller.
 */
export async function createPurchase(db: Db, req: PurchaseRequest): Promise<PurchaseResult> {
  if (typeof req.idempotencyKey !== "string" || req.idempotencyKey.length < 8 || req.idempotencyKey.length > 128) {
    throw new AppError("VALIDATION", "Idempotency key must be 8-128 characters");
  }
  try {
    return await db.$transaction(async (tx) => {
      const balance = await lockBalance(tx, req.mcAccountId);

      const existing = await tx.purchase.findUnique({
        where: { idempotencyKey: req.idempotencyKey },
        include: { reward: true },
      });
      if (existing) {
        if (existing.mcAccountId !== req.mcAccountId || existing.productId !== req.productId) {
          throw new AppError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different purchase");
        }
        return { purchase: existing, reward: existing.reward, replayed: true, balance };
      }

      await assertShopOpen(tx);

      const product = await reserveProduct(tx, req.productId);

      const limits = await tx.product.findUniqueOrThrow({
        where: { id: product.id },
        select: { perPlayerLimit: true },
      });
      if (limits.perPlayerLimit !== null) {
        const owned = await tx.purchase.count({
          where: { mcAccountId: req.mcAccountId, productId: product.id, status: { not: "CANCELLED" } },
        });
        if (owned >= limits.perPlayerLimit) {
          throw new AppError("LIMIT_REACHED", "You have reached the purchase limit for this product");
        }
      }

      // A rank item: refuse if the player already has the rank (before charging), otherwise record it with the purchase.
      let rankCommands: string[] = [];
      let rankId: string | null = null;
      if (product.rankName) {
        const rank = await tx.rank.findUnique({ where: { name: product.rankName } });
        if (!rank) throw new AppError("PRODUCT_UNAVAILABLE", "This product is not available");
        const has = await tx.accountRank.findUnique({ where: { mcAccountId_rankId: { mcAccountId: req.mcAccountId, rankId: rank.id } } });
        if (has) throw new AppError("LIMIT_REACHED", "You already have this rank");
        rankCommands = grantCommandsOf(rank);
        rankId = rank.id;
      }

      // An event item: only while its event runs, and paid with that event's tokens instead of normal tokens.
      if (product.eventId) {
        const ev = await tx.shopEvent.findUnique({ where: { id: product.eventId } });
        if (!ev || !isEventActive(ev)) throw new AppError("PRODUCT_UNAVAILABLE", "This event item is not on sale right now");
      }

      const purchase = await tx.purchase.create({
        data: {
          eventId: product.eventId,
          mcAccountId: req.mcAccountId,
          userId: req.userId ?? null,
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          source: req.source,
          idempotencyKey: req.idempotencyKey,
        },
      });

      let newBalance = balance;
      if (product.eventId) {
        const cur = await lockEventBalance(tx, req.mcAccountId, product.eventId);
        if (product.price > 0) {
          await applyEventLocked(tx, { mcAccountId: req.mcAccountId, eventId: product.eventId, amount: 0 - product.price, kind: "PURCHASE", reason: `Bought ${product.name}`, key: `purchase:${purchase.id}` }, cur);
        }
      } else {
        const debit = await applyLocked(
          tx,
          {
            mcAccountId: req.mcAccountId,
            amount: 0 - product.price,
            type: "PURCHASE",
            idempotencyKey: `purchase:${purchase.id}`,
            reason: `Bought ${product.name}`,
            purchaseId: purchase.id,
            actorUserId: req.userId,
          },
          balance,
        );
        newBalance = debit.balance;
      }

      if (rankId) {
        await tx.accountRank.create({ data: { mcAccountId: req.mcAccountId, rankId, grantedBy: `shop:${purchase.id}` } });
      }
      const reward = await tx.rewardQueue.create({
        data: { purchaseId: purchase.id, mcAccountId: req.mcAccountId, commands: [...product.commands, ...rankCommands] },
      });
      return { purchase, reward, replayed: false, balance: newBalance };
    });
  } catch (e) {
    // Same key used by a different account at the same moment.
    if (isUniqueViolation(e)) {
      throw new AppError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different purchase");
    }
    throw e;
  }
}

/**
 * One statement checks availability, takes a stock slot and returns the product's current
 * price and commands. The UPDATE holds the product row lock until commit, so an admin
 * editing the price cannot slip in between "read price" and "charge price".
 */
async function reserveProduct(tx: Tx, productId: string): Promise<ClaimedProduct> {
  const rows = await tx.$queryRaw<ClaimedProduct[]>`
    UPDATE products p
       SET stock_sold = p.stock_sold + 1, updated_at = now()
     WHERE p.id = ${productId}::uuid
       AND p.deleted_at IS NULL
       AND p.enabled
       AND (cardinality(p.commands) > 0 OR p.rank_name IS NOT NULL)
       AND EXISTS (SELECT 1 FROM categories c WHERE c.id = p.category_id AND c.enabled)
       AND (p.stock_limit IS NULL OR p.stock_sold < p.stock_limit)
    RETURNING p.id, p.name, p.price, p.commands, p.rank_name AS "rankName", p.event_id AS "eventId"`;
  const row = rows[0];
  if (row) return row;

  // Work out why, for a useful message.
  const p = await tx.product.findUnique({
    where: { id: productId },
    select: { deletedAt: true, enabled: true, stockLimit: true, stockSold: true, commands: true, rankName: true, category: { select: { enabled: true } } },
  });
  if (!p || p.deletedAt || !p.enabled || !p.category.enabled || (p.commands.length === 0 && !p.rankName)) {
    throw new AppError("PRODUCT_UNAVAILABLE", "This product is not available");
  }
  throw new AppError("OUT_OF_STOCK", "This product is out of stock");
}

export interface CancelResult {
  /** false when the purchase had already been cancelled (safe repeat). */
  cancelled: boolean;
  refunded: number;
}

/**
 * Cancels a purchase whose reward has not been (or may not have been) delivered, refunds the
 * tokens exactly once and returns the stock slot. Refused while a delivery is in flight and
 * after successful delivery.
 */
export async function cancelPurchase(
  db: Db,
  p: { purchaseId: string; actorUserId?: string; actorLabel?: string; reason?: string; now?: Date },
): Promise<CancelResult> {
  const now = p.now ?? new Date();
  return db.$transaction(async (tx) => {
    const purchase = await tx.purchase.findUnique({ where: { id: p.purchaseId } });
    if (!purchase) throw new AppError("NOT_FOUND", "Purchase not found");

    const balance = await lockBalance(tx, purchase.mcAccountId);
    await tx.$queryRaw`SELECT id FROM reward_queue WHERE purchase_id = ${p.purchaseId}::uuid FOR UPDATE`;
    const fresh = await tx.purchase.findUniqueOrThrow({ where: { id: p.purchaseId }, include: { reward: true } });

    if (fresh.status === "CANCELLED") return { cancelled: false, refunded: 0 };
    if (fresh.status === "DELIVERED") {
      throw new AppError("INVALID_STATE", "This reward was already delivered and cannot be cancelled");
    }
    const reward = fresh.reward;
    if (reward) {
      const inFlight = reward.status === "CLAIMED" && reward.leaseExpiresAt !== null && reward.leaseExpiresAt > now;
      if (inFlight) throw new AppError("INVALID_STATE", "This reward is being delivered right now; try again shortly");
      if (reward.status === "DELIVERED") {
        throw new AppError("INVALID_STATE", "This reward was already delivered and cannot be cancelled");
      }
      await tx.rewardQueue.update({ where: { id: reward.id }, data: { status: "CANCELLED", leaseExpiresAt: null } });
    }
    await tx.purchase.update({
      where: { id: fresh.id },
      data: { status: "CANCELLED", cancelledAt: now, failureReason: p.reason?.slice(0, 255) ?? null },
    });
    if (fresh.eventId) {
      // Paid with event tokens: they go back as event tokens (even if the event has ended meanwhile).
      const cur = await lockEventBalance(tx, fresh.mcAccountId, fresh.eventId);
      if (fresh.unitPrice > 0) await applyEventLocked(tx, { mcAccountId: fresh.mcAccountId, eventId: fresh.eventId, amount: fresh.unitPrice, kind: "REFUND", reason: `Refund: ${fresh.productName}`, key: `refund:${fresh.id}` }, cur);
      await tx.accountRank.deleteMany({ where: { mcAccountId: fresh.mcAccountId, grantedBy: `shop:${fresh.id}` } });
      if (fresh.productId) {
        await tx.$executeRaw`UPDATE products SET stock_sold = GREATEST(stock_sold - 1, 0), updated_at = now() WHERE id = ${fresh.productId}::uuid`;
      }
      return { cancelled: true, refunded: fresh.unitPrice };
    }
    const refund = await applyLocked(
      tx,
      {
        mcAccountId: fresh.mcAccountId,
        amount: fresh.unitPrice,
        type: "REFUND",
        idempotencyKey: `refund:${fresh.id}`,
        reason: `Refund: ${fresh.productName}`,
        purchaseId: fresh.id,
        actorUserId: p.actorUserId,
        actorLabel: p.actorLabel,
      },
      balance,
    );
    // A cancelled rank purchase takes the rank record back (only the one this purchase created).
    await tx.accountRank.deleteMany({ where: { mcAccountId: fresh.mcAccountId, grantedBy: `shop:${fresh.id}` } });
    if (fresh.productId) {
      await tx.$executeRaw`UPDATE products SET stock_sold = GREATEST(stock_sold - 1, 0), updated_at = now() WHERE id = ${fresh.productId}::uuid`;
    }
    return { cancelled: true, refunded: refund.applied ? fresh.unitPrice : 0 };
  });
}
