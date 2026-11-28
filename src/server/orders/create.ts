/**
 * Creating an order from a checkout.
 *
 * Rules that keep this honest:
 * - Prices, titles and weights come from the database by variant id. The
 *   browser only says WHICH variants and HOW MANY — never what they cost.
 * - The order row exists (status "pending") before the customer is sent to
 *   pay, so a payment can never arrive for an order we do not know about.
 * - Stock is reserved in the same transaction, so a pending order always has
 *   its units.
 * - `checkoutKey` makes it idempotent: a double-click or a retried request
 *   returns the same order instead of creating two.
 */
import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { getDb, type Db } from "../db/client";
import { orderItems, orders, products, variants } from "../db/schema";
import { reserve } from "../inventory";
import { vatFromGross } from "../money";
import { getSettings, type ShopSettings } from "../settings";
import {
  normalizeEmail,
  normalizePhone,
  normalizePostalCode,
  validateAddress,
  type AddressIssue,
} from "../shipping/address";
import { randomToken } from "../tokens";
import { addOrderEvent } from "./events";
import { cancelPendingOrder } from "./transitions";

export const MAX_QTY_PER_LINE = 10;

export const checkoutSchema = z.object({
  checkoutKey: z.string().min(16).max(80),
  lines: z
    .array(
      z.object({
        variantId: z.uuid(),
        quantity: z.number().int().min(1).max(MAX_QTY_PER_LINE),
      }),
    )
    .min(1)
    .max(20),
  email: z.string().max(254),
  phone: z.string().max(30),
  firstName: z.string().max(80),
  lastName: z.string().max(80),
  address1: z.string().max(120),
  address2: z.string().max(120).optional().default(""),
  postalCode: z.string().max(12),
  city: z.string().max(80),
  shippingMethod: z.string().max(60),
  acceptTerms: z.literal(true),
  marketingOptIn: z.boolean().optional().default(false),
  /** Customer confirmed that the address really has no house number. */
  confirmNoHouseNumber: z.boolean().optional().default(false),
  customerNote: z.string().max(500).optional().default(""),
  /** Public token of an earlier unpaid attempt from the same browser. */
  supersedes: z.string().max(80).optional(),
  /** Payment method picked on the checkout page (swish, card, klarna …). */
  paymentMethod: z.string().max(40).optional(),
});

export type CheckoutInput = z.input<typeof checkoutSchema>;

export type CheckoutError =
  | { code: "invalid"; message: string; issues?: AddressIssue[] }
  | { code: "unavailable"; message: string; variantIds: string[] }
  | { code: "out_of_stock"; message: string; variantIds: string[] }
  | { code: "shipping"; message: string };

export class CheckoutFailed extends Error {
  constructor(public detail: CheckoutError) {
    super(detail.message);
    this.name = "CheckoutFailed";
  }
}

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;

export type Totals = {
  subtotalOre: number;
  shippingOre: number;
  totalOre: number;
  vatOre: number;
};

/** Shared by the checkout page (preview) and order creation (authoritative). */
export function computeTotals(
  items: { unitPriceOre: number; quantity: number; vatRateBp: number }[],
  shippingPriceOre: number,
  settings: Pick<ShopSettings, "freeShippingThresholdOre" | "vatRegistered">,
): Totals {
  const subtotalOre = items.reduce((s, i) => s + i.unitPriceOre * i.quantity, 0);
  const free =
    settings.freeShippingThresholdOre !== null &&
    subtotalOre >= settings.freeShippingThresholdOre;
  const shippingOre = free ? 0 : shippingPriceOre;
  let vatOre = 0;
  if (settings.vatRegistered) {
    for (const i of items)
      vatOre += vatFromGross(i.unitPriceOre * i.quantity, i.vatRateBp);
    // Shipping follows the goods' VAT rate; with a mixed basket the highest applies.
    const shipRate = items.reduce((m, i) => Math.max(m, i.vatRateBp), 0);
    vatOre += vatFromGross(shippingOre, shipRate);
  }
  return { subtotalOre, shippingOre, totalOre: subtotalOre + shippingOre, vatOre };
}

export async function createOrder(
  raw: unknown,
  db: Db = getDb(),
): Promise<{
  order: OrderRow;
  items: OrderItemRow[];
  reused: boolean;
  /** Payment of an earlier attempt that this order replaced — cancel it at the provider. */
  superseded: { provider: string | null; ref: string } | null;
}> {
  const parsed = checkoutSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const terms = first?.path?.[0] === "acceptTerms";
    throw new CheckoutFailed({
      code: "invalid",
      message: terms
        ? "Du behöver godkänna köpvillkoren för att slutföra köpet."
        : "Kontrollera uppgifterna i kassan.",
    });
  }
  const input = parsed.data;

  const issues = validateAddress(
    {
      firstName: input.firstName,
      lastName: input.lastName,
      address1: input.address1,
      address2: input.address2,
      postalCode: input.postalCode,
      city: input.city,
      phone: input.phone,
      email: input.email,
    },
    { allowNoHouseNumber: input.confirmNoHouseNumber },
  );
  if (issues.length) {
    throw new CheckoutFailed({
      code: "invalid",
      message: issues[0].message,
      issues,
    });
  }
  const email = normalizeEmail(input.email)!;
  const phone = normalizePhone(input.phone)!;
  const postalCode = normalizePostalCode(input.postalCode)!;

  const settings = await getSettings(db);
  const method = settings.shippingMethods.find(
    (m) => m.active && m.code === input.shippingMethod,
  );
  if (!method) {
    throw new CheckoutFailed({
      code: "shipping",
      message: "Leveranssättet finns inte längre. Ladda om sidan.",
    });
  }

  // Same variant twice in the cart → one line.
  const wanted = new Map<string, number>();
  for (const l of input.lines)
    wanted.set(l.variantId, (wanted.get(l.variantId) ?? 0) + l.quantity);
  for (const [, q] of wanted) {
    if (q > MAX_QTY_PER_LINE)
      throw new CheckoutFailed({
        code: "invalid",
        message: `Max ${MAX_QTY_PER_LINE} st per artikel och order.`,
      });
  }
  // Fixed order → two concurrent checkouts lock rows in the same sequence.
  const variantIds = [...wanted.keys()].sort();

  return db.transaction(async (tx) => {
    const existing = await tx.query.orders.findFirst({
      where: eq(orders.checkoutKey, input.checkoutKey),
    });
    if (existing) {
      const items = await tx
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, existing.id));
      return { order: existing, items, reused: true, superseded: null };
    }

    const rows = await tx
      .select({ variant: variants, product: products })
      .from(variants)
      .innerJoin(products, eq(variants.productId, products.id))
      .where(
        and(
          inArray(variants.id, variantIds),
          eq(variants.active, true),
          eq(products.status, "active"),
        ),
      );
    const found = new Map(rows.map((r) => [r.variant.id, r]));
    const missing = variantIds.filter((id) => !found.has(id));
    if (missing.length) {
      throw new CheckoutFailed({
        code: "unavailable",
        message: "En vara i korgen säljs inte längre. Uppdatera korgen.",
        variantIds: missing,
      });
    }

    const short: string[] = [];
    for (const id of variantIds) {
      if (!(await reserve(tx, id, wanted.get(id)!))) short.push(id);
    }
    if (short.length) {
      // Throwing rolls the transaction back, releasing anything reserved above.
      throw new CheckoutFailed({
        code: "out_of_stock",
        message: "Tyvärr hann någon före — varan är slut i det antalet.",
        variantIds: short,
      });
    }

    const itemValues = variantIds.map((id) => {
      const { variant, product } = found.get(id)!;
      const quantity = wanted.get(id)!;
      return {
        variantId: variant.id,
        productId: product.id,
        productHandle: product.handle,
        sku: variant.sku,
        title: product.title,
        variantTitle: variant.title,
        imageUrl: product.images[0]?.url ?? null,
        quantity,
        unitPriceOre: variant.priceOre,
        lineTotalOre: variant.priceOre * quantity,
        vatRateBp: product.vatRateBp,
        weightGrams: variant.weightGrams,
      };
    });
    const totals = computeTotals(itemValues, method.priceOre, settings);

    const [order] = await tx
      .insert(orders)
      .values({
        publicToken: randomToken(),
        checkoutKey: input.checkoutKey,
        email,
        phone,
        shipFirstName: input.firstName.trim(),
        shipLastName: input.lastName.trim(),
        shipAddress1: input.address1.trim(),
        shipAddress2: input.address2.trim() || null,
        shipPostalCode: postalCode,
        shipCity: input.city.trim(),
        shipCountry: "SE",
        shippingMethod: method.code,
        shippingLabel: method.label,
        ...totals,
        marketingOptIn: input.marketingOptIn,
        termsAcceptedAt: new Date(),
        customerNote: input.customerNote.trim() || null,
        reservationExpiresAt: new Date(
          Date.now() + settings.reservationMinutes * 60_000,
        ),
      })
      .returning();

    const items = await tx
      .insert(orderItems)
      .values(itemValues.map((i) => ({ ...i, orderId: order.id })))
      .returning();

    await addOrderEvent(tx, order.id, "created", "Order skapad i kassan, väntar på betalning.", {
      actor: "customer",
    });

    let superseded: { provider: string | null; ref: string } | null = null;
    if (input.supersedes) {
      const old = await tx.query.orders.findFirst({
        where: and(
          eq(orders.publicToken, input.supersedes),
          eq(orders.status, "pending"),
          // Only the same customer's own earlier attempt.
          eq(orders.email, email),
        ),
      });
      if (old && old.id !== order.id) {
        await cancelPendingOrder(tx, old.id, "Ersatt av ett nytt försök i kassan.", "customer");
        if (old.paymentRef) superseded = { provider: old.paymentProvider, ref: old.paymentRef };
      }
    }

    return { order, items, reused: false, superseded };
  });
}
