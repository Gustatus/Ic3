/**
 * One-off import from Shopify into the shop's own database: customers (with
 * their consent state exactly as it stands), order history and a stock
 * comparison.
 *
 * Safe to run more than once — customers are matched on e-mail and orders on
 * their Shopify order name, so nothing is duplicated.
 *
 * Rules:
 *  - Consent is carried over as it is. Someone who has unsubscribed — in
 *    Shopify or here — is never switched back on by an import.
 *  - Imported orders are history. They never touch stock and never trigger a
 *    label or an e-mail.
 *  - Stock is only set from Shopify when the local variant has never had a
 *    stock movement; after that the local count is the truth.
 *
 * STATUS: written against the Shopify Admin GraphQL API (version pinned in
 * src/lib/shopify-admin.ts) but not yet run against the live store — the
 * credentials only exist in the hosting environment. Run "Förhandsgranska"
 * first; every section reports its own errors (a missing `read_orders`
 * permission, for example) instead of failing the whole import.
 */
import "server-only";

import { eq, sql } from "drizzle-orm";

import { adminGraphql, isAdminConfigured, TAGS } from "@/lib/shopify-admin";

import { getDb, type Db } from "../db/client";
import {
  customers,
  orderItems,
  orders,
  shipments,
  stockMovements,
  variants,
} from "../db/schema";
import { vatFromGross } from "../money";
import { getSettings } from "../settings";
import { normalizeEmail } from "../shipping/address";
import { trackingUrlFor } from "../shipping/types";
import { randomToken } from "../tokens";

export type ImportReport = {
  dryRun: boolean;
  customers: { created: number; updated: number; skipped: number };
  orders: { created: number; skipped: number };
  stock: { sku: string; shopify: number | null; local: number | null }[];
  warnings: string[];
  errors: string[];
};

const ore = (amount: string | null | undefined) => Math.round(Number(amount ?? "0") * 100);

function describe(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/access denied|not approved|scope/i.test(msg)) {
    return `Shopify-appen saknar behörighet: ${msg}`;
  }
  return msg;
}

type ShopifyCustomer = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  createdAt: string;
  tags: string[];
  note: string | null;
  emailMarketingConsent: { marketingState: string; consentUpdatedAt: string | null } | null;
};

async function fetchCustomers(): Promise<ShopifyCustomer[]> {
  const all: ShopifyCustomer[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      customers: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: ShopifyCustomer[];
      };
    } = await adminGraphql(
      /* GraphQL */ `
        query ($after: String) {
          customers(first: 250, after: $after, sortKey: CREATED_AT) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              id
              email
              firstName
              lastName
              createdAt
              tags
              note
              emailMarketingConsent {
                marketingState
                consentUpdatedAt
              }
            }
          }
        }
      `,
      { after: cursor },
    );
    all.push(...data.customers.nodes);
    if (!data.customers.pageInfo.hasNextPage) break;
    cursor = data.customers.pageInfo.endCursor;
  }
  return all;
}

type Money = { shopMoney: { amount: string } } | null;
type ShopifyOrder = {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  email: string | null;
  phone: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  totalPriceSet: Money;
  subtotalPriceSet: Money;
  totalShippingPriceSet: Money;
  totalTaxSet: Money;
  totalRefundedSet: Money;
  shippingAddress: {
    firstName: string | null;
    lastName: string | null;
    address1: string | null;
    address2: string | null;
    zip: string | null;
    city: string | null;
    phone: string | null;
  } | null;
  lineItems: {
    nodes: {
      title: string;
      variantTitle: string | null;
      sku: string | null;
      quantity: number;
      originalUnitPriceSet: Money;
    }[];
  };
  fulfillments: {
    createdAt: string | null;
    trackingInfo: { number: string | null; url: string | null }[];
  }[];
};

async function fetchOrders(): Promise<ShopifyOrder[]> {
  const all: ShopifyOrder[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data: {
      orders: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: ShopifyOrder[];
      };
    } = await adminGraphql(
      /* GraphQL */ `
        query ($after: String) {
          orders(first: 100, after: $after, sortKey: CREATED_AT) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              name
              createdAt
              cancelledAt
              email
              phone
              displayFinancialStatus
              displayFulfillmentStatus
              totalPriceSet { shopMoney { amount } }
              subtotalPriceSet { shopMoney { amount } }
              totalShippingPriceSet { shopMoney { amount } }
              totalTaxSet { shopMoney { amount } }
              totalRefundedSet { shopMoney { amount } }
              shippingAddress {
                firstName
                lastName
                address1
                address2
                zip
                city
                phone
              }
              lineItems(first: 30) {
                nodes {
                  title
                  variantTitle
                  sku
                  quantity
                  originalUnitPriceSet { shopMoney { amount } }
                }
              }
              fulfillments(first: 5) {
                createdAt
                trackingInfo {
                  number
                  url
                }
              }
            }
          }
        }
      `,
      { after: cursor },
    );
    all.push(...data.orders.nodes);
    if (!data.orders.pageInfo.hasNextPage) break;
    cursor = data.orders.pageInfo.endCursor;
  }
  return all;
}

async function fetchStock(): Promise<Map<string, number>> {
  const data: {
    productVariants: { nodes: { sku: string | null; inventoryQuantity: number | null }[] };
  } = await adminGraphql(/* GraphQL */ `
    query {
      productVariants(first: 250) {
        nodes {
          sku
          inventoryQuantity
        }
      }
    }
  `);
  const map = new Map<string, number>();
  for (const v of data.productVariants.nodes) {
    if (v.sku && typeof v.inventoryQuantity === "number") map.set(v.sku, v.inventoryQuantity);
  }
  return map;
}

function orderStatus(o: ShopifyOrder): (typeof orders.$inferInsert)["status"] | null {
  if (o.cancelledAt) return "cancelled";
  switch (o.displayFinancialStatus) {
    case "PAID":
      return "paid";
    case "PARTIALLY_REFUNDED":
      return "partially_refunded";
    case "REFUNDED":
      return "refunded";
    case "VOIDED":
    case "EXPIRED":
      return "cancelled";
    default:
      // PENDING / AUTHORIZED / unknown: not a completed sale — leave it out.
      return null;
  }
}

export async function importFromShopify(
  opts: { dryRun: boolean },
  db: Db = getDb(),
): Promise<ImportReport> {
  const { vatRegistered } = await getSettings(db);
  const report: ImportReport = {
    dryRun: opts.dryRun,
    customers: { created: 0, updated: 0, skipped: 0 },
    orders: { created: 0, skipped: 0 },
    stock: [],
    warnings: [],
    errors: [],
  };
  if (!isAdminConfigured) {
    report.errors.push(
      "Shopify-kopplingen saknas i den här miljön (SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_CLIENT_ID, SHOPIFY_ADMIN_CLIENT_SECRET).",
    );
    return report;
  }

  /* ---- Customers ---- */
  try {
    const list = await fetchCustomers();
    for (const c of list) {
      const email = c.email ? normalizeEmail(c.email) : null;
      if (!email) {
        report.customers.skipped += 1;
        continue;
      }
      const state = c.emailMarketingConsent?.marketingState ?? "NOT_SUBSCRIBED";
      const subscribed = state === "SUBSCRIBED";
      const optedOut = state === "UNSUBSCRIBED";
      const consentAt = c.emailMarketingConsent?.consentUpdatedAt
        ? new Date(c.emailMarketingConsent.consentUpdatedAt)
        : new Date(c.createdAt);
      const club = subscribed && c.tags.includes(TAGS.club);

      const existing = await db.query.customers.findFirst({
        where: eq(customers.email, email),
      });
      if (!existing) {
        report.customers.created += 1;
        if (opts.dryRun) continue;
        await db.insert(customers).values({
          email,
          firstName: c.firstName,
          lastName: c.lastName,
          unsubscribeToken: randomToken(18),
          source: "shopify-import",
          externalId: c.id,
          notes: c.note,
          marketingConsent: subscribed,
          consentAt: subscribed ? consentAt : null,
          consentSource: subscribed ? "shopify" : null,
          unsubscribedAt: optedOut ? consentAt : null,
          clubMember: club,
          clubJoinedAt: club ? consentAt : null,
          createdAt: new Date(c.createdAt),
        });
        continue;
      }

      // Existing local row: fill gaps, and carry an opt-out over. Consent is
      // only ever turned ON here if the person has never opted out locally.
      const mayOptIn = subscribed && !existing.marketingConsent && !existing.unsubscribedAt;
      const mustOptOut = optedOut && existing.marketingConsent;
      const patch: Partial<typeof customers.$inferInsert> = {};
      if (!existing.firstName && c.firstName) patch.firstName = c.firstName;
      if (!existing.lastName && c.lastName) patch.lastName = c.lastName;
      if (!existing.externalId) patch.externalId = c.id;
      if (!existing.notes && c.note) patch.notes = c.note;
      if (mayOptIn) {
        patch.marketingConsent = true;
        patch.consentAt = consentAt;
        patch.consentSource = "shopify";
        if (club) {
          patch.clubMember = true;
          patch.clubJoinedAt = existing.clubJoinedAt ?? consentAt;
        }
      }
      if (mustOptOut) {
        patch.marketingConsent = false;
        patch.clubMember = false;
        patch.unsubscribedAt = consentAt;
      }
      if (!Object.keys(patch).length) {
        report.customers.skipped += 1;
        continue;
      }
      report.customers.updated += 1;
      if (opts.dryRun) continue;
      await db
        .update(customers)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(customers.id, existing.id));
    }
  } catch (err) {
    report.errors.push(`Kunder: ${describe(err)}`);
  }

  /* ---- Orders (history only) ---- */
  try {
    const list = await fetchOrders();
    let highest = 0;
    for (const o of list) {
      const status = orderStatus(o);
      const number = Number(o.name.replace(/\D/g, ""));
      const email = o.email ? normalizeEmail(o.email) : null;
      if (!status || !number || !email) {
        report.orders.skipped += 1;
        continue;
      }
      const exists = await db.query.orders.findFirst({
        where: eq(orders.externalRef, o.name),
      });
      const numberTaken = await db.query.orders.findFirst({
        where: eq(orders.number, number),
      });
      if (exists) {
        report.orders.skipped += 1;
        continue;
      }
      if (numberTaken) {
        report.warnings.push(
          `Order ${o.name} hoppades över — ordernumret ${number} används redan av en order i den nya butiken.`,
        );
        report.orders.skipped += 1;
        continue;
      }
      report.orders.created += 1;
      highest = Math.max(highest, number);
      if (opts.dryRun) continue;

      const fulfilled = o.displayFulfillmentStatus === "FULFILLED";
      const tracking = o.fulfillments.flatMap((f) => f.trackingInfo).find((t) => t.number);
      const shippedAt = o.fulfillments.find((f) => f.createdAt)?.createdAt ?? null;
      const customer = await db.query.customers.findFirst({
        where: eq(customers.email, email),
      });
      const a = o.shippingAddress;

      await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(orders)
          .values({
            number,
            publicToken: randomToken(),
            status,
            fulfillmentStatus: fulfilled ? "shipped" : "unfulfilled",
            customerId: customer?.id ?? null,
            email,
            phone: o.phone ?? a?.phone ?? null,
            shipFirstName: a?.firstName ?? customer?.firstName ?? "",
            shipLastName: a?.lastName ?? customer?.lastName ?? "",
            shipAddress1: a?.address1 ?? "",
            shipAddress2: a?.address2 ?? null,
            shipPostalCode: a?.zip ?? "",
            shipCity: a?.city ?? "",
            shippingMethod: "shopify",
            shippingLabel: "PostNord (Shopify)",
            subtotalOre: ore(o.subtotalPriceSet?.shopMoney.amount),
            shippingOre: ore(o.totalShippingPriceSet?.shopMoney.amount),
            totalOre: ore(o.totalPriceSet?.shopMoney.amount),
            vatOre: importedVat(
              ore(o.totalTaxSet?.shopMoney.amount),
              ore(o.totalPriceSet?.shopMoney.amount),
              vatRegistered,
            ),
            refundedOre: ore(o.totalRefundedSet?.shopMoney.amount),
            paymentProvider: "shopify",
            source: "import",
            externalRef: o.name,
            paidAt: status === "cancelled" ? null : new Date(o.createdAt),
            cancelledAt: o.cancelledAt ? new Date(o.cancelledAt) : null,
            shippedAt: fulfilled ? new Date(shippedAt ?? o.createdAt) : null,
            createdAt: new Date(o.createdAt),
          })
          .returning({ id: orders.id });

        for (const li of o.lineItems.nodes) {
          const local = li.sku
            ? await tx.query.variants.findFirst({ where: eq(variants.sku, li.sku) })
            : undefined;
          const unit = ore(li.originalUnitPriceSet?.shopMoney.amount);
          await tx.insert(orderItems).values({
            orderId: row.id,
            variantId: local?.id ?? null,
            productId: local?.productId ?? null,
            sku: li.sku,
            title: li.title,
            variantTitle: li.variantTitle,
            quantity: li.quantity,
            unitPriceOre: unit,
            lineTotalOre: unit * li.quantity,
            weightGrams: local?.weightGrams ?? 0,
          });
        }
        if (tracking?.number) {
          await tx.insert(shipments).values({
            orderId: row.id,
            carrier: "manual",
            status: "booked",
            trackingNumber: tracking.number,
            trackingUrl: tracking.url ?? trackingUrlFor(tracking.number),
            bookedAt: new Date(shippedAt ?? o.createdAt),
          });
        }
      });
    }
    // New orders must be numbered above everything that was imported.
    if (!opts.dryRun && highest > 0) {
      await db.execute(
        sql`SELECT setval('order_number_seq', GREATEST(${highest + 1}, (SELECT last_value FROM order_number_seq)), false)`,
      );
    }
  } catch (err) {
    report.errors.push(`Ordrar: ${describe(err)}`);
  }

  /* ---- Stock comparison ---- */
  try {
    const remote = await fetchStock();
    const local = await db.select().from(variants);
    for (const v of local) {
      const shopifyQty = remote.get(v.sku) ?? null;
      report.stock.push({ sku: v.sku, shopify: shopifyQty, local: v.stockOnHand });
      if (opts.dryRun || shopifyQty === null || shopifyQty === v.stockOnHand) continue;
      const [{ count }] = await db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(stockMovements)
        .where(eq(stockMovements.variantId, v.id));
      if (count > 0 || v.stockOnHand !== 0) {
        report.warnings.push(
          `Lagret för ${v.sku} skiljer sig (Shopify ${shopifyQty}, här ${v.stockOnHand}) men ändrades inte — justera för hand under Lager efter en fysisk räkning.`,
        );
        continue;
      }
      const qty = Math.max(shopifyQty, 0);
      await db.transaction(async (tx) => {
        await tx.update(variants).set({ stockOnHand: qty }).where(eq(variants.id, v.id));
        await tx.insert(stockMovements).values({
          variantId: v.id,
          delta: qty,
          balanceAfter: qty,
          reason: "import",
          note: "Startsaldo hämtat från Shopify",
          actor: "import",
        });
      });
    }
  } catch (err) {
    report.errors.push(`Lager: ${describe(err)}`);
  }

  return report;
}

/**
 * VAT on an imported order. Shopify only records VAT when its tax collection
 * is switched on, and IC3's never was, so the history says 0 kr. A
 * VAT-registered company still sold at prices including 25 % VAT, so that
 * share of what the customer paid is booked as VAT. The amount paid is
 * unchanged.
 */
export function importedVat(shopifyVatOre: number, totalOre: number, vatRegistered: boolean): number {
  if (shopifyVatOre > 0) return shopifyVatOre;
  return vatRegistered ? vatFromGross(totalOre, 2500) : 0;
}
