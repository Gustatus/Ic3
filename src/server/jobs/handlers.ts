/**
 * What each queued job actually does. A handler either finishes, throws
 * (the job is retried later with a growing delay), or throws
 * PermanentJobError (no retry — a human has to act).
 */
import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { getDb, type Db } from "../db/client";
import {
  campaigns,
  customers,
  messages,
  orderItems,
  orders,
  products,
  refunds,
  reviews,
  shipments,
  variants,
} from "../db/schema";
import { sendEmail } from "../email/send";
import {
  accountWelcome,
  adminAlert,
  adminNewOrder,
  campaignMail,
  clubWelcome,
  contactNotification,
  orderConfirmation,
  orderLink,
  orderShipped,
  refundNotice,
  reviewRequest,
  type Ctx,
} from "../email/templates";
import { createLoginUrl, WELCOME_LINK_MINUTES } from "../accounts";
import { getSettings } from "../settings";
import { bookShipmentForOrder } from "../shipping/book";
import { randomToken } from "../tokens";
import { enqueue, PermanentJobError, promote, type Job, type JobType } from "./queue";

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://ic3sweden.se").replace(/\/$/, "");
}

async function ctx(db: Db): Promise<Ctx> {
  return { settings: await getSettings(db), siteUrl: siteUrl() };
}

async function loadOrder(db: Db, orderId: string | null) {
  if (!orderId) throw new PermanentJobError("Jobbet saknar order.");
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId) });
  if (!order) throw new PermanentJobError("Ordern finns inte längre.");
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const [shipment] = await db
    .select()
    .from(shipments)
    .where(and(eq(shipments.orderId, orderId), ne(shipments.status, "voided")));
  return { order, items, shipment: shipment ?? null };
}

/** Queue a mail to the shop about something that needs a human. */
export async function queueAdminAlert(
  db: Db,
  input: { title: string; message: string; orderId?: string; dedupeKey: string },
): Promise<void> {
  await enqueue(db, {
    type: "email.admin_alert",
    orderId: input.orderId,
    payload: { title: input.title, message: input.message },
    dedupeKey: input.dedupeKey,
  });
}

type Handler = (job: Job, db: Db) => Promise<void>;

const handlers: Record<JobType, Handler> = {
  /* ---- Shipping ---- */

  "shipment.book": async (job, db) => {
    const { order } = await loadOrder(db, job.orderId);
    const result = await bookShipmentForOrder(order.id, db);

    if (result.outcome === "retry_later") {
      // Carrier busy — nothing happened, so the normal retry schedule applies.
      throw new Error(result.message ?? "PostNord är upptaget.");
    }
    if (result.outcome === "failed" || result.outcome === "needs_review") {
      await queueAdminAlert(db, {
        title: `Fraktsedel saknas för order #${order.number}`,
        message: result.message ?? "Fraktsedeln kunde inte skapas.",
        orderId: order.id,
        dedupeKey: `alert:label:${order.id}:${job.id}`,
      });
    }
    // Whatever happened, the customer's confirmation and the shop's
    // notification can go out now — they describe the label status as it is.
    await promote(`email:confirmation:${order.id}`, db);
    await promote(`email:admin-new:${order.id}`, db);
  },

  "shipment.track": async () => {
    // Tracking runs from the scheduled tick (refreshTracking), not per job.
  },

  /* ---- Customer mail ---- */

  "email.order_confirmation": async (job, db) => {
    const { order, items, shipment } = await loadOrder(db, job.orderId);
    const mail = orderConfirmation(await ctx(db), order, items, shipment);
    await sendEmail(
      {
        to: order.email,
        ...mail,
        template: "order_confirmation",
        orderId: order.id,
        customerId: order.customerId ?? undefined,
        dedupeKey: `order-confirmation:${order.id}`,
      },
      db,
    );
  },

  "email.shipped": async (job, db) => {
    const { order, shipment } = await loadOrder(db, job.orderId);
    const mail = orderShipped(await ctx(db), order, shipment);
    await sendEmail(
      {
        to: order.email,
        ...mail,
        template: "order_shipped",
        orderId: order.id,
        customerId: order.customerId ?? undefined,
        dedupeKey: `order-shipped:${order.id}`,
      },
      db,
    );
  },

  "email.order_link": async (job, db) => {
    const { order } = await loadOrder(db, job.orderId);
    const mail = orderLink(await ctx(db), order);
    await sendEmail(
      {
        to: order.email,
        ...mail,
        template: "order_link",
        orderId: order.id,
        // One per order and hour — the form cannot be used to flood an inbox.
        dedupeKey: job.dedupeKey ? `mail:${job.dedupeKey}` : undefined,
      },
      db,
    );
  },

  "email.review_request": async (job, db) => {
    const { order, items } = await loadOrder(db, job.orderId);
    // No review request for an order that was refunded in the meantime.
    if (order.status === "refunded" || order.fulfillmentStatus === "returned") return;
    const c = await ctx(db);

    const seen = new Set<string>();
    const links: { title: string; reviewUrl: string }[] = [];
    for (const item of items) {
      if (!item.productId || seen.has(item.productId)) continue;
      seen.add(item.productId);
      const product = await db.query.products.findFirst({
        where: eq(products.id, item.productId),
      });
      if (!product) continue;
      await db
        .insert(reviews)
        .values({
          productId: product.id,
          orderId: order.id,
          customerId: order.customerId,
          token: randomToken(18),
          verified: true,
          displayName: order.shipFirstName,
        })
        .onConflictDoNothing();
      const review = await db.query.reviews.findFirst({
        where: and(eq(reviews.orderId, order.id), eq(reviews.productId, product.id)),
      });
      // Already written (or rejected) — do not ask again.
      if (!review || review.status !== "requested") continue;
      links.push({ title: product.title, reviewUrl: `${c.siteUrl}/recension/${review.token}` });
    }
    if (!links.length) return;
    const mail = reviewRequest(c, order, links);
    await sendEmail(
      {
        to: order.email,
        ...mail,
        template: "review_request",
        orderId: order.id,
        customerId: order.customerId ?? undefined,
        dedupeKey: `review-request:${order.id}`,
      },
      db,
    );
  },

  "email.refund": async (job, db) => {
    const { order } = await loadOrder(db, job.orderId);
    const refundId = String(job.payload.refundId ?? "");
    const refund = await db.query.refunds.findFirst({ where: eq(refunds.id, refundId) });
    if (!refund) throw new PermanentJobError("Återbetalningen finns inte.");
    const mail = refundNotice(await ctx(db), order, refund.amountOre, refund.reason);
    await sendEmail(
      {
        to: order.email,
        ...mail,
        template: "refund",
        orderId: order.id,
        dedupeKey: `refund:${refund.id}`,
      },
      db,
    );
  },

  "email.account_welcome": async (job, db) => {
    const { order } = await loadOrder(db, job.orderId);
    const customerId = String(job.payload.customerId ?? order.customerId ?? "");
    const customer = await db.query.customers.findFirst({ where: eq(customers.id, customerId) });
    if (!customer) throw new PermanentJobError("Kunden finns inte.");
    const c = await ctx(db);
    const url = await createLoginUrl(customer.id, WELCOME_LINK_MINUTES, db);
    const mail = accountWelcome(c, order, url, WELCOME_LINK_MINUTES);
    await sendEmail(
      {
        to: customer.email,
        ...mail,
        template: "account_welcome",
        customerId: customer.id,
        orderId: order.id,
        dedupeKey: `account-welcome:${order.id}`,
      },
      db,
    );
  },

  "email.club_welcome": async (job, db) => {
    const customerId = String(job.payload.customerId ?? "");
    const customer = await db.query.customers.findFirst({
      where: eq(customers.id, customerId),
    });
    if (!customer) throw new PermanentJobError("Kunden finns inte.");
    // They may have opted out between signing up and this job running.
    if (!customer.marketingConsent || customer.unsubscribedAt) return;
    const c = await ctx(db);
    const unsubscribeUrl = `${c.siteUrl}/api/unsubscribe/${customer.unsubscribeToken}`;
    const mail = clubWelcome(c, `${c.siteUrl}/avregistrera/${customer.unsubscribeToken}`);
    await sendEmail(
      {
        to: customer.email,
        ...mail,
        template: "club_welcome",
        customerId: customer.id,
        dedupeKey: `club-welcome:${customer.id}`,
        unsubscribeUrl,
      },
      db,
    );
  },

  /* ---- Internal mail ---- */

  "email.admin_new_order": async (job, db) => {
    const { order, items, shipment } = await loadOrder(db, job.orderId);
    const c = await ctx(db);
    const label =
      shipment?.status === "booked" && shipment.labelPdf ? shipment.labelPdf : null;
    const mail = adminNewOrder(c, order, items, shipment, { labelAttached: Boolean(label) });
    await sendEmail(
      {
        to: c.settings.notifyEmail,
        ...mail,
        template: "admin_new_order",
        orderId: order.id,
        dedupeKey: `admin-new-order:${order.id}`,
        replyTo: order.email,
        attachments: label
          ? [{ filename: `fraktsedel-${order.number}.pdf`, content: label }]
          : undefined,
      },
      db,
    );
  },

  "email.admin_alert": async (job, db) => {
    const c = await ctx(db);
    const title = String(job.payload.title ?? "Åtgärd krävs");
    const message = String(job.payload.message ?? "");
    const mail = adminAlert(c, {
      title,
      message,
      url: job.orderId ? `${c.siteUrl}/admin/ordrar/${job.orderId}` : `${c.siteUrl}/admin`,
    });
    await sendEmail(
      {
        to: c.settings.notifyEmail,
        ...mail,
        template: "admin_alert",
        orderId: job.orderId ?? undefined,
        dedupeKey: job.dedupeKey ? `mail:${job.dedupeKey}` : undefined,
      },
      db,
    );
  },

  "email.contact_notification": async (job, db) => {
    const id = String(job.payload.messageId ?? "");
    const msg = await db.query.messages.findFirst({ where: eq(messages.id, id) });
    if (!msg) throw new PermanentJobError("Meddelandet finns inte.");
    const c = await ctx(db);
    const mail = contactNotification(c, msg);
    await sendEmail(
      {
        to: c.settings.notifyEmail,
        ...mail,
        template: "contact_notification",
        dedupeKey: `contact:${msg.id}`,
        replyTo: msg.email,
      },
      db,
    );
  },

  "alert.low_stock": async (job, db) => {
    const variantId = String(job.payload.variantId ?? "");
    const [row] = await db
      .select({ variant: variants, product: products })
      .from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(eq(variants.id, variantId));
    if (!row) return;
    const available = row.variant.stockOnHand - row.variant.stockReserved;
    if (available > row.variant.lowStockThreshold) return;
    const c = await ctx(db);
    const mail = adminAlert(c, {
      title: available <= 0 ? `Slut i lager: ${row.product.title}` : `Lågt lager: ${row.product.title}`,
      message: `${row.product.title} (${row.variant.sku}) har ${available} st kvar att sälja. Gränsen för varning är ${row.variant.lowStockThreshold} st.`,
      url: `${c.siteUrl}/admin/lager`,
      urlLabel: "Öppna lagret",
    });
    await sendEmail(
      {
        to: c.settings.notifyEmail,
        ...mail,
        template: "low_stock",
        dedupeKey: job.dedupeKey ? `mail:${job.dedupeKey}` : undefined,
      },
      db,
    );
  },

  /* ---- Campaigns ---- */

  "campaign.send": async (job, db) => {
    const campaignId = String(job.payload.campaignId ?? "");
    const customerId = String(job.payload.customerId ?? "");
    const campaign = await db.query.campaigns.findFirst({
      where: eq(campaigns.id, campaignId),
    });
    const customer = await db.query.customers.findFirst({
      where: eq(customers.id, customerId),
    });
    if (!campaign || !customer) throw new PermanentJobError("Utskick eller mottagare saknas.");
    // Checked at send time, not at queue time — an opt-out in between counts.
    if (!customer.marketingConsent || customer.unsubscribedAt) return;
    const c = await ctx(db);
    const unsubscribeUrl = `${c.siteUrl}/api/unsubscribe/${customer.unsubscribeToken}`;
    const mail = campaignMail(c, campaign, `${c.siteUrl}/avregistrera/${customer.unsubscribeToken}`);
    await sendEmail(
      {
        to: customer.email,
        ...mail,
        template: "campaign",
        customerId: customer.id,
        campaignId: campaign.id,
        dedupeKey: `campaign:${campaign.id}:${customer.id}`,
        unsubscribeUrl,
      },
      db,
    );
  },
};

export async function runHandler(job: Job, db: Db = getDb()): Promise<void> {
  const handler = handlers[job.type as JobType];
  if (!handler) throw new PermanentJobError(`Okänd jobbtyp: ${job.type}`);
  await handler(job, db);
}
