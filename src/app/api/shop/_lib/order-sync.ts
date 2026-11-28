/**
 * Load an order by its public token and, if it is still waiting for payment,
 * ask the payment provider for the truth first.
 *
 * Used by both the order page and its status route. It is what makes the
 * page right when the customer comes back from paying before the provider's
 * own notification has reached us.
 */
import "server-only";

import type { ShopPaymentState } from "@/lib/types";
import { runDueJobs } from "@/server/jobs/runner";
import { getOrderByToken, type OrderBundle } from "@/server/orders/queries";
import { providerById } from "@/server/payments";
import { syncPayment } from "@/server/payments/sync";

export async function loadOrderWithSync(
  token: string,
): Promise<{ bundle: OrderBundle; paymentState: ShopPaymentState | null } | null> {
  let bundle = await getOrderByToken(token);
  if (!bundle) return null;

  let paymentState: ShopPaymentState | null = null;
  const { order } = bundle;
  if (order.status === "pending" && order.paymentRef) {
    try {
      const provider = providerById(order.paymentProvider);
      if (provider) {
        const result = await syncPayment(order.paymentRef, { provider });
        paymentState = result.info.state;
        if (result.outcome === "paid") {
          // Label + confirmation mail right away, not at the next sweep.
          await runDueJobs({ orderId: order.id, budgetMs: 8000 });
        }
        bundle = (await getOrderByToken(token)) ?? bundle;
      }
    } catch (err) {
      // The provider being slow must not break the customer's order page —
      // the webhook and the scheduled sweep will still settle the order.
      console.error(`[shop] kunde inte stämma av betalning för order ${order.number}`, err);
    }
  }
  return { bundle, paymentState };
}
