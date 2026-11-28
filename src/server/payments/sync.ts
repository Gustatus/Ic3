/**
 * Bring an order in line with what the payment provider says.
 *
 * This is the single path every payment signal goes through — the provider's
 * webhook, the customer landing back on the site, and the periodic sweep that
 * catches anything the first two missed. It never trusts the caller: it asks
 * the provider for the payment's real status and acts on that. Calling it ten
 * times for the same payment has the same effect as calling it once.
 */
import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb, type Db } from "../db/client";
import { orderEvents, orders } from "../db/schema";
import { addOrderEvent } from "../orders/events";
import {
  cancelPendingOrder,
  extendReservation,
  findExpiredPending,
  markOrderPaid,
} from "../orders/transitions";
import { getPaymentProvider, providerById } from "./index";
import type { PaymentInfo, PaymentProvider } from "./types";

export type SyncOutcome =
  | "paid"
  | "already_paid"
  | "waiting"
  | "payment_failed"
  | "unknown_order";

export async function syncPayment(
  ref: string,
  opts: { provider?: PaymentProvider; db?: Db } = {},
): Promise<{ outcome: SyncOutcome; orderId: string | null; info: PaymentInfo }> {
  const db = opts.db ?? getDb();
  const provider = opts.provider ?? getPaymentProvider();
  const info = await provider.fetch(ref);

  // Prefer the order id the provider echoes back from our own metadata; fall
  // back to the reference we stored when the payment was created.
  let order = info.orderId
    ? await db.query.orders.findFirst({ where: eq(orders.id, info.orderId) })
    : undefined;
  order ??= await db.query.orders.findFirst({ where: eq(orders.paymentRef, ref) });
  if (!order) {
    console.error(`[payments] ${provider.id} ${ref}: ingen order hittades`);
    return { outcome: "unknown_order", orderId: null, info };
  }

  if (info.state === "paid") {
    const result = await markOrderPaid(
      {
        orderId: order.id,
        provider: provider.id,
        paymentRef: ref,
        method: info.method,
        amountOre: info.amountOre,
        currency: info.currency,
      },
      db,
    );
    return {
      outcome: result.outcome === "paid" ? "paid" : "already_paid",
      orderId: order.id,
      info,
    };
  }

  if (info.state === "failed" || info.state === "cancelled" || info.state === "expired") {
    // The order stays open until its stock hold runs out, so the customer can
    // simply try again. Note it once on the timeline.
    if (order.status === "pending" && order.paymentRef === ref) {
      const [last] = await db
        .select()
        .from(orderEvents)
        .where(and(eq(orderEvents.orderId, order.id), eq(orderEvents.type, "payment_failed")))
        .orderBy(desc(orderEvents.createdAt))
        .limit(1);
      const seen = (last?.data as { ref?: string } | null)?.ref === ref;
      if (!seen) {
        const text =
          info.state === "cancelled"
            ? "Kunden avbröt betalningen."
            : info.state === "expired"
              ? "Betalningen hann gå ut innan den slutfördes."
              : "Betalningen misslyckades.";
        await addOrderEvent(db, order.id, "payment_failed", text, {
          actor: provider.id,
          data: { ref, state: info.state },
        });
      }
    }
    return { outcome: "payment_failed", orderId: order.id, info };
  }

  return { outcome: "waiting", orderId: order.id, info };
}

/**
 * Sweep unpaid orders whose stock hold has run out. For each one the provider
 * is asked first — this is what rescues an order whose "paid" notification
 * never reached us.
 */
export async function expireStaleOrders(
  db: Db = getDb(),
): Promise<{ cancelled: number; rescued: number; extended: number }> {
  const stale = await findExpiredPending(db);
  let cancelled = 0;
  let rescued = 0;
  let extended = 0;

  for (const order of stale) {
    try {
      const provider = order.paymentRef ? providerById(order.paymentProvider) : null;
      if (!order.paymentRef || !provider) {
        if (await cancelPendingOrder(db, order.id, "Kassan övergavs — reservationen gick ut."))
          cancelled += 1;
        continue;
      }
      const { outcome, info } = await syncPayment(order.paymentRef, { provider, db });
      if (outcome === "paid" || outcome === "already_paid") {
        rescued += 1;
        continue;
      }
      if (info.state === "in_progress") {
        await extendReservation(order.id, 15, db);
        extended += 1;
        continue;
      }
      if (info.state === "open") {
        const result = await provider.cancel(order.paymentRef);
        if (result === "already_paid") {
          await syncPayment(order.paymentRef, { provider, db });
          rescued += 1;
          continue;
        }
        if (result === "in_progress") {
          await extendReservation(order.id, 15, db);
          extended += 1;
          continue;
        }
      }
      if (await cancelPendingOrder(db, order.id, "Ingen betalning kom in — reservationen gick ut."))
        cancelled += 1;
    } catch (err) {
      // One provider hiccup must not stop the sweep; the order is retried next run.
      console.error(`[payments] kunde inte städa order ${order.number}`, err);
    }
  }
  return { cancelled, rescued, extended };
}
