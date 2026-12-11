/**
 * Order state changes. Each one is a guarded UPDATE: the WHERE clause names
 * the state the order must be in, so running the same change twice — a
 * re-delivered webhook, a double-clicked button — does nothing the second
 * time. Side effects (label, e-mail) are queued in the same transaction.
 */
import "server-only";

import { and, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { getDb, type Db, type DbOrTx } from "../db/client";
import {
  customers,
  orderItems,
  orders,
  refunds,
  shipments,
  variants,
} from "../db/schema";
import { adjustStock, commitSale, release } from "../inventory";
import { enqueue } from "../jobs/queue";
import { formatOre } from "../money";
import { getSettings } from "../settings";
import { randomToken } from "../tokens";
import { addOrderEvent } from "./events";

type OrderRow = typeof orders.$inferSelect;

const PAID_STATES = ["paid", "partially_refunded", "refunded"] as const;

/* ------------------------------------------------------------------------ *
 * Cancel an unpaid order
 * ------------------------------------------------------------------------ */

/** pending → cancelled, and the held stock goes back. False if it was not pending. */
export async function cancelPendingOrder(
  db: DbOrTx,
  orderId: string,
  reason: string,
  actor = "system",
): Promise<boolean> {
  const run = async (tx: DbOrTx) => {
    const [row] = await tx
      .update(orders)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        reservationExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, orderId), eq(orders.status, "pending")))
      .returning({ id: orders.id });
    if (!row) return false;
    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    for (const item of items) {
      if (item.variantId) await release(tx, item.variantId, item.quantity);
    }
    await addOrderEvent(tx, orderId, "cancelled", reason, { actor });
    return true;
  };
  // Usable both standalone and inside a caller's transaction.
  return "rollback" in db ? run(db) : (db as Db).transaction(run);
}

/* ------------------------------------------------------------------------ *
 * Payment received
 * ------------------------------------------------------------------------ */

export type PaidInput = {
  orderId: string;
  provider: string;
  paymentRef: string;
  method?: string | null;
  amountOre: number;
  currency: string;
};

export type PaidResult =
  | { outcome: "not_found" }
  | { outcome: "already_paid"; order: OrderRow }
  | { outcome: "paid"; order: OrderRow; attention: string | null };

export async function markOrderPaid(
  input: PaidInput,
  db: Db = getDb(),
): Promise<PaidResult> {
  return db.transaction(async (tx) => {
    // Row lock: two deliveries of the same payment event queue up here, and
    // the second one sees status "paid" and stops.
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update");
    if (!order) return { outcome: "not_found" as const };
    if ((PAID_STATES as readonly string[]).includes(order.status)) {
      return { outcome: "already_paid" as const, order };
    }

    // "cancelled" here means the money arrived after the checkout hold ran
    // out. The customer has paid, so the order is honoured — its reservation
    // is gone, though, and stock has to be taken fresh.
    const hadReservation = order.status === "pending";
    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));

    const problems: string[] = [];
    for (const item of items) {
      if (!item.variantId) continue;
      const ok = await commitSale(tx, {
        variantId: item.variantId,
        quantity: item.quantity,
        orderId: order.id,
        reserved: hadReservation,
      });
      if (!ok) {
        problems.push(
          `Sålt utan lager: ${item.quantity} × ${item.sku ?? item.title}. Fyll på lagret eller återbetala.`,
        );
      }
    }
    if (input.amountOre !== order.totalOre || input.currency.toUpperCase() !== order.currency) {
      problems.push(
        `Betalt belopp ${formatOre(input.amountOre)} ${input.currency.toUpperCase()} stämmer inte med ordersumman ${formatOre(order.totalOre)}.`,
      );
    }
    // Paid after being cancelled, while the same customer has a newer order:
    // most likely they gave up on this attempt, started again, and have now
    // paid twice. A human decides which one to keep — no second parcel is
    // sent on its own.
    if (!hadReservation) {
      const [newer] = await tx
        .select({ number: orders.number })
        .from(orders)
        .where(
          and(
            eq(orders.email, order.email),
            ne(orders.id, order.id),
            gt(orders.createdAt, order.createdAt),
            inArray(orders.status, ["pending", "paid", "partially_refunded"]),
          ),
        )
        .limit(1);
      if (newer) {
        problems.push(
          `Betalningen kom in efter att kunden lagt en ny order (#${newer.number}). Kontrollera om kunden har betalat två gånger — återbetala i så fall den ena.`,
        );
      }
    }
    const attention = problems.length ? problems.join(" ") : null;

    const customerId = await upsertCustomerFromOrder(tx, order);

    const [paid] = await tx
      .update(orders)
      .set({
        status: "paid",
        paidAt: new Date(),
        cancelledAt: null,
        reservationExpiresAt: null,
        paymentProvider: input.provider,
        paymentRef: input.paymentRef,
        paymentMethod: input.method ?? null,
        customerId,
        attention,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id))
      .returning();

    await addOrderEvent(
      tx,
      order.id,
      "paid",
      `Betalning mottagen: ${formatOre(input.amountOre)}${input.method ? ` via ${input.method}` : ""}.`,
      { actor: input.provider, data: { paymentRef: input.paymentRef } },
    );
    if (!hadReservation) {
      await addOrderEvent(
        tx,
        order.id,
        "revived",
        "Betalningen kom efter att reservationen gått ut — ordern återaktiverades.",
      );
    }
    if (attention) {
      await addOrderEvent(tx, order.id, "attention", attention);
    }

    // To-do list, written in the same transaction as the payment. Booking is
    // skipped while something needs a human — a label for an order that may
    // be refunded is money thrown away.
    const now = Date.now();
    if (!attention) {
      await enqueue(tx, {
        type: "shipment.book",
        orderId: order.id,
        dedupeKey: `book:${order.id}`,
        runAfter: new Date(now),
      });
    }
    // The mails wait for the booking so they can include the tracking number;
    // the booking job releases them the moment it finishes. If it never does,
    // they go out on their own after two minutes — a customer always gets a
    // confirmation, with or without a label.
    const mailAt = new Date(attention ? now : now + 2 * 60_000);
    await enqueue(tx, {
      type: "email.order_confirmation",
      orderId: order.id,
      dedupeKey: `email:confirmation:${order.id}`,
      runAfter: mailAt,
    });
    await enqueue(tx, {
      type: "email.admin_new_order",
      orderId: order.id,
      dedupeKey: `email:admin-new:${order.id}`,
      runAfter: new Date(mailAt.getTime() + 1),
    });

    const day = new Date().toISOString().slice(0, 10);
    for (const item of items) {
      if (!item.variantId) continue;
      const [v] = await tx
        .select()
        .from(variants)
        .where(eq(variants.id, item.variantId));
      if (v && v.stockOnHand - v.stockReserved <= v.lowStockThreshold) {
        await enqueue(tx, {
          type: "alert.low_stock",
          payload: { variantId: v.id },
          dedupeKey: `low-stock:${v.id}:${day}`,
        });
      }
    }
    if (order.createAccount) {
      await enqueue(tx, {
        type: "email.account_welcome",
        orderId: order.id,
        payload: { customerId },
        dedupeKey: `email:account-welcome:${order.id}`,
      });
    }
    if (order.marketingOptIn) {
      await enqueue(tx, {
        type: "email.club_welcome",
        payload: { customerId },
        dedupeKey: `email:club-welcome:${customerId}`,
      });
    }
    return { outcome: "paid" as const, order: paid, attention };
  });
}

/** Create or update the customer record behind an order. Returns its id. */
export async function upsertCustomerFromOrder(
  tx: DbOrTx,
  order: OrderRow,
): Promise<string> {
  const now = new Date();
  const optIn = order.marketingOptIn;
  const [row] = await tx
    .insert(customers)
    .values({
      email: order.email,
      firstName: order.shipFirstName,
      lastName: order.shipLastName,
      phone: order.phone,
      unsubscribeToken: randomToken(18),
      source: "checkout",
      marketingConsent: optIn,
      consentAt: optIn ? now : null,
      consentSource: optIn ? "checkout" : null,
      clubMember: optIn,
      clubJoinedAt: optIn ? now : null,
    })
    .onConflictDoUpdate({
      target: customers.email,
      set: {
        firstName: order.shipFirstName,
        lastName: order.shipLastName,
        phone: order.phone,
        updatedAt: now,
        // A ticked box at checkout is a fresh, explicit opt-in — it may
        // re-subscribe. An unticked box never removes existing consent.
        ...(optIn
          ? {
              marketingConsent: true,
              consentAt: now,
              consentSource: "checkout",
              unsubscribedAt: null,
              clubMember: true,
              clubJoinedAt: sql`COALESCE(${customers.clubJoinedAt}, ${now.toISOString()}::timestamptz)`,
            }
          : {}),
      },
    })
    .returning({ id: customers.id });
  return row.id;
}

/* ------------------------------------------------------------------------ *
 * Fulfilment
 * ------------------------------------------------------------------------ */

const SHIPPABLE = ["paid", "partially_refunded"] as const;

/** The parcel has left: sets "shipped" and queues the on-its-way mail. */
export async function markShipped(
  input: { orderId: string; actor?: string; note?: string },
  db: Db = getDb(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(orders)
      .set({ fulfillmentStatus: "shipped", shippedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(orders.id, input.orderId),
          inArray(orders.status, [...SHIPPABLE]),
          inArray(orders.fulfillmentStatus, ["unfulfilled", "label_created"]),
        ),
      )
      .returning({ id: orders.id });
    if (!row) return false;
    await addOrderEvent(tx, input.orderId, "shipped", input.note ?? "Markerad som skickad.", {
      actor: input.actor ?? "system",
    });
    await enqueue(tx, {
      type: "email.shipped",
      orderId: input.orderId,
      dedupeKey: `email:shipped:${input.orderId}`,
    });
    return true;
  });
}

/** The parcel arrived: sets "delivered" and schedules the review request. */
export async function markDelivered(
  input: { orderId: string; actor?: string; note?: string },
  db: Db = getDb(),
): Promise<boolean> {
  const settings = await getSettings(db);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(orders)
      .set({
        fulfillmentStatus: "delivered",
        deliveredAt: new Date(),
        shippedAt: sql`COALESCE(${orders.shippedAt}, now())`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(orders.id, input.orderId),
          inArray(orders.status, [...SHIPPABLE]),
          inArray(orders.fulfillmentStatus, ["unfulfilled", "label_created", "shipped"]),
        ),
      )
      .returning({ id: orders.id });
    if (!row) return false;
    await addOrderEvent(tx, input.orderId, "delivered", input.note ?? "Levererad.", {
      actor: input.actor ?? "system",
    });
    await enqueue(tx, {
      type: "email.review_request",
      orderId: input.orderId,
      dedupeKey: `email:review:${input.orderId}`,
      runAfter: new Date(Date.now() + settings.reviewRequestDelayDays * 86_400_000),
    });
    return true;
  });
}

/* ------------------------------------------------------------------------ *
 * Refunds
 * ------------------------------------------------------------------------ */

export class RefundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefundError";
  }
}

/**
 * Step 1 of a refund: reserve the amount on the order by writing a pending
 * refund row. Done before the payment provider is called, so two people
 * clicking "refund" at once cannot together refund more than was paid.
 */
export async function beginRefund(
  input: {
    orderId: string;
    amountOre: number;
    reason?: string;
    restock: boolean;
    actor: string;
  },
  db: Db = getDb(),
): Promise<{ refundId: string; order: OrderRow }> {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .for("update");
    if (!order) throw new RefundError("Ordern finns inte.");
    if (!["paid", "partially_refunded"].includes(order.status))
      throw new RefundError("Ordern är inte betald eller redan helt återbetald.");
    const [{ pendingOre }] = await tx
      .select({
        pendingOre: sql<number>`COALESCE(SUM(${refunds.amountOre}), 0)::int`,
      })
      .from(refunds)
      .where(and(eq(refunds.orderId, order.id), eq(refunds.status, "pending")));
    const remaining = order.totalOre - order.refundedOre - pendingOre;
    if (!Number.isInteger(input.amountOre) || input.amountOre <= 0)
      throw new RefundError("Ange ett belopp större än noll.");
    if (input.amountOre > remaining)
      throw new RefundError(
        `Max ${formatOre(remaining)} kan återbetalas på den här ordern.`,
      );
    const [refund] = await tx
      .insert(refunds)
      .values({
        orderId: order.id,
        amountOre: input.amountOre,
        reason: input.reason ?? null,
        restocked: input.restock,
        actor: input.actor,
      })
      .returning({ id: refunds.id });
    return { refundId: refund.id, order };
  });
}

/**
 * Step 2: the provider confirmed. Applies the refund to the order exactly
 * once — whoever arrives first (our own call or the provider's webhook)
 * flips the row from pending, and the other finds nothing to do.
 */
export async function finalizeRefund(
  input: { refundId: string; providerRef: string | null },
  db: Db = getDb(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [refund] = await tx
      .update(refunds)
      .set({ status: "succeeded", providerRef: input.providerRef })
      .where(and(eq(refunds.id, input.refundId), eq(refunds.status, "pending")))
      .returning();
    if (!refund) return false;
    await applyRefund(tx, refund);
    return true;
  });
}

export async function failRefund(
  refundId: string,
  error: string,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db
    .update(refunds)
    .set({ status: "failed", error: error.slice(0, 1000) })
    .where(and(eq(refunds.id, refundId), eq(refunds.status, "pending")));
}

/**
 * A refund made outside the admin (directly in the payment provider's
 * dashboard). Recorded so the order and the books still agree.
 */
export async function recordExternalRefund(
  input: { orderId: string; providerRef: string; amountOre: number; reason?: string },
  db: Db = getDb(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [refund] = await tx
      .insert(refunds)
      .values({
        orderId: input.orderId,
        amountOre: input.amountOre,
        reason: input.reason ?? "Återbetald direkt hos betalleverantören",
        status: "succeeded",
        providerRef: input.providerRef,
        actor: "provider",
      })
      .onConflictDoNothing({ target: refunds.providerRef })
      .returning();
    if (!refund) return false;
    await applyRefund(tx, refund);
    return true;
  });
}

async function applyRefund(
  tx: DbOrTx,
  refund: typeof refunds.$inferSelect,
): Promise<void> {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, refund.orderId))
    .for("update");
  if (!order) return;
  const refundedOre = Math.min(order.refundedOre + refund.amountOre, order.totalOre);
  const full = refundedOre >= order.totalOre;
  await tx
    .update(orders)
    .set({
      refundedOre,
      status: full ? "refunded" : "partially_refunded",
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));

  if (refund.restocked) {
    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    for (const item of items) {
      if (!item.variantId) continue;
      await adjustStock(tx, {
        variantId: item.variantId,
        delta: item.quantity,
        reason: "refund_restock",
        orderId: order.id,
        actor: refund.actor,
        note: `Återförd vid återbetalning av order #${order.number}`,
      });
    }
  }

  // A full refund before the parcel left: the label must not be used.
  if (full && ["unfulfilled", "label_created"].includes(order.fulfillmentStatus)) {
    const voided = await tx
      .update(shipments)
      .set({ status: "voided", updatedAt: new Date() })
      .where(
        and(
          eq(shipments.orderId, order.id),
          inArray(shipments.status, ["pending", "awaiting_manual", "booked", "failed"]),
        ),
      )
      .returning({ tracking: shipments.trackingNumber });
    if (voided.some((v) => v.tracking)) {
      await addOrderEvent(
        tx,
        order.id,
        "label_voided",
        `Fraktsedel ${voided.map((v) => v.tracking).filter(Boolean).join(", ")} ska inte användas — makulera den i PostNord Portal så den inte faktureras.`,
      );
    }
  }

  await addOrderEvent(
    tx,
    order.id,
    "refunded",
    `Återbetalt ${formatOre(refund.amountOre)}${refund.reason ? ` — ${refund.reason}` : ""}${refund.restocked ? " (varorna återförda till lager)" : ""}.`,
    { actor: refund.actor, data: { refundId: refund.id } },
  );
  await enqueue(tx, {
    type: "email.refund",
    orderId: order.id,
    payload: { refundId: refund.id },
    dedupeKey: `email:refund:${refund.id}`,
  });
}

/* ------------------------------------------------------------------------ *
 * Housekeeping
 * ------------------------------------------------------------------------ */

/** Unpaid orders whose stock hold has run out. The sweeper decides their fate. */
export async function findExpiredPending(db: DbOrTx = getDb()): Promise<OrderRow[]> {
  return db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.status, "pending"),
        or(
          lt(orders.reservationExpiresAt, new Date()),
          isNull(orders.reservationExpiresAt),
        ),
      ),
    )
    .limit(50);
}

/** Give a still-in-flight payment more time before the hold is released. */
export async function extendReservation(
  orderId: string,
  minutes: number,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db
    .update(orders)
    .set({ reservationExpiresAt: new Date(Date.now() + minutes * 60_000) })
    .where(and(eq(orders.id, orderId), eq(orders.status, "pending")));
}

export async function setAttention(
  orderId: string,
  attention: string | null,
  db: DbOrTx = getDb(),
): Promise<void> {
  await db
    .update(orders)
    .set({ attention, updatedAt: new Date() })
    .where(eq(orders.id, orderId));
}
