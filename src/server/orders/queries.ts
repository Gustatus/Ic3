/** Read-side helpers shared by the storefront order page and admin. */
import "server-only";

import { and, asc, desc, eq, ne } from "drizzle-orm";

import { getDb, type Db } from "../db/client";
import { orderEvents, orderItems, orders, refunds, shipments } from "../db/schema";

export type OrderBundle = {
  order: typeof orders.$inferSelect;
  items: (typeof orderItems.$inferSelect)[];
  /** The live shipment (label bytes stripped — never send those to a page). */
  shipment: Omit<typeof shipments.$inferSelect, "labelPdf"> & { hasLabel: boolean } | null;
};

async function bundle(db: Db, order: typeof orders.$inferSelect): Promise<OrderBundle> {
  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.title));
  const [row] = await db
    .select()
    .from(shipments)
    .where(and(eq(shipments.orderId, order.id), ne(shipments.status, "voided")));
  let shipment: OrderBundle["shipment"] = null;
  if (row) {
    const { labelPdf, ...rest } = row;
    shipment = { ...rest, hasLabel: Boolean(labelPdf) };
  }
  return { order, items, shipment };
}

export async function getOrderByToken(token: string, db: Db = getDb()): Promise<OrderBundle | null> {
  if (!token || token.length > 80) return null;
  const order = await db.query.orders.findFirst({ where: eq(orders.publicToken, token) });
  return order ? bundle(db, order) : null;
}

export async function getOrderById(id: string, db: Db = getDb()): Promise<OrderBundle | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const order = await db.query.orders.findFirst({ where: eq(orders.id, id) });
  return order ? bundle(db, order) : null;
}

export async function getOrderTimeline(orderId: string, db: Db = getDb()) {
  return db
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId))
    .orderBy(desc(orderEvents.createdAt));
}

export async function getOrderRefunds(orderId: string, db: Db = getDb()) {
  return db
    .select()
    .from(refunds)
    .where(eq(refunds.orderId, orderId))
    .orderBy(desc(refunds.createdAt));
}

/** What a customer may see about their order. No internal notes, no ids. */
export type PublicOrderStatus = {
  number: number;
  status: (typeof orders.$inferSelect)["status"];
  fulfillmentStatus: (typeof orders.$inferSelect)["fulfillmentStatus"];
  trackingNumber: string | null;
  trackingUrl: string | null;
};

export function publicStatus(b: OrderBundle): PublicOrderStatus {
  return {
    number: b.order.number,
    status: b.order.status,
    fulfillmentStatus: b.order.fulfillmentStatus,
    trackingNumber: b.shipment?.trackingNumber ?? null,
    trackingUrl: b.shipment?.trackingUrl ?? null,
  };
}
