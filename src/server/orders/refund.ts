/**
 * Refund an order: reserve the amount → ask the payment provider → apply.
 * Each step is separate so a failure in the middle leaves a clear trace
 * (a "failed" refund row) instead of money that moved without a record.
 */
import "server-only";

import { getDb, type Db } from "../db/client";
import { providerById } from "../payments";
import { beginRefund, failRefund, finalizeRefund, RefundError } from "./transitions";

export async function refundOrder(
  input: {
    orderId: string;
    amountOre: number;
    reason?: string;
    restock: boolean;
    actor: string;
  },
  db: Db = getDb(),
): Promise<{ refundId: string }> {
  const { refundId, order } = await beginRefund(input, db);
  const provider = providerById(order.paymentProvider);
  if (!provider || !order.paymentRef) {
    await failRefund(refundId, "Ingen betalleverantör kopplad till ordern.", db);
    throw new RefundError(
      order.source === "import"
        ? "Den här ordern betalades i Shopify — återbetala den där."
        : "Ordern saknar betalningsreferens och kan inte återbetalas härifrån.",
    );
  }
  try {
    const { providerRef } = await provider.refund({
      ref: order.paymentRef,
      amountOre: input.amountOre,
      currency: order.currency,
      reason: input.reason,
      refundId,
      orderNumber: order.number,
    });
    await finalizeRefund({ refundId, providerRef }, db);
    return { refundId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await failRefund(refundId, message, db);
    throw new RefundError(`Återbetalningen gick inte igenom: ${message}`);
  }
}
