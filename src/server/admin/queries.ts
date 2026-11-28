/**
 * Läsfrågor för admin. Sidorna är tunna: de anropar en funktion här och
 * renderar svaret. Inget här ändrar data.
 *
 * Etikettens PDF-bytes väljs aldrig ut i listfrågor — bara en flagga som
 * säger om den finns.
 */
import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { getDb } from "@/server/db/client";
import {
  auditLog,
  campaigns,
  customers,
  emails,
  jobs,
  messages,
  orderItems,
  orders,
  products,
  reviews,
  settings as settingsTable,
  shipments,
  stockMovements,
  variants,
} from "@/server/db/schema";
import { getSettings, settingsGaps } from "@/server/settings";

export type OrderRow = typeof orders.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;

const PAID = ["paid", "partially_refunded"] as const;
const PAID_EVER = ["paid", "partially_refunded", "refunded"] as const;
const UNSHIPPED = ["unfulfilled", "label_created"] as const;
const DAY_MS = 86_400_000;

/** Fraktraden utan etikettens bytes. */
const shipmentCols = {
  id: shipments.id,
  orderId: shipments.orderId,
  carrier: shipments.carrier,
  status: shipments.status,
  trackingNumber: shipments.trackingNumber,
  trackingUrl: shipments.trackingUrl,
  error: shipments.error,
  printedAt: shipments.printedAt,
  bookedAt: shipments.bookedAt,
  lastEventText: shipments.lastEventText,
  lastEventAt: shipments.lastEventAt,
  hasLabel: sql<boolean>`${shipments.labelPdf} IS NOT NULL`,
};

/**
 * Underfrågor i SELECT-listan skrivs med uttryckliga tabellnamn. Drizzle
 * skriver kolumner UTAN tabellprefix i fältlistan när frågan bara har en
 * tabell — en underfråga som jämför shipments.order_id med orders.id blev då
 * "order_id" = "id", som Postgres läser som en jämförelse inom shipments och
 * som aldrig stämmer. (Upptäckt i test mot dev-databasen: alla spårnings-
 * nummer kom tillbaka som null.)
 */
const orderTracking = sql<string | null>`(
  SELECT s.tracking_number FROM shipments s
  WHERE s.order_id = "orders"."id" AND s.status <> 'voided'
  LIMIT 1
)`;
const orderItemCount = sql<number>`(
  SELECT COALESCE(SUM(oi.quantity), 0)::int FROM order_items oi
  WHERE oi.order_id = "orders"."id"
)`;

/* ------------------------------------------------------------------------ *
 * Navigering
 * ------------------------------------------------------------------------ */

export type NavCounts = {
  pack: number;
  attention: number;
  messages: number;
  reviews: number;
  deadJobs: number;
};

export async function getNavCounts(): Promise<NavCounts> {
  const db = getDb();
  const [[pack], [attention], [msgs], [revs], [dead]] = await Promise.all([
    db
      .select({ n: count() })
      .from(orders)
      .where(
        and(inArray(orders.status, [...PAID]), inArray(orders.fulfillmentStatus, [...UNSHIPPED])),
      ),
    db.select({ n: count() }).from(orders).where(isNotNull(orders.attention)),
    db.select({ n: count() }).from(messages).where(eq(messages.status, "new")),
    db.select({ n: count() }).from(reviews).where(eq(reviews.status, "pending")),
    db.select({ n: count() }).from(jobs).where(eq(jobs.status, "dead")),
  ]);
  return {
    pack: pack.n,
    attention: attention.n,
    messages: msgs.n,
    reviews: revs.n,
    deadJobs: dead.n,
  };
}

/* ------------------------------------------------------------------------ *
 * Översikt
 * ------------------------------------------------------------------------ */

export type Period = { orders: number; revenueOre: number };

export type TickInfo = { at: string; stats: unknown } | null;

export async function getDashboard() {
  const db = getDb();
  const shopSettings = await getSettings(db);
  const twoDaysAgo = new Date(Date.now() - 2 * DAY_MS);

  const period = (since: SQL) =>
    db
      .select({
        orders: sql<number>`COUNT(*)::int`,
        revenueOre: sql<number>`COALESCE(SUM(${orders.totalOre} - ${orders.refundedOre}), 0)::int`,
      })
      .from(orders)
      .where(and(inArray(orders.status, [...PAID_EVER]), sql`${orders.paidAt} >= ${since}`));

  const [
    attentionOrders,
    lateOrders,
    shipmentIssues,
    deadJobs,
    [newMessages],
    [pendingReviews],
    lowStock,
    [today],
    [week],
    [month],
    [club],
    [subscribers],
    [repeat],
    tickRow,
  ] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(isNotNull(orders.attention))
      .orderBy(desc(orders.createdAt))
      .limit(20),
    db
      .select()
      .from(orders)
      .where(
        and(
          inArray(orders.status, [...PAID]),
          inArray(orders.fulfillmentStatus, [...UNSHIPPED]),
          lt(orders.paidAt, twoDaysAgo),
        ),
      )
      .orderBy(asc(orders.paidAt))
      .limit(20),
    db
      .select({
        shipment: shipmentCols,
        orderNumber: orders.number,
        firstName: orders.shipFirstName,
        lastName: orders.shipLastName,
      })
      .from(shipments)
      .innerJoin(orders, eq(orders.id, shipments.orderId))
      .where(
        and(
          inArray(shipments.status, ["awaiting_manual", "failed", "needs_review"]),
          inArray(orders.status, [...PAID]),
          inArray(orders.fulfillmentStatus, [...UNSHIPPED]),
        ),
      )
      .orderBy(asc(shipments.createdAt))
      .limit(20),
    db
      .select()
      .from(jobs)
      .where(eq(jobs.status, "dead"))
      .orderBy(desc(jobs.finishedAt))
      .limit(10),
    db.select({ n: count() }).from(messages).where(eq(messages.status, "new")),
    db.select({ n: count() }).from(reviews).where(eq(reviews.status, "pending")),
    db
      .select({
        variantId: variants.id,
        sku: variants.sku,
        title: products.title,
        variantTitle: variants.title,
        available: sql<number>`(${variants.stockOnHand} - ${variants.stockReserved})::int`,
        threshold: variants.lowStockThreshold,
      })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(
        and(
          eq(variants.active, true),
          eq(products.status, "active"),
          sql`${variants.stockOnHand} - ${variants.stockReserved} <= ${variants.lowStockThreshold}`,
        ),
      ),
    period(
      sql`(date_trunc('day', now() AT TIME ZONE 'Europe/Stockholm') AT TIME ZONE 'Europe/Stockholm')`,
    ),
    period(sql`now() - interval '7 days'`),
    period(sql`now() - interval '30 days'`),
    db
      .select({ n: count() })
      .from(customers)
      .where(
        and(
          eq(customers.clubMember, true),
          eq(customers.marketingConsent, true),
          sql`${customers.unsubscribedAt} IS NULL`,
        ),
      ),
    db
      .select({ n: count() })
      .from(customers)
      .where(and(eq(customers.marketingConsent, true), sql`${customers.unsubscribedAt} IS NULL`)),
    db
      .select({
        buyers: sql<number>`COUNT(*)::int`,
        repeat: sql<number>`COUNT(*) FILTER (WHERE n > 1)::int`,
      })
      .from(
        db
          .select({ n: sql<number>`COUNT(*)`.as("n") })
          .from(orders)
          .where(inArray(orders.status, [...PAID_EVER]))
          .groupBy(orders.email)
          .as("per_buyer"),
      ),
    db.query.settings.findFirst({ where: eq(settingsTable.key, "tick") }),
  ]);

  const tick = (tickRow?.value as TickInfo) ?? null;

  return {
    attentionOrders,
    lateOrders,
    shipmentIssues,
    deadJobs,
    newMessages: newMessages.n,
    pendingReviews: pendingReviews.n,
    lowStock,
    gaps: settingsGaps(shopSettings),
    kpi: {
      today: today as Period,
      week: week as Period,
      month: month as Period,
      averageOre: month.orders ? Math.round(month.revenueOre / month.orders) : 0,
      club: club.n,
      subscribers: subscribers.n,
      buyers: repeat?.buyers ?? 0,
      repeatBuyers: repeat?.repeat ?? 0,
    },
    tick,
  };
}

/* ------------------------------------------------------------------------ *
 * Ordrar
 * ------------------------------------------------------------------------ */

export const ORDER_FILTERS = [
  { key: "alla", label: "Alla" },
  { key: "packa", label: "Att packa" },
  { key: "skickade", label: "Skickade" },
  { key: "atgard", label: "Kräver åtgärd" },
  { key: "obetalda", label: "Obetalda" },
  { key: "aterbetalda", label: "Återbetalda" },
] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number]["key"];

export const ORDERS_PER_PAGE = 30;

function orderFilterWhere(filter: OrderFilter): SQL | undefined {
  switch (filter) {
    case "packa":
      return and(
        inArray(orders.status, [...PAID]),
        inArray(orders.fulfillmentStatus, [...UNSHIPPED]),
      );
    case "skickade":
      return inArray(orders.fulfillmentStatus, ["shipped", "delivered"]);
    case "atgard":
      return isNotNull(orders.attention);
    case "obetalda":
      return inArray(orders.status, ["pending", "cancelled"]);
    case "aterbetalda":
      return inArray(orders.status, ["refunded", "partially_refunded"]);
    default:
      return undefined;
  }
}

function orderSearchWhere(q: string): SQL | undefined {
  const term = q.trim().replace(/^#/, "");
  if (!term) return undefined;
  const like = `%${term.replace(/[%_\\]/g, "\\$&")}%`;
  const parts: (SQL | undefined)[] = [
    ilike(orders.email, like),
    sql`(${orders.shipFirstName} || ' ' || ${orders.shipLastName}) ILIKE ${like}`,
    ilike(orders.externalRef, like),
  ];
  if (/^\d{1,9}$/.test(term)) parts.push(eq(orders.number, Number(term)));
  return or(...parts);
}

export async function listOrders(input: { filter: OrderFilter; q: string; page: number }) {
  const db = getDb();
  const where = and(orderFilterWhere(input.filter), orderSearchWhere(input.q));
  const page = Math.max(1, input.page);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        order: orders,
        tracking: orderTracking,
        itemCount: orderItemCount,
      })
      .from(orders)
      .where(where)
      .orderBy(desc(orders.createdAt))
      .limit(ORDERS_PER_PAGE)
      .offset((page - 1) * ORDERS_PER_PAGE),
    db.select({ n: count() }).from(orders).where(where),
  ]);
  return { rows, total: total.n, page, pages: Math.max(1, Math.ceil(total.n / ORDERS_PER_PAGE)) };
}

export async function getOrderEmails(orderId: string) {
  return getDb()
    .select({
      id: emails.id,
      toAddress: emails.toAddress,
      template: emails.template,
      subject: emails.subject,
      status: emails.status,
      error: emails.error,
      createdAt: emails.createdAt,
      hasHtml: sql<boolean>`${emails.html} IS NOT NULL`,
    })
    .from(emails)
    .where(eq(emails.orderId, orderId))
    .orderBy(desc(emails.createdAt));
}

export async function getOrderJobs(orderId: string) {
  return getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.orderId, orderId), ne(jobs.status, "done")))
    .orderBy(desc(jobs.createdAt));
}

/* ------------------------------------------------------------------------ *
 * Packa & skicka
 * ------------------------------------------------------------------------ */

export type PackRow = {
  order: OrderRow;
  items: { title: string; variantTitle: string | null; sku: string | null; quantity: number }[];
  shipment: {
    id: string;
    status: string;
    carrier: string;
    trackingNumber: string | null;
    error: string | null;
    printedAt: Date | null;
    hasLabel: boolean;
  } | null;
};

export async function getPackQueue(): Promise<PackRow[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(inArray(orders.status, [...PAID]), inArray(orders.fulfillmentStatus, [...UNSHIPPED])),
    )
    .orderBy(asc(orders.paidAt))
    .limit(200);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [items, ships] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, ids)),
    db
      .select(shipmentCols)
      .from(shipments)
      .where(and(inArray(shipments.orderId, ids), ne(shipments.status, "voided"))),
  ]);
  return rows.map((order) => {
    const s = ships.find((x) => x.orderId === order.id);
    return {
      order,
      items: items
        .filter((i) => i.orderId === order.id)
        .map((i) => ({
          title: i.title,
          variantTitle: i.variantTitle,
          sku: i.sku,
          quantity: i.quantity,
        })),
      shipment: s
        ? {
            id: s.id,
            status: s.status,
            carrier: s.carrier,
            trackingNumber: s.trackingNumber,
            error: s.error,
            printedAt: s.printedAt,
            hasLabel: s.hasLabel,
          }
        : null,
    };
  });
}

/* ------------------------------------------------------------------------ *
 * Lager och produkter
 * ------------------------------------------------------------------------ */

export async function getInventory() {
  const db = getDb();
  const [rows, movements] = await Promise.all([
    db
      .select({ variant: variants, product: products })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .orderBy(asc(products.position), asc(variants.position)),
    db
      .select({
        movement: stockMovements,
        sku: variants.sku,
        orderNumber: orders.number,
      })
      .from(stockMovements)
      .innerJoin(variants, eq(variants.id, stockMovements.variantId))
      .leftJoin(orders, eq(orders.id, stockMovements.orderId))
      .orderBy(desc(stockMovements.createdAt))
      .limit(60),
  ]);
  return { rows, movements };
}

export async function getProductForEdit(productId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return null;
  const db = getDb();
  const product = await db.query.products.findFirst({ where: eq(products.id, productId) });
  if (!product) return null;
  const vs = await db
    .select()
    .from(variants)
    .where(eq(variants.productId, productId))
    .orderBy(asc(variants.position));
  return { product, variants: vs };
}

/* ------------------------------------------------------------------------ *
 * Kunder och klubb
 * ------------------------------------------------------------------------ */

export const CUSTOMERS_PER_PAGE = 40;

function customerSearchWhere(q: string): SQL | undefined {
  const term = q.trim();
  if (!term) return undefined;
  const like = `%${term.replace(/[%_\\]/g, "\\$&")}%`;
  return or(
    ilike(customers.email, like),
    sql`(COALESCE(${customers.firstName}, '') || ' ' || COALESCE(${customers.lastName}, '')) ILIKE ${like}`,
    ilike(customers.phone, like),
  );
}

function customerAgg() {
  const db = getDb();
  return db
    .select({
      customerId: orders.customerId,
      orderCount: sql<number>`COUNT(*)::int`.as("order_count"),
      spentOre: sql<number>`COALESCE(SUM(${orders.totalOre} - ${orders.refundedOre}), 0)::int`.as(
        "spent_ore",
      ),
      // ISO-sträng i UTC, så att new Date() läser den likadant överallt.
      lastOrderAt: sql<string | null>`to_char(MAX(${orders.paidAt}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.as(
        "last_order_at",
      ),
    })
    .from(orders)
    .where(inArray(orders.status, [...PAID_EVER]))
    .groupBy(orders.customerId)
    .as("agg");
}

export async function listCustomers(input: { q: string; page: number }) {
  const db = getDb();
  const agg = customerAgg();
  const where = customerSearchWhere(input.q);
  const page = Math.max(1, input.page);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        customer: customers,
        orderCount: sql<number>`COALESCE(${agg.orderCount}, 0)::int`,
        spentOre: sql<number>`COALESCE(${agg.spentOre}, 0)::int`,
        lastOrderAt: agg.lastOrderAt,
      })
      .from(customers)
      .leftJoin(agg, eq(agg.customerId, customers.id))
      .where(where)
      .orderBy(desc(customers.createdAt))
      .limit(CUSTOMERS_PER_PAGE)
      .offset((page - 1) * CUSTOMERS_PER_PAGE),
    db.select({ n: count() }).from(customers).where(where),
  ]);
  return {
    rows,
    total: total.n,
    page,
    pages: Math.max(1, Math.ceil(total.n / CUSTOMERS_PER_PAGE)),
  };
}

/** Alla kunder med köphistorik — underlag till CSV-exporten. */
export async function exportCustomers() {
  const db = getDb();
  const agg = customerAgg();
  return db
    .select({
      customer: customers,
      orderCount: sql<number>`COALESCE(${agg.orderCount}, 0)::int`,
      spentOre: sql<number>`COALESCE(${agg.spentOre}, 0)::int`,
    })
    .from(customers)
    .leftJoin(agg, eq(agg.customerId, customers.id))
    .orderBy(desc(customers.createdAt))
    .limit(20_000);
}

export async function getCustomerDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = getDb();
  const customer = await db.query.customers.findFirst({ where: eq(customers.id, id) });
  if (!customer) return null;
  const [customerOrders, customerMessages] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(or(eq(orders.customerId, id), eq(orders.email, customer.email)))
      .orderBy(desc(orders.createdAt))
      .limit(100),
    db
      .select()
      .from(messages)
      .where(or(eq(messages.customerId, id), eq(messages.email, customer.email)))
      .orderBy(desc(messages.createdAt))
      .limit(20),
  ]);
  return { customer, orders: customerOrders, messages: customerMessages };
}

export async function getClub() {
  const db = getDb();
  const consenting = and(
    eq(customers.marketingConsent, true),
    sql`${customers.unsubscribedAt} IS NULL`,
  );
  const [members, subscribersOnly, optedOut] = await Promise.all([
    db
      .select()
      .from(customers)
      .where(and(consenting, eq(customers.clubMember, true)))
      .orderBy(desc(customers.clubJoinedAt))
      .limit(500),
    db
      .select()
      .from(customers)
      .where(and(consenting, eq(customers.clubMember, false)))
      .orderBy(desc(customers.consentAt))
      .limit(500),
    db
      .select()
      .from(customers)
      .where(isNotNull(customers.unsubscribedAt))
      .orderBy(desc(customers.unsubscribedAt))
      .limit(200),
  ]);
  return { members, subscribersOnly, optedOut };
}

/* ------------------------------------------------------------------------ *
 * Utskick, omdömen, meddelanden
 * ------------------------------------------------------------------------ */

export async function listCampaigns() {
  return getDb().select().from(campaigns).orderBy(desc(campaigns.createdAt)).limit(100);
}

export async function getCampaign(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await getDb().query.campaigns.findFirst({ where: eq(campaigns.id, id) });
  return row ?? null;
}

/** Hur det gick för ett skickat utskick, räknat ur mejlloggen. */
export async function getCampaignDelivery(id: string) {
  const rows = await getDb()
    .select({ status: emails.status, n: count() })
    .from(emails)
    .where(and(eq(emails.campaignId, id), eq(emails.template, "campaign")))
    .groupBy(emails.status);
  const [queued] = await getDb()
    .select({ n: count() })
    .from(jobs)
    .where(
      and(
        eq(jobs.type, "campaign.send"),
        inArray(jobs.status, ["queued", "running"]),
        sql`${jobs.payload}->>'campaignId' = ${id}`,
      ),
    );
  return {
    byStatus: Object.fromEntries(rows.map((r) => [r.status, r.n])) as Record<string, number>,
    waiting: queued.n,
  };
}

export async function listReviews() {
  return getDb()
    .select({
      review: reviews,
      productTitle: products.title,
      productHandle: products.handle,
      orderNumber: orders.number,
      orderId: orders.id,
    })
    .from(reviews)
    .innerJoin(products, eq(products.id, reviews.productId))
    .leftJoin(orders, eq(orders.id, reviews.orderId))
    .where(ne(reviews.status, "requested"))
    .orderBy(
      sql`CASE ${reviews.status} WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END`,
      desc(reviews.submittedAt),
    )
    .limit(200);
}

export async function countReviewRequests() {
  const [row] = await getDb()
    .select({ n: count() })
    .from(reviews)
    .where(eq(reviews.status, "requested"));
  return row.n;
}

export async function listMessages() {
  return getDb()
    .select()
    .from(messages)
    .orderBy(sql`CASE ${messages.status} WHEN 'new' THEN 0 ELSE 1 END`, desc(messages.createdAt))
    .limit(200);
}

/* ------------------------------------------------------------------------ *
 * Händelser
 * ------------------------------------------------------------------------ */

export async function getEvents() {
  const db = getDb();
  const [openJobs, recentEmails, audit, [doneCount]] = await Promise.all([
    db
      .select({ job: jobs, orderNumber: orders.number })
      .from(jobs)
      .leftJoin(orders, eq(orders.id, jobs.orderId))
      .where(ne(jobs.status, "done"))
      .orderBy(
        sql`CASE ${jobs.status} WHEN 'dead' THEN 0 WHEN 'running' THEN 1 ELSE 2 END`,
        asc(jobs.runAfter),
      )
      .limit(100),
    db
      .select({
        id: emails.id,
        toAddress: emails.toAddress,
        template: emails.template,
        subject: emails.subject,
        status: emails.status,
        error: emails.error,
        createdAt: emails.createdAt,
        orderId: emails.orderId,
        hasHtml: sql<boolean>`${emails.html} IS NOT NULL`,
      })
      .from(emails)
      .orderBy(desc(emails.createdAt))
      .limit(100),
    db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(100),
    db.select({ n: count() }).from(jobs).where(eq(jobs.status, "done")),
  ]);
  return { openJobs, recentEmails, audit, doneJobs: doneCount.n };
}

export async function getEmailForPreview(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await getDb().query.emails.findFirst({ where: eq(emails.id, id) });
  return row ?? null;
}

/* ------------------------------------------------------------------------ *
 * Export
 * ------------------------------------------------------------------------ */

/** Betalda ordrar i ett datumintervall (svensk tid), för bokföringen. */
export async function exportOrders(from: string, to: string) {
  const db = getDb();
  return db
    .select({
      order: orders,
      tracking: orderTracking,
    })
    .from(orders)
    .where(
      and(
        inArray(orders.status, [...PAID_EVER]),
        sql`(${orders.paidAt} AT TIME ZONE 'Europe/Stockholm')::date >= ${from}::date`,
        sql`(${orders.paidAt} AT TIME ZONE 'Europe/Stockholm')::date <= ${to}::date`,
      ),
    )
    .orderBy(asc(orders.paidAt))
    .limit(50_000);
}

/** En fraktrad MED etikett — bara för PDF-routerna. */
export async function getLabels(shipmentIds: string[]) {
  const ids = shipmentIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
  if (!ids.length) return [];
  return getDb()
    .select({
      id: shipments.id,
      labelPdf: shipments.labelPdf,
      status: shipments.status,
      orderNumber: orders.number,
    })
    .from(shipments)
    .innerJoin(orders, eq(orders.id, shipments.orderId))
    .where(and(inArray(shipments.id, ids), isNotNull(shipments.labelPdf)))
    .orderBy(asc(orders.number));
}
