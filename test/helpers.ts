import { sql } from "drizzle-orm";

import { getDb } from "@/server/db/client";
import { products, variants } from "@/server/db/schema";
import { clearSettingsCache } from "@/server/settings";

export const db = () => getDb();

/** Empty every table and restart order numbering — each test starts clean. */
export async function resetDb(): Promise<void> {
  await getDb().execute(sql`
    TRUNCATE audit_log, campaigns, collections, customer_login_tokens,
      customer_sessions, customers, discount_codes, emails, jobs, messages,
      order_events, order_items, orders, products, rate_limits, refunds, reviews,
      settings, shipments, stock_movements, variants, webhook_events
    RESTART IDENTITY CASCADE
  `);
  await getDb().execute(sql`ALTER SEQUENCE order_number_seq RESTART WITH 1100`);
  clearSettingsCache();
}

export async function seedCap(stock = 5, priceOre = 29900) {
  const [product] = await getDb()
    .insert(products)
    .values({
      handle: "drop-01-face-off-cap",
      title: "DROP 01 – Face-Off Cap",
      description: "Testkeps",
      status: "active",
      images: [{ url: "/images/limited-drop/KepsD1.jpeg", altText: "Keps" }],
      optionNames: ["Size"],
    })
    .returning();
  const [variant] = await getDb()
    .insert(variants)
    .values({
      productId: product.id,
      sku: "IC3-DROP01-CAP",
      title: "One size",
      options: [{ name: "Size", value: "One size" }],
      priceOre,
      weightGrams: 700,
      stockOnHand: stock,
      lowStockThreshold: 2,
    })
    .returning();
  return { product, variant };
}

let counter = 0;

export function checkoutInput(variantId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    checkoutKey: `test-checkout-key-${Date.now()}-${counter}`,
    lines: [{ variantId, quantity: 1 }],
    email: "Anna.Test@Example.com ",
    phone: "070-123 45 67",
    firstName: "Anna",
    lastName: "Testsson",
    address1: "Storgatan 12",
    address2: "",
    postalCode: "59194",
    city: "Motala",
    shippingMethod: "postnord-home-small",
    acceptTerms: true,
    marketingOptIn: false,
    ...overrides,
  };
}
