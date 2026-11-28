import type { ShopOrderStatusResponse } from "@/lib/types";
import { publicStatus } from "@/server/orders/queries";

import { TOKEN_RE, json, shopClosed, tooMany } from "../../_lib/guard";
import { loadOrderWithSync } from "../../_lib/order-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Order status for the customer's order page. Polled while a payment is
 * being confirmed; answers only with what a customer may see.
 */
export async function GET(req: Request, { params }: { params: { token: string } }) {
  // The page polls every 3 seconds — leave headroom for a couple of tabs.
  const limited = tooMany(req, "shop-order-status", 90);
  if (limited) return limited;
  // An order page must keep working even if the payment setup changes later.
  const closed = shopClosed({ needsPayment: false });
  if (closed) return closed;

  if (!TOKEN_RE.test(params.token)) {
    return json({ error: "Ordern hittades inte.", code: "not_found" }, 404);
  }
  try {
    const loaded = await loadOrderWithSync(params.token);
    if (!loaded) return json({ error: "Ordern hittades inte.", code: "not_found" }, 404);
    const response: ShopOrderStatusResponse = {
      ...publicStatus(loaded.bundle),
      paymentState: loaded.paymentState,
    };
    return json(response);
  } catch (err) {
    console.error("[shop] orderstatus misslyckades", err);
    return json({ error: "Kunde inte hämta orderstatus just nu.", code: "error" }, 502);
  }
}
