import { isReleased } from "@/lib/site";
import type { ShopCheckoutNext } from "@/lib/types";
import { startCheckout } from "@/server/checkout";
import { withDbRetry } from "@/server/db/retry";
import { CheckoutFailed } from "@/server/orders/create";

import { json, readJson, shopClosed, siteOrigin, tooMany } from "../_lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Creating the payment is a call to the provider — give it room. */
export const maxDuration = 30;

/**
 * "Betala": validates the checkout, creates the order (stock reserved),
 * opens a payment and answers with where the browser goes next.
 */
export async function POST(req: Request) {
  const limited = tooMany(req, "shop-checkout", 10);
  if (limited) return limited;
  const closed = shopClosed();
  if (closed) return closed;
  if (!isReleased()) {
    return json(
      { error: "Kassan har inte öppnat ännu.", code: "not_released" },
      403,
    );
  }

  const body = await readJson(req);
  if (!body) {
    return json({ error: "Kontrollera uppgifterna i kassan.", code: "invalid" }, 400);
  }

  try {
    // Safe to repeat: the same checkoutKey returns the same order and payment.
    const started = await withDbRetry(
      () => startCheckout(body, { origin: siteOrigin(req) }),
      { label: "checkout" },
    );
    if (started.next.kind === "client") {
      // No provider in use finishes the payment inside the page.
      console.error("[shop] betalleverantören svarade med ett flöde kassan inte stöder");
      return json(
        { error: "Betalningen kunde inte startas just nu. Inget har dragits.", code: "error" },
        502,
      );
    }
    const next: ShopCheckoutNext = started.next;
    return json({ next, orderToken: started.order.publicToken });
  } catch (err) {
    if (err instanceof CheckoutFailed) {
      const d = err.detail;
      const conflict = d.code === "out_of_stock" || d.code === "unavailable";
      return json(
        {
          error: d.message,
          code: d.code,
          issues: "issues" in d ? d.issues : undefined,
          variantIds: "variantIds" in d ? d.variantIds : undefined,
        },
        conflict ? 409 : 400,
      );
    }
    console.error("[shop] checkout misslyckades", err);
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
