/**
 * Booking a shipment for a paid order — safely.
 *
 * A booking costs money and PostNord offers no "same request twice is fine"
 * guarantee. So the rules are:
 *
 *  1. One live shipment row per order (enforced by a unique index).
 *  2. The row is marked "booking" and committed BEFORE the carrier is called.
 *  3. If we later find a row still in "booking", a previous attempt died
 *     mid-call and nobody knows whether a label exists. It becomes
 *     "needs_review" and a human decides. It is never booked again by itself.
 *  4. Only outcomes where the carrier definitely did nothing (busy, or a
 *     clear rejection) may be retried.
 */
import "server-only";

import { and, eq, inArray, ne, sql } from "drizzle-orm";

import { getDb, type Db } from "../db/client";
import { orderItems, orders, shipments } from "../db/schema";
import { enqueue } from "../jobs/queue";
import { addOrderEvent } from "../orders/events";
import { markDelivered, markShipped, setAttention } from "../orders/transitions";
import { getSettings } from "../settings";
import { getCarrier, getTracker, shippingMode } from "./index";
import {
  CarrierBusyError,
  CarrierConfigError,
  CarrierRejectedError,
  trackingUrlFor,
  type BookInput,
} from "./types";

type ShipmentRow = typeof shipments.$inferSelect;

export type BookOutcome =
  | "booked"
  | "already_booked"
  | "awaiting_manual"
  | "failed" // carrier rejected / setup wrong — fix, then press retry
  | "needs_review" // unknown outcome — a human checks the portal
  | "retry_later" // carrier busy, nothing happened
  | "skipped"; // order no longer shippable

const LIVE = ne(shipments.status, "voided");

async function liveShipment(db: Db, orderId: string): Promise<ShipmentRow | undefined> {
  const [row] = await db
    .select()
    .from(shipments)
    .where(and(eq(shipments.orderId, orderId), LIVE));
  return row;
}

/** Queue the "label problem" alert to the shop, once per shipment state. */
async function alertShop(db: Db, orderId: string, shipment: ShipmentRow, text: string) {
  await setAttention(orderId, text, db);
  await addOrderEvent(db, orderId, "label_problem", text);
  void shipment;
}

export async function bookShipmentForOrder(
  orderId: string,
  db: Db = getDb(),
): Promise<{ outcome: BookOutcome; message?: string }> {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!order) return { outcome: "skipped", message: "Ordern finns inte." };
  if (!["paid", "partially_refunded"].includes(order.status))
    return { outcome: "skipped", message: `Ordern är ${order.status}.` };
  if (order.fulfillmentStatus !== "unfulfilled" && order.fulfillmentStatus !== "label_created")
    return { outcome: "skipped", message: "Ordern är redan skickad." };

  const settings = await getSettings(db);
  const method = settings.shippingMethods.find((m) => m.code === order.shippingMethod);
  const carrier = method?.carrier === "manual" ? null : getCarrier();

  // Rule 1: create the row if missing. A concurrent run loses the insert and
  // simply reads the winner's row below.
  await db
    .insert(shipments)
    .values({
      orderId,
      carrier: carrier?.id ?? "manual",
      service: method?.service ?? null,
      status: "pending",
    })
    .onConflictDoNothing();
  const existing = await liveShipment(db, orderId);
  if (!existing) return { outcome: "skipped", message: "Ingen fraktrad kunde skapas." };

  if (existing.status === "booked") return { outcome: "already_booked" };
  if (existing.status === "awaiting_manual") return { outcome: "awaiting_manual" };
  if (existing.status === "needs_review") return { outcome: "needs_review" };

  // Rule 3: a leftover "booking" means an earlier attempt died mid-call.
  if (existing.status === "booking") {
    const text =
      "En tidigare fraktbokning avbröts mitt i anropet. Kontrollera i PostNord Portal om en fraktsedel skapades — ange i så fall spårningsnumret här, annars boka om.";
    await db
      .update(shipments)
      .set({ status: "needs_review", error: text, updatedAt: new Date() })
      .where(and(eq(shipments.id, existing.id), eq(shipments.status, "booking")));
    await alertShop(db, orderId, existing, text);
    return { outcome: "needs_review", message: text };
  }

  if (!carrier) {
    await db
      .update(shipments)
      .set({ status: "awaiting_manual", carrier: "manual", updatedAt: new Date() })
      .where(and(eq(shipments.id, existing.id), inArray(shipments.status, ["pending", "failed"])));
    await addOrderEvent(
      db,
      orderId,
      "awaiting_manual_label",
      "Väntar på fraktsedel — boka i PostNord Portal och ange spårningsnumret.",
    );
    return { outcome: "awaiting_manual" };
  }

  // Rule 2: claim it. Only one caller can move pending/failed → booking.
  const [claimed] = await db
    .update(shipments)
    .set({
      status: "booking",
      carrier: carrier.id,
      attempts: sql`${shipments.attempts} + 1`,
      error: null,
      updatedAt: new Date(),
    })
    .where(and(eq(shipments.id, existing.id), inArray(shipments.status, ["pending", "failed"])))
    .returning();
  if (!claimed) return { outcome: "retry_later", message: "En annan körning bokar just nu." };

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const weightGrams =
    items.reduce((s, i) => s + i.weightGrams * i.quantity, 0) + settings.packagingWeightGrams;

  const input: BookInput = {
    orderNumber: order.number,
    attempt: claimed.attempts,
    service: method?.service ?? "home_small",
    weightGrams: Math.max(weightGrams, 50),
    receiver: {
      name: `${order.shipFirstName} ${order.shipLastName}`.trim(),
      address1: order.shipAddress1,
      address2: order.shipAddress2,
      postalCode: order.shipPostalCode,
      city: order.shipCity,
      countryCode: order.shipCountry,
      email: order.email,
      phone: order.phone,
    },
    sender: settings.sender,
  };

  try {
    const result = await carrier.book(input);
    await db.transaction(async (tx) => {
      await tx
        .update(shipments)
        .set({
          status: "booked",
          trackingNumber: result.trackingNumber,
          trackingUrl: result.trackingUrl,
          labelPdf: result.labelPdf,
          labelFormat: result.labelFormat,
          service: result.serviceCode,
          weightGrams: input.weightGrams,
          carrierResponse: result.raw,
          bookedAt: new Date(),
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(shipments.id, claimed.id));
      await tx
        .update(orders)
        .set({ fulfillmentStatus: "label_created", updatedAt: new Date() })
        .where(and(eq(orders.id, orderId), eq(orders.fulfillmentStatus, "unfulfilled")));
      await addOrderEvent(
        tx,
        orderId,
        "label_created",
        `Fraktsedel skapad hos ${carrier.id === "postnord" ? "PostNord" : carrier.id}. Spårningsnummer ${result.trackingNumber}.`,
        { actor: carrier.id },
      );
    });
    return { outcome: "booked" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    if (err instanceof CarrierBusyError) {
      await db
        .update(shipments)
        .set({ status: "pending", error: message, updatedAt: new Date() })
        .where(eq(shipments.id, claimed.id));
      return { outcome: "retry_later", message };
    }
    if (err instanceof CarrierRejectedError || err instanceof CarrierConfigError) {
      const text = `Fraktsedeln kunde inte skapas: ${message}`;
      await db
        .update(shipments)
        .set({ status: "failed", error: message, updatedAt: new Date() })
        .where(eq(shipments.id, claimed.id));
      await alertShop(db, orderId, claimed, text);
      return { outcome: "failed", message: text };
    }
    // Rule 4: anything else is an unknown outcome.
    const text = `Okänt utfall vid fraktbokning: ${message}`;
    await db
      .update(shipments)
      .set({ status: "needs_review", error: message, updatedAt: new Date() })
      .where(eq(shipments.id, claimed.id));
    await alertShop(db, orderId, claimed, text);
    return { outcome: "needs_review", message: text };
  }
}

/**
 * Manual mode, or a rescue: someone booked the label in PostNord Portal and
 * types the tracking number in. Marks the label as existing.
 */
export async function setManualTracking(
  input: { orderId: string; trackingNumber: string; actor: string },
  db: Db = getDb(),
): Promise<{ ok: boolean; message?: string }> {
  const tracking = input.trackingNumber.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9]{8,35}$/.test(tracking))
    return { ok: false, message: "Spårningsnumret ser inte rätt ut." };
  const result = await db.transaction(async (tx) => {
    await tx
      .insert(shipments)
      .values({ orderId: input.orderId, carrier: "manual", status: "awaiting_manual" })
      .onConflictDoNothing();
    const [row] = await tx
      .update(shipments)
      .set({
        status: "booked",
        trackingNumber: tracking,
        trackingUrl: trackingUrlFor(tracking),
        bookedAt: new Date(),
        error: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(shipments.orderId, input.orderId),
          inArray(shipments.status, [
            "pending",
            "awaiting_manual",
            "failed",
            "needs_review",
            "booking",
            "booked",
          ]),
        ),
      )
      .returning({ id: shipments.id });
    if (!row) return { ok: false, message: "Ingen fraktrad att uppdatera." };
    await tx
      .update(orders)
      .set({ fulfillmentStatus: "label_created", attention: null, updatedAt: new Date() })
      .where(and(eq(orders.id, input.orderId), eq(orders.fulfillmentStatus, "unfulfilled")));
    await tx
      .update(orders)
      .set({ attention: null, updatedAt: new Date() })
      .where(eq(orders.id, input.orderId));
    await addOrderEvent(
      tx,
      input.orderId,
      "tracking_set",
      `Spårningsnummer ${tracking} angivet manuellt.`,
      { actor: input.actor },
    );
    return { ok: true };
  });
  // Without a PostNord key nothing will ever tell us the parcel was scanned,
  // so the tracking mail would never go out. Typing the number in then counts
  // as "it is on its way". With a key, PostNord's first scan triggers the mail.
  if (result.ok && !getTracker()) {
    await markShipped(
      { orderId: input.orderId, actor: input.actor, note: "Skickad — spårningsnummer angivet." },
      db,
    );
  }
  return result;
}

/**
 * Throw the current shipment away and queue a fresh booking — the admin's
 * "Boka om" after fixing an address, or after confirming in the portal that
 * no label was created.
 */
export async function rebookShipment(
  input: { orderId: string; actor: string },
  db: Db = getDb(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(shipments)
      .set({ status: "voided", updatedAt: new Date() })
      .where(and(eq(shipments.orderId, input.orderId), LIVE));
    await tx
      .update(orders)
      .set({ fulfillmentStatus: "unfulfilled", attention: null, updatedAt: new Date() })
      .where(
        and(
          eq(orders.id, input.orderId),
          inArray(orders.fulfillmentStatus, ["unfulfilled", "label_created"]),
        ),
      );
    await addOrderEvent(tx, input.orderId, "rebook", "Ny fraktbokning begärd.", {
      actor: input.actor,
    });
    await enqueue(tx, {
      type: "shipment.book",
      orderId: input.orderId,
      // New key each time — the previous booking job is already done.
      dedupeKey: `book:${input.orderId}:${Date.now()}`,
    });
  });
}

export async function markLabelsPrinted(
  shipmentIds: string[],
  db: Db = getDb(),
): Promise<void> {
  if (!shipmentIds.length) return;
  await db
    .update(shipments)
    .set({ printedAt: new Date() })
    .where(inArray(shipments.id, shipmentIds));
}

/**
 * Ask the carrier where each open parcel is and move the order along:
 * first scan → "shipped" (+ on-its-way mail), delivered → "delivered"
 * (+ review request later), returned/refused → flagged for a human.
 */
export async function refreshTracking(
  db: Db = getDb(),
  opts: { limit?: number; minAgeMinutes?: number } = {},
): Promise<{ checked: number; shipped: number; delivered: number; problems: number }> {
  const tracker = getTracker();
  const stats = { checked: 0, shipped: 0, delivered: 0, problems: 0 };
  if (!tracker?.track) return stats;

  const minAge = new Date(Date.now() - (opts.minAgeMinutes ?? 120) * 60_000);
  const rows = await db
    .select({ shipment: shipments, order: orders })
    .from(shipments)
    .innerJoin(orders, eq(orders.id, shipments.orderId))
    .where(
      and(
        eq(shipments.status, "booked"),
        inArray(orders.fulfillmentStatus, ["label_created", "shipped"]),
        inArray(orders.status, ["paid", "partially_refunded"]),
        sql`${shipments.trackingNumber} IS NOT NULL`,
        sql`(${shipments.lastCheckedAt} IS NULL OR ${shipments.lastCheckedAt} < ${minAge.toISOString()}::timestamptz)`,
        // Stop asking about parcels booked more than 45 days ago.
        sql`${shipments.bookedAt} > now() - interval '45 days'`,
      ),
    )
    .limit(opts.limit ?? 40);

  for (const { shipment, order } of rows) {
    try {
      const result = await tracker.track(shipment.trackingNumber!);
      stats.checked += 1;
      await db
        .update(shipments)
        .set({
          lastCheckedAt: new Date(),
          ...(result
            ? {
                lastEventCode: result.code,
                lastEventText: result.text,
                lastEventAt: result.at,
              }
            : {}),
        })
        .where(eq(shipments.id, shipment.id));
      if (!result) continue;

      if (result.state === "in_transit" || result.state === "out_for_delivery") {
        if (
          await markShipped(
            { orderId: order.id, actor: "postnord", note: `PostNord: ${result.text}` },
            db,
          )
        )
          stats.shipped += 1;
      } else if (result.state === "delivered") {
        if (
          await markDelivered(
            { orderId: order.id, actor: "postnord", note: `PostNord: ${result.text}` },
            db,
          )
        )
          stats.delivered += 1;
      } else if (result.state === "problem" && shipment.lastEventCode !== result.code) {
        const text = `PostNord rapporterar problem med leveransen: ${result.text} (${result.code}).`;
        await setAttention(order.id, text, db);
        await addOrderEvent(db, order.id, "delivery_problem", text, { actor: "postnord" });
        stats.problems += 1;
      }
    } catch (err) {
      console.error(`[tracking] ${shipment.trackingNumber}`, err);
    }
  }
  return stats;
}

export { shippingMode };
