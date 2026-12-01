/**
 * The checkout in one call: validate → create the order (stock reserved) →
 * open a payment with the provider → tell the browser where to go.
 *
 * If the provider cannot open a payment, the order is cancelled again and its
 * stock released — a customer never ends up with a held order they cannot pay.
 */
import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb, type Db } from "./db/client";
import { checkDiscount } from "./discounts";
import { orderItems, orders, products, variants } from "./db/schema";
import {
  MAX_QTY_PER_LINE,
  checkoutSchema,
  computeTotals,
  createOrder,
  type OrderRow,
  type Totals,
} from "./orders/create";
import { discountLabel } from "./orders/discount-math";
import { addOrderEvent } from "./orders/events";
import { cancelPendingOrder } from "./orders/transitions";
import { getPaymentProvider, providerById } from "./payments";
import { syncPayment } from "./payments/sync";
import type { CreatePaymentResult } from "./payments/types";
import { getSettings, type ShippingMethod } from "./settings";

export type CheckoutStart = {
  order: OrderRow;
  /** Where the browser goes next. */
  next: CreatePaymentResult["next"] | { kind: "done"; url: string };
};

/**
 * Before a second payment is opened for an order, look at the first one.
 *
 * Without this, a customer who has approved in Swish but whose bank has not
 * answered yet could click "Betala" again, get a second payment, and be
 * charged twice for one order.
 *
 *   paid        → the order is paid; nothing more to open.
 *   in_progress → money is moving; wait for it, never open another.
 *   open        → nobody has paid it; send the customer back to the same one.
 *   otherwise   → dead payment; a new one may be opened.
 */
async function existingPayment(
  db: Db,
  order: OrderRow,
  method: string | null,
): Promise<
  | { kind: "none" }
  | { kind: "settled" }
  | { kind: "resume"; ref: string; url: string }
> {
  if (!order.paymentRef) return { kind: "none" };
  const provider = providerById(order.paymentProvider);
  if (!provider) return { kind: "none" };
  const info = await provider.fetch(order.paymentRef);
  if (info.state === "paid") {
    await syncPayment(order.paymentRef, { provider, db });
    return { kind: "settled" };
  }
  if (info.state === "in_progress") return { kind: "settled" };
  if (info.state === "open") {
    if (info.checkoutUrl && (!method || !info.method || info.method === method)) {
      return { kind: "resume", ref: order.paymentRef, url: info.checkoutUrl };
    }
    // The customer picked another method: close the old payment first. If it
    // cannot be closed and is paid later anyway, the late-payment path in
    // markOrderPaid still accounts for it.
    const result = await provider.cancel(order.paymentRef);
    if (result === "already_paid") {
      await syncPayment(order.paymentRef, { provider, db });
      return { kind: "settled" };
    }
    if (result === "in_progress") return { kind: "settled" };
  }
  return { kind: "none" };
}

export async function startCheckout(
  raw: unknown,
  opts: { origin: string; db?: Db },
): Promise<CheckoutStart> {
  const db = opts.db ?? getDb();
  const origin = opts.origin.replace(/\/$/, "");
  const { order, items, superseded } = await createOrder(raw, db);
  const orderUrl = `${origin}/order/${order.publicToken}`;

  // The same checkout was submitted again after it had already been paid.
  if (order.status !== "pending") {
    return { order, next: { kind: "done", url: orderUrl } };
  }

  const provider = getPaymentProvider();
  const method = checkoutSchema.shape.paymentMethod.safeParse(
    (raw as { paymentMethod?: unknown } | null)?.paymentMethod,
  );
  const chosen = method.success ? (method.data ?? null) : null;

  // Same checkout sent again (double click, back button, second tab).
  const previous = await existingPayment(db, order, chosen);
  if (previous.kind === "settled") {
    return { order, next: { kind: "done", url: orderUrl } };
  }
  if (previous.kind === "resume") {
    return { order, next: { kind: "redirect", url: previous.url } };
  }

  if (superseded) {
    // Best effort: stop the abandoned attempt from being paid later. If this
    // fails and it IS paid later, the late-payment path still honours it.
    const old = providerById(superseded.provider);
    await old?.cancel(superseded.ref).catch(() => undefined);
  }

  let created: CreatePaymentResult;
  try {
    created = await provider.create({
      order,
      items,
      method: chosen,
      returnUrl: orderUrl,
      cancelUrl: `${origin}/kassa?avbruten=1`,
      webhookUrl: `${origin}/api/webhooks/payments/${provider.id}`,
    });
  } catch (err) {
    await cancelPendingOrder(db, order.id, "Betalningen kunde inte startas.");
    throw err;
  }

  const settings = await getSettings(db);
  const [updated] = await db
    .update(orders)
    .set({
      paymentProvider: provider.id,
      paymentRef: created.ref,
      // A fresh attempt gets a fresh hold on the stock.
      reservationExpiresAt: new Date(Date.now() + settings.reservationMinutes * 60_000),
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, order.id), eq(orders.status, "pending")))
    .returning();
  await addOrderEvent(db, order.id, "payment_started", "Kunden skickad till betalning.", {
    actor: provider.id,
    data: { ref: created.ref },
  });

  return { order: updated ?? order, next: created.next };
}

/* ------------------------------------------------------------------------ *
 * Cart quote — what the checkout page shows before the customer pays
 * ------------------------------------------------------------------------ */

export type QuoteLine = {
  variantId: string;
  productHandle: string;
  title: string;
  variantTitle: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceOre: number;
  lineTotalOre: number;
  /** Units that can be bought right now. */
  available: number;
};

export type Quote = {
  lines: QuoteLine[];
  /** Lines that were dropped or reduced, in words the customer can read. */
  notices: string[];
  shippingMethods: Pick<ShippingMethod, "code" | "label" | "description" | "priceOre">[];
  shippingMethod: string | null;
  totals: Totals;
  vatRegistered: boolean;
  /** Set when a code was sent: either applied, or the reason it was not. */
  discount: { code: string; applied: boolean; label: string | null; message: string | null } | null;
};

/**
 * Prices the cart from the database. The browser's cart is only a list of
 * "variant + quantity"; everything a customer sees in the checkout summary —
 * names, prices, totals — comes from here, and is what they will be charged.
 */
export async function quoteCart(
  rawLines: { variantId: string; quantity: number }[],
  shippingMethodCode: string | null,
  db: Db = getDb(),
  discountCode: string | null = null,
): Promise<Quote> {
  const settings = await getSettings(db);
  const methods = settings.shippingMethods.filter((m) => m.active);
  const method = methods.find((m) => m.code === shippingMethodCode) ?? methods[0] ?? null;

  const wanted = new Map<string, number>();
  for (const l of rawLines) {
    if (!/^[0-9a-f-]{36}$/i.test(l.variantId)) continue;
    const q = Math.floor(Number(l.quantity));
    if (!(q > 0)) continue;
    wanted.set(l.variantId, (wanted.get(l.variantId) ?? 0) + q);
  }
  const ids = [...wanted.keys()];
  const rows = ids.length
    ? await db
        .select({ variant: variants, product: products })
        .from(variants)
        .innerJoin(products, eq(variants.productId, products.id))
        .where(
          and(
            inArray(variants.id, ids),
            eq(variants.active, true),
            eq(products.status, "active"),
          ),
        )
    : [];

  const notices: string[] = [];
  if (rows.length < ids.length || ids.length < rawLines.length) {
    notices.push("En vara i korgen säljs inte längre och har tagits bort.");
  }
  const lines: QuoteLine[] = [];
  for (const { variant, product } of rows) {
    const available = Math.max(variant.stockOnHand - variant.stockReserved, 0);
    let quantity = Math.min(wanted.get(variant.id)!, MAX_QTY_PER_LINE);
    if (available <= 0) {
      notices.push(`${product.title} är slut i lager och har tagits bort.`);
      continue;
    }
    if (quantity > available) {
      notices.push(`Bara ${available} st kvar av ${product.title} — antalet har justerats.`);
      quantity = available;
    }
    lines.push({
      variantId: variant.id,
      productHandle: product.handle,
      title: product.title,
      variantTitle: variant.title,
      imageUrl: product.images[0]?.url ?? null,
      quantity,
      unitPriceOre: variant.priceOre,
      lineTotalOre: variant.priceOre * quantity,
      available,
    });
  }
  const vatByVariant = new Map(rows.map((r) => [r.variant.id, r.product.vatRateBp]));
  const priced = lines.map((l) => ({
    unitPriceOre: l.unitPriceOre,
    quantity: l.quantity,
    vatRateBp: vatByVariant.get(l.variantId) ?? 2500,
  }));
  const shippingPrice = lines.length ? (method?.priceOre ?? 0) : 0;
  let totals = computeTotals(priced, shippingPrice, settings);

  // A preview only: order creation checks the code again, under a lock.
  let discount: Quote["discount"] = null;
  const typed = discountCode?.trim();
  if (typed && lines.length) {
    const check = await checkDiscount(db, typed, { subtotalOre: totals.subtotalOre });
    const shown = typed.toUpperCase().slice(0, 32);
    if (!check.ok) {
      discount = { code: shown, applied: false, label: null, message: check.message };
    } else {
      const withCode = computeTotals(priced, shippingPrice, settings, check.rule);
      if (withCode.totalOre <= 0) {
        discount = {
          code: check.code,
          applied: false,
          label: null,
          message: "Koden kan inte användas på den här korgen — summan blir 0 kr.",
        };
      } else {
        totals = withCode;
        discount = {
          code: check.code,
          applied: true,
          label: discountLabel(check.rule),
          message: null,
        };
      }
    }
  }
  return {
    lines,
    notices,
    shippingMethods: methods.map(({ code, label, description, priceOre }) => ({
      code,
      label,
      description,
      priceOre,
    })),
    shippingMethod: method?.code ?? null,
    totals,
    vatRegistered: settings.vatRegistered,
    discount,
  };
}

/**
 * "Try again" from the order page after a cancelled or failed payment: a new
 * payment for the same order. Only while the order is still pending — once
 * its stock hold has been released the customer starts over from the cart.
 */
export async function retryPayment(
  token: string,
  opts: { origin: string; method?: string | null; db?: Db },
): Promise<CheckoutStart | null> {
  const db = opts.db ?? getDb();
  const origin = opts.origin.replace(/\/$/, "");
  const order = await db.query.orders.findFirst({ where: eq(orders.publicToken, token) });
  if (!order) return null;
  const orderUrl = `${origin}/order/${order.publicToken}`;
  if (order.status !== "pending") return { order, next: { kind: "done", url: orderUrl } };

  const provider = getPaymentProvider();
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const previous = await existingPayment(db, order, opts.method ?? null);
  if (previous.kind === "settled") {
    return { order, next: { kind: "done", url: orderUrl } };
  }
  if (previous.kind === "resume") {
    return { order, next: { kind: "redirect", url: previous.url } };
  }
  const created = await provider.create({
    order,
    items,
    method: opts.method ?? null,
    returnUrl: orderUrl,
    cancelUrl: orderUrl,
    webhookUrl: `${origin}/api/webhooks/payments/${provider.id}`,
  });
  const settings = await getSettings(db);
  const [updated] = await db
    .update(orders)
    .set({
      paymentProvider: provider.id,
      paymentRef: created.ref,
      reservationExpiresAt: new Date(Date.now() + settings.reservationMinutes * 60_000),
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, order.id), eq(orders.status, "pending")))
    .returning();
  if (!updated) return { order, next: { kind: "done", url: orderUrl } };
  await addOrderEvent(db, order.id, "payment_started", "Kunden försöker betala igen.", {
    actor: provider.id,
    data: { ref: created.ref },
  });
  return { order: updated, next: created.next };
}
