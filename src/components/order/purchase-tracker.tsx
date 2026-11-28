"use client";

import { useEffect } from "react";

import { trackEvent } from "@/components/analytics";
import { useCart } from "@/components/cart/cart-provider";
import {
  ATTEMPT_KEY,
  FORM_KEY,
  readSession,
  removeSession,
  writeSession,
  type Attempt,
  type StoredForm,
} from "@/components/checkout/storage";

type Props = {
  token: string;
  orderNumber: number;
  totalOre: number;
  vatOre: number;
  shippingOre: number;
  items: { id: string; name: string; variant: string | null; priceOre: number; quantity: number }[];
};

/**
 * Runs once when a customer lands on their paid order straight from the
 * checkout: empties the cart and reports the purchase to analytics.
 *
 * "Straight from the checkout" is the point — the same page is also opened
 * days later from the confirmation mail, and then it must neither empty a new
 * cart nor count the sale a second time. The checkout attempt kept in this
 * tab's sessionStorage is what tells the two apart.
 */
export function PurchaseTracker(props: Props) {
  const { hydrated, clear } = useCart();
  const { token, orderNumber, totalOre, vatOre, shippingOre, items } = props;

  useEffect(() => {
    // Wait until the cart has been read from storage — clearing earlier
    // would be overwritten by that read.
    if (!hydrated) return;
    const attempt = readSession<Attempt>(ATTEMPT_KEY);
    if (!attempt || attempt.orderToken !== token) return;

    clear();
    removeSession(ATTEMPT_KEY);
    const form = readSession<StoredForm>(FORM_KEY);
    if (form) writeSession(FORM_KEY, { ...form, customerNote: "" });

    const flag = `ic3.purchase.${token}`;
    if (readSession<boolean>(flag)) return;
    writeSession(flag, true);
    trackEvent("purchase", {
      transaction_id: String(orderNumber),
      currency: "SEK",
      value: totalOre / 100,
      tax: vatOre / 100,
      shipping: shippingOre / 100,
      items: items.map((i) => ({
        item_id: i.id,
        item_name: i.name,
        item_variant: i.variant ?? undefined,
        price: i.priceOre / 100,
        quantity: i.quantity,
      })),
    });
    // The order data cannot change while this page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, token]);

  return null;
}
