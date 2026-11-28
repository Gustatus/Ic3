/**
 * Stock.
 *
 * Two numbers per variant: what is physically on the shelf (stock_on_hand)
 * and what unpaid checkouts are holding (stock_reserved). A customer can buy
 * only what is on hand and not held by someone else.
 *
 * Every change is a single conditional UPDATE — the WHERE clause is the
 * check, so two people buying the last cap at the same instant cannot both
 * succeed. No "read, decide, write".
 */
import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";

import type { DbOrTx } from "./db/client";
import { stockMovements, variants } from "./db/schema";

/** Hold units for an unpaid checkout. False = not enough available. */
export async function reserve(
  db: DbOrTx,
  variantId: string,
  quantity: number,
): Promise<boolean> {
  const rows = await db
    .update(variants)
    .set({
      stockReserved: sql`${variants.stockReserved} + ${quantity}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(variants.id, variantId),
        eq(variants.active, true),
        sql`${variants.stockOnHand} - ${variants.stockReserved} >= ${quantity}`,
      ),
    )
    .returning({ id: variants.id });
  return rows.length === 1;
}

/** Give held units back (checkout abandoned, failed or expired). */
export async function release(
  db: DbOrTx,
  variantId: string,
  quantity: number,
): Promise<void> {
  await db
    .update(variants)
    .set({
      stockReserved: sql`GREATEST(${variants.stockReserved} - ${quantity}, 0)`,
      updatedAt: new Date(),
    })
    .where(eq(variants.id, variantId));
}

/**
 * The sale is real: take units off the shelf. `reserved` says whether this
 * order still holds a reservation (normal case) or lost it (paid after the
 * hold expired). Returns false if the shelf does not have the units — the
 * caller then flags the order instead of going negative.
 */
export async function commitSale(
  db: DbOrTx,
  input: { variantId: string; quantity: number; orderId: string; reserved: boolean },
): Promise<boolean> {
  const { variantId, quantity, orderId, reserved } = input;
  const rows = await db
    .update(variants)
    .set({
      stockOnHand: sql`${variants.stockOnHand} - ${quantity}`,
      stockReserved: reserved
        ? sql`GREATEST(${variants.stockReserved} - ${quantity}, 0)`
        : variants.stockReserved,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(variants.id, variantId),
        reserved
          ? gte(variants.stockOnHand, quantity)
          : // Without a reservation we may only take what nobody else holds.
            sql`${variants.stockOnHand} - ${variants.stockReserved} >= ${quantity}`,
      ),
    )
    .returning({ balance: variants.stockOnHand });
  if (rows.length !== 1) return false;
  await db.insert(stockMovements).values({
    variantId,
    delta: -quantity,
    balanceAfter: rows[0].balance,
    reason: "sale",
    orderId,
  });
  return true;
}

export type AdjustReason = "refund_restock" | "restock" | "adjustment" | "import";

/** Manual change (delivery arrived, count corrected, return put back). */
export async function adjustStock(
  db: DbOrTx,
  input: {
    variantId: string;
    delta: number;
    reason: AdjustReason;
    note?: string;
    actor?: string;
    orderId?: string;
  },
): Promise<{ ok: true; balance: number } | { ok: false }> {
  const rows = await db
    .update(variants)
    .set({
      stockOnHand: sql`${variants.stockOnHand} + ${input.delta}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(variants.id, input.variantId),
        // Never below what is already promised to unpaid checkouts, never < 0.
        sql`${variants.stockOnHand} + ${input.delta} >= ${variants.stockReserved}`,
      ),
    )
    .returning({ balance: variants.stockOnHand });
  if (rows.length !== 1) return { ok: false };
  await db.insert(stockMovements).values({
    variantId: input.variantId,
    delta: input.delta,
    balanceAfter: rows[0].balance,
    reason: input.reason,
    note: input.note,
    actor: input.actor ?? "system",
    orderId: input.orderId,
  });
  return { ok: true, balance: rows[0].balance };
}
