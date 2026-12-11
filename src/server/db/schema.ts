/**
 * Database schema for the self-hosted IC3 shop.
 *
 * Conventions:
 * - All money is integer öre (29900 = 299,00 kr). Never floats.
 * - VAT rates are basis points (2500 = 25 %). Prices are stored VAT-inclusive,
 *   which is what Swedish consumers see and pay.
 * - Timestamps are timestamptz in UTC.
 * - Every state the business cares about (paid, booked, shipped) is a column
 *   with a guarded transition, not something derived from a third party.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

const createdAt = timestamp("created_at", { withTimezone: true })
  .notNull()
  .defaultNow();
const updatedAt = timestamp("updated_at", { withTimezone: true })
  .notNull()
  .defaultNow();

export type StoredImage = {
  url: string;
  altText: string | null;
  width?: number;
  height?: number;
};

/* ------------------------------------------------------------------------ *
 * Catalog
 * ------------------------------------------------------------------------ */

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  handle: text("handle").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  story: text("story"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  collectionHandles: text("collection_handles")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** active = visible and sellable, draft = hidden, archived = kept for history. */
  status: text("status", { enum: ["active", "draft", "archived"] })
    .notNull()
    .default("draft"),
  images: jsonb("images").$type<StoredImage[]>().notNull().default([]),
  turntableImages: jsonb("turntable_images").$type<StoredImage[]>(),
  optionNames: text("option_names")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  vatRateBp: integer("vat_rate_bp").notNull().default(2500),
  position: integer("position").notNull().default(0),
  createdAt,
  updatedAt,
});

export const variants = pgTable(
  "variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull().unique(),
    title: text("title").notNull(),
    options: jsonb("options")
      .$type<{ name: string; value: string }[]>()
      .notNull()
      .default([]),
    priceOre: integer("price_ore").notNull(),
    weightGrams: integer("weight_grams").notNull().default(0),
    /** Physical units on the shelf. */
    stockOnHand: integer("stock_on_hand").notNull().default(0),
    /** Units held by unpaid checkouts. Available = on hand − reserved. */
    stockReserved: integer("stock_reserved").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(10),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("variants_product_idx").on(t.productId),
    // The database refuses to oversell even if application code has a bug.
    check("variants_stock_nonneg", sql`${t.stockOnHand} >= 0`),
    check("variants_reserved_nonneg", sql`${t.stockReserved} >= 0`),
    check("variants_price_nonneg", sql`${t.priceOre} >= 0`),
  ],
);

export const collections = pgTable("collections", {
  handle: text("handle").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  position: integer("position").notNull().default(0),
});

/** Append-only ledger: every change to stock_on_hand has a row and a reason. */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason", {
      enum: ["sale", "refund_restock", "restock", "adjustment", "import"],
    }).notNull(),
    orderId: uuid("order_id"),
    note: text("note"),
    actor: text("actor").notNull().default("system"),
    createdAt,
  },
  (t) => [index("stock_movements_variant_idx").on(t.variantId, t.createdAt)],
);

/* ------------------------------------------------------------------------ *
 * Customers
 * ------------------------------------------------------------------------ */

export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Always stored lower-cased and trimmed. */
  email: text("email").notNull().unique(),
  firstName: text("first_name"),
  lastName: text("last_name"),
  phone: text("phone"),
  /** True only while the person currently accepts marketing e-mail. */
  marketingConsent: boolean("marketing_consent").notNull().default(false),
  consentAt: timestamp("consent_at", { withTimezone: true }),
  consentSource: text("consent_source"),
  /** Set when they opt out. An opted-out address is never re-subscribed by import. */
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  clubMember: boolean("club_member").notNull().default(false),
  clubJoinedAt: timestamp("club_joined_at", { withTimezone: true }),
  /** Random token used in unsubscribe links — no login needed to opt out. */
  unsubscribeToken: text("unsubscribe_token").notNull().unique(),
  notes: text("notes"),
  source: text("source").notNull().default("checkout"),
  /** Id in the previous system (Shopify gid) for imported customers. */
  externalId: text("external_id").unique(),
  createdAt,
  updatedAt,
});

/* ------------------------------------------------------------------------ *
 * Orders
 * ------------------------------------------------------------------------ */

/** Starts above the Shopify-era numbers (#1001–#10xx) so they never collide. */
export const orderNumberSeq = pgSequence("order_number_seq", {
  startWith: 1100,
  increment: 1,
});

export const ORDER_STATUSES = [
  "pending", // created, waiting for payment; stock is reserved
  "paid",
  "cancelled", // never paid (abandoned, failed, expired)
  "partially_refunded",
  "refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const FULFILLMENT_STATUSES = [
  "unfulfilled",
  "label_created",
  "shipped",
  "delivered",
  "returned",
] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number")
      .notNull()
      .unique()
      .default(sql`nextval('order_number_seq')`),
    /** Unguessable id used in the customer's order-status link. */
    publicToken: text("public_token").notNull().unique(),
    /** Client-generated id per checkout attempt — makes order creation idempotent. */
    checkoutKey: text("checkout_key").unique(),
    status: text("status", { enum: ORDER_STATUSES }).notNull().default("pending"),
    fulfillmentStatus: text("fulfillment_status", { enum: FULFILLMENT_STATUSES })
      .notNull()
      .default("unfulfilled"),
    /** Set when something needs a human: oversold, amount mismatch, dispute. */
    attention: text("attention"),

    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    phone: text("phone"),
    shipFirstName: text("ship_first_name").notNull(),
    shipLastName: text("ship_last_name").notNull(),
    shipAddress1: text("ship_address1").notNull(),
    shipAddress2: text("ship_address2"),
    shipPostalCode: text("ship_postal_code").notNull(),
    shipCity: text("ship_city").notNull(),
    shipCountry: text("ship_country").notNull().default("SE"),

    shippingMethod: text("shipping_method").notNull(),
    shippingLabel: text("shipping_label").notNull(),
    currency: text("currency").notNull().default("SEK"),
    subtotalOre: integer("subtotal_ore").notNull(),
    shippingOre: integer("shipping_ore").notNull(),
    totalOre: integer("total_ore").notNull(),
    /** VAT contained in total_ore (prices are VAT-inclusive). 0 if not VAT-registered. */
    vatOre: integer("vat_ore").notNull(),
    refundedOre: integer("refunded_ore").notNull().default(0),
    /** Code the customer used, as it was spelled when the order was made. */
    discountCode: text("discount_code"),
    /** Taken off the goods. total_ore is already net of it. */
    discountOre: integer("discount_ore").notNull().default(0),

    paymentProvider: text("payment_provider"),
    paymentRef: text("payment_ref"),
    paymentMethod: text("payment_method"),
    marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
    /** Customer chose "Skapa konto" in the checkout: mail a login link once paid. */
    createAccount: boolean("create_account").notNull().default(false),
    termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
    customerNote: text("customer_note"),
    internalNote: text("internal_note"),
    source: text("source", { enum: ["web", "import", "manual"] })
      .notNull()
      .default("web"),
    /** Order name in the previous system, e.g. "#1037". */
    externalRef: text("external_ref").unique(),

    reservationExpiresAt: timestamp("reservation_expires_at", {
      withTimezone: true,
    }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("orders_status_idx").on(t.status, t.fulfillmentStatus),
    index("orders_created_idx").on(t.createdAt),
    index("orders_email_idx").on(t.email),
    index("orders_payment_ref_idx").on(t.paymentRef),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** Null for imported history where the variant no longer exists. */
    variantId: uuid("variant_id").references(() => variants.id, {
      onDelete: "set null",
    }),
    productId: uuid("product_id"),
    productHandle: text("product_handle"),
    sku: text("sku"),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    imageUrl: text("image_url"),
    quantity: integer("quantity").notNull(),
    unitPriceOre: integer("unit_price_ore").notNull(),
    lineTotalOre: integer("line_total_ore").notNull(),
    vatRateBp: integer("vat_rate_bp").notNull().default(2500),
    weightGrams: integer("weight_grams").notNull().default(0),
  },
  (t) => [index("order_items_order_idx").on(t.orderId)],
);

/** Human-readable timeline per order — what happened, when, and who did it. */
export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    actor: text("actor").notNull().default("system"),
    data: jsonb("data"),
    createdAt,
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.createdAt)],
);

export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    amountOre: integer("amount_ore").notNull(),
    reason: text("reason"),
    restocked: boolean("restocked").notNull().default(false),
    status: text("status", { enum: ["pending", "succeeded", "failed"] })
      .notNull()
      .default("pending"),
    providerRef: text("provider_ref").unique(),
    actor: text("actor").notNull().default("admin"),
    error: text("error"),
    createdAt,
  },
  (t) => [index("refunds_order_idx").on(t.orderId)],
);

/* ------------------------------------------------------------------------ *
 * Shipping
 * ------------------------------------------------------------------------ */

export const SHIPMENT_STATUSES = [
  "pending", // row exists, carrier not called yet
  "booking", // carrier call in flight — if we find this later, a human decides
  "awaiting_manual", // manual mode: someone books in the portal and enters tracking
  "booked", // label + tracking number saved
  "failed", // carrier rejected it (bad address etc.) — needs a fix, then retry
  "needs_review", // outcome unknown (timeout mid-call) — never auto-rebooked
  "voided", // replaced by a new shipment
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const shipments = pgTable(
  "shipments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    carrier: text("carrier").notNull(),
    service: text("service"),
    status: text("status", { enum: SHIPMENT_STATUSES }).notNull().default("pending"),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    labelPdf: bytea("label_pdf"),
    labelFormat: text("label_format"),
    weightGrams: integer("weight_grams"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    carrierResponse: jsonb("carrier_response"),
    lastEventCode: text("last_event_code"),
    lastEventText: text("last_event_text"),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    bookedAt: timestamp("booked_at", { withTimezone: true }),
    printedAt: timestamp("printed_at", { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [
    // One live shipment per order. This is the guard that makes a retried
    // booking job unable to buy a second label.
    uniqueIndex("shipments_one_live_per_order")
      .on(t.orderId)
      .where(sql`status <> 'voided'`),
    index("shipments_tracking_idx").on(t.trackingNumber),
  ],
);

/* ------------------------------------------------------------------------ *
 * Reliability: webhooks, jobs, e-mail log
 * ------------------------------------------------------------------------ */

/** A provider event id can be inserted once. Second delivery = duplicate. */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

export const JOB_STATUSES = ["queued", "running", "done", "dead"] as const;

/**
 * Outbox. Side effects (carrier booking, e-mail) are never done inside the
 * payment transaction — they are queued in it and run afterwards, so a crash
 * half-way leaves a job to retry instead of a lost order.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    orderId: uuid("order_id"),
    status: text("status", { enum: JOB_STATUSES }).notNull().default("queued"),
    /** Same key can only be queued once — enqueueing is idempotent. */
    dedupeKey: text("dedupe_key").unique(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt,
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("jobs_due_idx").on(t.status, t.runAfter)],
);

export const emails = pgTable(
  "emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    toAddress: text("to_address").notNull(),
    template: text("template").notNull(),
    subject: text("subject").notNull(),
    orderId: uuid("order_id"),
    customerId: uuid("customer_id"),
    campaignId: uuid("campaign_id"),
    /** sent = accepted by the provider. logged = no provider configured (dev). */
    status: text("status", { enum: ["sending", "sent", "failed", "logged"] })
      .notNull()
      .default("sending"),
    providerId: text("provider_id"),
    error: text("error"),
    /** e.g. "order-confirmation:<orderId>" — the same mail is never sent twice. */
    dedupeKey: text("dedupe_key").unique(),
    /** Kept for dev/preview so a mail can be inspected without a provider. */
    html: text("html"),
    createdAt,
  },
  (t) => [
    index("emails_order_idx").on(t.orderId),
    index("emails_created_idx").on(t.createdAt),
  ],
);

/* ------------------------------------------------------------------------ *
 * Reviews, messages, campaigns
 * ------------------------------------------------------------------------ */

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    /** Token in the review-request link. One request per order and product. */
    token: text("token").notNull().unique(),
    /** requested = mail sent, nothing written yet. */
    status: text("status", {
      enum: ["requested", "pending", "approved", "rejected"],
    })
      .notNull()
      .default("requested"),
    rating: integer("rating"),
    title: text("title"),
    body: text("body"),
    displayName: text("display_name"),
    /** True when the review came through a link tied to a paid order. */
    verified: boolean("verified").notNull().default(false),
    reply: text("reply"),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt,
  },
  (t) => [
    index("reviews_product_idx").on(t.productId, t.status),
    uniqueIndex("reviews_order_product_uq").on(t.orderId, t.productId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    topic: text("topic").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["new", "handled"] }).notNull().default("new"),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt,
  },
  (t) => [index("messages_status_idx").on(t.status, t.createdAt)],
);

export const campaigns = pgTable("campaigns", {
  id: uuid("id").primaryKey().defaultRandom(),
  subject: text("subject").notNull(),
  preheader: text("preheader").notNull().default(""),
  heading: text("heading").notNull().default(""),
  body: text("body").notNull().default(""),
  ctaLabel: text("cta_label"),
  ctaUrl: text("cta_url"),
  audience: text("audience", { enum: ["club", "subscribers", "buyers"] })
    .notNull()
    .default("club"),
  status: text("status", { enum: ["draft", "sending", "sent"] })
    .notNull()
    .default("draft"),
  recipientCount: integer("recipient_count").notNull().default(0),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt,
  updatedAt,
});

/* ------------------------------------------------------------------------ *
 * Discount codes
 * ------------------------------------------------------------------------ */

export const DISCOUNT_KINDS = ["percent", "fixed", "free_shipping"] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

/**
 * A code is never counted with a counter column: how many times it has been
 * used is the number of orders that carry it and were not cancelled. A
 * pending order holds its use until it is paid or released.
 */
export const discountCodes = pgTable("discount_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stored upper-cased; customers may type it in any case. */
  code: text("code").notNull().unique(),
  kind: text("kind", { enum: DISCOUNT_KINDS }).notNull(),
  /** percent: whole per cent (1–100). fixed: öre. free_shipping: unused (0). */
  value: integer("value").notNull().default(0),
  /** Goods value (before the discount) the basket must reach. */
  minSubtotalOre: integer("min_subtotal_ore").notNull().default(0),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  /** Null = unlimited. */
  maxUses: integer("max_uses"),
  oncePerCustomer: boolean("once_per_customer").notNull().default(false),
  active: boolean("active").notNull().default(true),
  note: text("note"),
  createdAt,
  updatedAt,
});

/* ------------------------------------------------------------------------ *
 * Customer accounts — login by mailed link, no passwords
 * ------------------------------------------------------------------------ */

/** One-time login links. Only the hash is stored; the link itself is mailed. */
export const customerLoginTokens = pgTable(
  "customer_login_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt,
  },
  (t) => [index("login_tokens_customer_idx").on(t.customerId)],
);

/** Logged-in browsers. Deleting the row logs that browser out for real. */
export const customerSessions = pgTable(
  "customer_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt,
  },
  (t) => [index("customer_sessions_customer_idx").on(t.customerId)],
);

/* ------------------------------------------------------------------------ *
 * Admin: settings, audit, throttling
 * ------------------------------------------------------------------------ */

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt,
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    data: jsonb("data"),
    ip: text("ip"),
    createdAt,
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

/** Durable counters — the in-memory limiter does not survive serverless. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});
