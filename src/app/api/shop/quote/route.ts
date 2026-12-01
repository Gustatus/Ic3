import { waitUntil } from "@vercel/functions";

import { quoteCart } from "@/server/checkout";
import { maybeTick } from "@/server/tick";
import { getPaymentProvider } from "@/server/payments";
import type { ShopPaymentOption, ShopQuote } from "@/lib/types";

import { clientKey } from "@/lib/rate-limit";
import { isThrottled, throttle } from "@/server/throttle";

import { json, readJson, shopClosed, tooMany } from "../_lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Prices the cart from the database. The browser sends only "which variant,
 * how many" — names, prices, stock and totals in the answer are what the
 * customer will actually be charged.
 */
export async function POST(req: Request) {
  const limited = tooMany(req, "shop-quote", 60);
  if (limited) return limited;
  const closed = shopClosed();
  if (closed) return closed;

  const body = await readJson(req);
  const rawLines = Array.isArray(body?.lines) ? body.lines.slice(0, 50) : [];
  const lines = rawLines
    .filter(
      (l): l is { variantId: string; quantity: number } =>
        !!l &&
        typeof l === "object" &&
        typeof (l as { variantId?: unknown }).variantId === "string" &&
        typeof (l as { quantity?: unknown }).quantity === "number",
    )
    .map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
  const shippingMethod =
    typeof body?.shippingMethod === "string" ? body.shippingMethod.slice(0, 60) : null;

  const discountCode =
    typeof body?.discountCode === "string" && body.discountCode.trim()
      ? body.discountCode.slice(0, 40)
      : null;
  // Guessing codes is the one thing this route can be abused for. Only wrong
  // codes are counted — a customer with a valid code can re-price the cart as
  // often as they like — and while blocked, no code is looked up at all.
  const guessKey = clientKey(req, "shop-discount-miss");
  const GUESS_LIMIT = 8;
  const blocked = discountCode ? await isThrottled(guessKey, GUESS_LIMIT) : false;

  try {
    const quote = await quoteCart(
      lines,
      shippingMethod,
      undefined,
      blocked ? null : discountCode,
    );
    if (blocked && discountCode) {
      quote.discount = {
        code: discountCode.trim().toUpperCase().slice(0, 32),
        applied: false,
        label: null,
        message: "För många försök med rabattkod. Vänta en stund och försök igen.",
      };
    } else if (quote.discount && !quote.discount.applied) {
      await throttle(guessKey, GUESS_LIMIT, 15 * 60_000);
    }
    // A customer in the checkout is a good moment to release stock held by
    // abandoned checkouts — runs in the background, at most every ten minutes.
    waitUntil(maybeTick("kassa"));
    // A line that was not even well-formed counts as "removed" too.
    if (lines.length < rawLines.length && !quote.notices.length) {
      quote.notices.push("En vara i korgen säljs inte längre och har tagits bort.");
    }
    let paymentMethods: ShopPaymentOption[] = [];
    if (quote.lines.length) {
      try {
        paymentMethods = await getPaymentProvider().listMethods(quote.totals.totalOre);
      } catch (err) {
        // Empty is valid: the method is then chosen on the provider's page.
        console.error("[shop] kunde inte hämta betalsätt", err);
      }
    }
    const response: ShopQuote = { ...quote, paymentMethods };
    return json(response);
  } catch (err) {
    console.error("[shop] quote misslyckades", err);
    return json(
      { error: "Kunde inte räkna om korgen just nu. Försök igen om en stund.", code: "error" },
      502,
    );
  }
}
