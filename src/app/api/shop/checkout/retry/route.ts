import type { ShopCheckoutNext } from "@/lib/types";
import { retryPayment } from "@/server/checkout";

import { TOKEN_RE, json, readJson, shopClosed, siteOrigin, tooMany } from "../../_lib/guard";
import { loadOrderWithSync } from "../../_lib/order-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * "Försök betala igen" on the order page: a new payment for the same,
 * still-open order. If the order is no longer open the answer simply points
 * back at the order page, which says what happened.
 */
export async function POST(req: Request) {
  const limited = tooMany(req, "shop-retry", 10);
  if (limited) return limited;
  const closed = shopClosed();
  if (closed) return closed;

  const body = await readJson(req);
  const token = typeof body?.token === "string" ? body.token : "";
  if (!TOKEN_RE.test(token)) {
    return json({ error: "Ordern hittades inte.", code: "not_found" }, 404);
  }
  const method =
    typeof body?.paymentMethod === "string" && body.paymentMethod
      ? body.paymentMethod.slice(0, 40)
      : null;

  try {
    // Ask the provider about the current payment first. If the bank is
    // already processing it, a second payment could charge the customer
    // twice — so no new one is opened until that one has settled.
    const current = await loadOrderWithSync(token);
    if (!current) return json({ error: "Ordern hittades inte.", code: "not_found" }, 404);
    if (current.bundle.order.status === "pending" && current.paymentState === "in_progress") {
      return json(
        {
          error:
            "Betalningen behandlas redan hos din bank. Vänta en stund — sidan uppdateras när den är klar.",
          code: "in_progress",
        },
        409,
      );
    }

    const started = await retryPayment(token, { origin: siteOrigin(req), method });
    if (!started) return json({ error: "Ordern hittades inte.", code: "not_found" }, 404);
    if (started.next.kind === "client") {
      return json(
        { error: "Betalningen kunde inte startas just nu. Inget har dragits.", code: "error" },
        502,
      );
    }
    const next: ShopCheckoutNext = started.next;
    return json({ next, orderToken: started.order.publicToken });
  } catch (err) {
    console.error("[shop] nytt betalförsök misslyckades", err);
    return json(
      {
        error:
          "Betalningen kunde inte startas just nu. Inget har dragits — försök igen om en stund.",
        code: "error",
      },
      502,
    );
  }
}
