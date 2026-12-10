"use server";

/**
 * Allt admin kan ÄNDRA. Varje åtgärd går samma väg:
 *
 *   run() → requireAdmin("action") → validera indata → ladda raden →
 *   anropa domänfunktionen → audit() → revalidatePath
 *
 * Server Actions har inbyggd ursprungskontroll (Origin måste matcha Host),
 * vilket är CSRF-skyddet. Ingen åtgärd litar på ett id från formuläret utan
 * att först läsa raden ur databasen.
 */
import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/server/audit";
import { sendCampaign, sendCampaignTest } from "@/server/campaigns";
import { anonymizeCustomer, unsubscribe } from "@/server/customers";
import { normalizeCode } from "@/server/discounts";
import { parseStockholm } from "@/server/stockholm-time";
import { getDb, isDbConfigured } from "@/server/db/client";
import {
  campaigns,
  customers,
  discountCodes,
  jobs,
  messages,
  orders,
  products,
  reviews,
  shipments,
  variants,
} from "@/server/db/schema";
import { isEmailConfigured } from "@/server/email/send";
import { campaignMail } from "@/server/email/templates";
import { importFromShopify } from "@/server/import/shopify";
import { adjustStock } from "@/server/inventory";
import { siteUrl } from "@/server/jobs/handlers";
import { retryJob } from "@/server/jobs/queue";
import { runDueJobs } from "@/server/jobs/runner";
import { setMessageHandled } from "@/server/messages";
import { formatOre, parseKronor } from "@/server/money";
import { addOrderEvent } from "@/server/orders/events";
import { refundOrder } from "@/server/orders/refund";
import {
  cancelPendingOrder,
  markDelivered,
  markShipped,
  RefundError,
  setAttention,
} from "@/server/orders/transitions";
import { providerById } from "@/server/payments";
import { moderateReview, replyToReview } from "@/server/reviews";
import { getSettings, saveSettings, type ShippingMethod } from "@/server/settings";
import {
  normalizeEmail,
  normalizePhone,
  normalizePostalCode,
  validateAddress,
} from "@/server/shipping/address";
import { rebookShipment, setManualTracking } from "@/server/shipping/book";

import type { ActionState } from "./action-types";
import { AdminAuthError, requestIp, requireAdmin } from "./auth";

const ACTOR = "admin";

/** Gemensam ram: inloggning, databas, felhantering. */
async function run(fn: () => Promise<ActionState>): Promise<ActionState> {
  try {
    await requireAdmin("action");
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return { ok: false, error: "Du är inte inloggad längre. Ladda om sidan och logga in igen." };
    }
    throw err;
  }
  if (!isDbConfigured) return { ok: false, error: "Databasen är inte kopplad ännu." };
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RefundError) return { ok: false, error: err.message };
    console.error("[admin] åtgärd misslyckades", err);
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Något gick fel: ${detail.slice(0, 300)}` };
  }
}

async function log(action: string, entity: string, entityId: string, data?: unknown) {
  await audit({ actor: ACTOR, action, entity, entityId, data, ip: requestIp() });
}

function refresh() {
  // Hela admin läser färska data; räknarna i menyn följer med.
  revalidatePath("/admin", "layout");
}

const uuid = z.uuid();
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

async function loadOrder(fd: FormData) {
  const id = uuid.safeParse(fd.get("orderId"));
  if (!id.success) return null;
  const order = await getDb().query.orders.findFirst({ where: eq(orders.id, id.data) });
  return order ?? null;
}

const NO_ORDER: ActionState = { ok: false, error: "Ordern finns inte." };

/* ------------------------------------------------------------------------ *
 * Order: leverans
 * ------------------------------------------------------------------------ */

export async function markShippedAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    const done = await markShipped({
      orderId: order.id,
      actor: ACTOR,
      note: "Markerad som skickad i admin.",
    });
    if (!done) {
      return {
        ok: false,
        error: "Ordern kan inte markeras som skickad — den är redan skickad eller inte betald.",
      };
    }
    await log("order.mark_shipped", "order", order.id, { number: order.number });
    await runDueJobs({ orderId: order.id, budgetMs: 8000 });
    refresh();
    return { ok: true, message: `#${order.number} skickad — kunden får sitt mejl.` };
  });
}

export async function markDeliveredAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    const done = await markDelivered({
      orderId: order.id,
      actor: ACTOR,
      note: "Markerad som levererad i admin.",
    });
    if (!done) return { ok: false, error: "Ordern kan inte markeras som levererad i sitt nuvarande läge." };
    await log("order.mark_delivered", "order", order.id, { number: order.number });
    await runDueJobs({ orderId: order.id, budgetMs: 8000 });
    refresh();
    return { ok: true, message: `#${order.number} markerad som levererad.` };
  });
}

export async function setTrackingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    if (!["paid", "partially_refunded"].includes(order.status)) {
      return { ok: false, error: "Spårningsnummer kan bara anges på en betald order." };
    }
    const result = await setManualTracking({
      orderId: order.id,
      trackingNumber: str(fd, "trackingNumber"),
      actor: ACTOR,
    });
    if (!result.ok) return { ok: false, error: result.message ?? "Spårningsnumret kunde inte sparas." };
    await log("order.set_tracking", "order", order.id, { number: order.number });

    if (fd.get("alsoShip") === "1") {
      const marked = await markShipped({
        orderId: order.id,
        actor: ACTOR,
        note: "Markerad som skickad i admin.",
      });
      if (marked) await log("order.mark_shipped", "order", order.id, { number: order.number });
    }
    await runDueJobs({ orderId: order.id, budgetMs: 8000 });
    refresh();
    // Utan PostNord-nyckel markerar setManualTracking själv ordern som skickad
    // (inget annat skulle någonsin utlösa spårningsmejlet). Läs därför läget
    // ur databasen i stället för att anta vad som hände.
    const after = await getDb().query.orders.findFirst({ where: eq(orders.id, order.id) });
    const shipped = after?.fulfillmentStatus === "shipped" || after?.fulfillmentStatus === "delivered";
    return {
      ok: true,
      message: shipped
        ? `Spårningsnummer sparat och #${order.number} skickad — kunden får sitt mejl.`
        : "Spårningsnummer sparat. Kunden får sitt mejl när PostNord skannat paketet eller när du markerar ordern som skickad.",
    };
  });
}

export async function rebookAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    if (!["paid", "partially_refunded"].includes(order.status)) {
      return { ok: false, error: "Bara betalda ordrar kan få en fraktsedel." };
    }
    if (!["unfulfilled", "label_created"].includes(order.fulfillmentStatus)) {
      return { ok: false, error: "Ordern är redan skickad." };
    }
    await rebookShipment({ orderId: order.id, actor: ACTOR });
    await log("order.rebook_label", "order", order.id, { number: order.number });
    await runDueJobs({ orderId: order.id, budgetMs: 12_000 });
    refresh();

    const [live] = await getDb()
      .select({
        status: shipments.status,
        tracking: shipments.trackingNumber,
        error: shipments.error,
      })
      .from(shipments)
      .where(and(eq(shipments.orderId, order.id), ne(shipments.status, "voided")));
    if (live?.status === "booked") {
      return { ok: true, message: `Ny fraktsedel bokad. Spårningsnummer ${live.tracking ?? "—"}.` };
    }
    if (live?.status === "awaiting_manual") {
      return {
        ok: true,
        message: "Ordern väntar nu på manuell bokning — boka i PostNord Portal och ange spårningsnumret.",
      };
    }
    if (live?.status === "failed" || live?.status === "needs_review") {
      return { ok: false, error: `Bokningen gick inte igenom: ${live.error ?? "okänt fel"}` };
    }
    return { ok: true, message: "Ny bokning är köad och körs strax." };
  });
}

export async function updateAddressAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    if (!["unfulfilled", "label_created"].includes(order.fulfillmentStatus)) {
      return { ok: false, error: "Ordern är redan skickad — adressen kan inte ändras." };
    }
    if (!["pending", "paid", "partially_refunded"].includes(order.status)) {
      return { ok: false, error: "Ordern är avslutad — adressen kan inte ändras." };
    }
    const input = {
      firstName: str(fd, "firstName"),
      lastName: str(fd, "lastName"),
      address1: str(fd, "address1"),
      address2: str(fd, "address2"),
      postalCode: str(fd, "postalCode"),
      city: str(fd, "city"),
      phone: str(fd, "phone"),
      email: str(fd, "email"),
    };
    // Admin avgör själv om en adress utan husnummer är rätt.
    const issues = validateAddress(input, { allowNoHouseNumber: true });
    if (issues.length) return { ok: false, error: issues.map((i) => i.message).join(" ") };

    await getDb()
      .update(orders)
      .set({
        shipFirstName: input.firstName,
        shipLastName: input.lastName,
        shipAddress1: input.address1,
        shipAddress2: input.address2 || null,
        shipPostalCode: normalizePostalCode(input.postalCode)!,
        shipCity: input.city,
        phone: normalizePhone(input.phone)!,
        email: normalizeEmail(input.email)!,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
    await addOrderEvent(getDb(), order.id, "address_changed", "Leveransuppgifterna ändrades i admin.", {
      actor: ACTOR,
      data: {
        before: {
          name: `${order.shipFirstName} ${order.shipLastName}`,
          address1: order.shipAddress1,
          address2: order.shipAddress2,
          postalCode: order.shipPostalCode,
          city: order.shipCity,
        },
      },
    });
    await log("order.update_address", "order", order.id, { number: order.number });
    refresh();
    return {
      ok: true,
      message:
        order.fulfillmentStatus === "label_created"
          ? "Sparat. Obs: fraktsedeln är redan skapad med den gamla adressen — boka om den."
          : "Leveransuppgifterna är sparade.",
    };
  });
}

/* ------------------------------------------------------------------------ *
 * Order: pengar och status
 * ------------------------------------------------------------------------ */

export async function refundAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    const amountOre = parseKronor(str(fd, "amount"));
    if (amountOre === null || amountOre <= 0) {
      return { ok: false, error: "Ange beloppet i kronor, t.ex. 348 eller 49,50." };
    }
    if (fd.get("confirm") !== "on") {
      return { ok: false, error: "Bocka i att du vill genomföra återbetalningen." };
    }
    const reason = str(fd, "reason").slice(0, 200);
    const restock = fd.get("restock") === "on";
    await refundOrder({
      orderId: order.id,
      amountOre,
      reason: reason || undefined,
      restock,
      actor: ACTOR,
    });
    await log("order.refund", "order", order.id, {
      number: order.number,
      amountOre,
      restock,
      reason: reason || null,
    });
    await runDueJobs({ orderId: order.id, budgetMs: 8000 });
    refresh();
    revalidatePath("/", "layout"); // lagersaldot på produktsidan kan ha ändrats
    return {
      ok: true,
      message: `${formatOre(amountOre)} återbetalat${restock ? " och varorna är återförda till lager" : ""}. Kunden får ett mejl.`,
    };
  });
}

export async function cancelOrderAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    if (order.status !== "pending") {
      return { ok: false, error: "Bara obetalda ordrar kan avbrytas. En betald order återbetalas i stället." };
    }
    // Stoppa betalningen hos leverantören så att den inte kan slutföras i efterhand.
    if (order.paymentRef) {
      const provider = providerById(order.paymentProvider);
      const result = await provider?.cancel(order.paymentRef).catch(() => null);
      if (result === "already_paid" || result === "in_progress") {
        return {
          ok: false,
          error: "Betalningen är redan på väg in — ordern kan inte avbrytas. Vänta en minut och ladda om.",
        };
      }
    }
    const done = await cancelPendingOrder(getDb(), order.id, "Avbruten i admin.", ACTOR);
    if (!done) return { ok: false, error: "Ordern var inte längre obetald." };
    await log("order.cancel", "order", order.id, { number: order.number });
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: `#${order.number} avbruten och lagret frisläppt.` };
  });
}

export async function clearAttentionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    if (!order.attention) return { ok: true, message: "Ingen markering att ta bort." };
    await setAttention(order.id, null);
    await addOrderEvent(getDb(), order.id, "attention_cleared", `Markeringen "${order.attention.slice(0, 200)}" bockades av i admin.`, {
      actor: ACTOR,
    });
    await log("order.clear_attention", "order", order.id, { number: order.number });
    refresh();
    return { ok: true, message: "Markerad som åtgärdad." };
  });
}

export async function saveNoteAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const order = await loadOrder(fd);
    if (!order) return NO_ORDER;
    const note = str(fd, "note").slice(0, 2000);
    await getDb()
      .update(orders)
      .set({ internalNote: note || null, updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    await log("order.note", "order", order.id, { number: order.number });
    refresh();
    return { ok: true, message: "Anteckningen är sparad." };
  });
}

/* ------------------------------------------------------------------------ *
 * Lager och produkter
 * ------------------------------------------------------------------------ */

export async function adjustStockAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("variantId"));
    if (!id.success) return { ok: false, error: "Varianten finns inte." };
    const variant = await getDb().query.variants.findFirst({ where: eq(variants.id, id.data) });
    if (!variant) return { ok: false, error: "Varianten finns inte." };

    const quantity = Number(str(fd, "quantity"));
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100_000) {
      return { ok: false, error: "Ange ett antal som ett heltal större än noll." };
    }
    const kind = str(fd, "kind");
    if (!["restock", "adjust_up", "adjust_down"].includes(kind)) {
      return { ok: false, error: "Välj typ av ändring." };
    }
    const delta = kind === "adjust_down" ? -quantity : quantity;
    const note = str(fd, "note").slice(0, 300);
    if (kind !== "restock" && !note) {
      return { ok: false, error: "Skriv en kort anledning till justeringen — den hamnar i lagerhistoriken." };
    }
    const result = await adjustStock(getDb(), {
      variantId: variant.id,
      delta,
      reason: kind === "restock" ? "restock" : "adjustment",
      note: note || undefined,
      actor: ACTOR,
    });
    if (!result.ok) {
      return {
        ok: false,
        error: `Lagret kan inte minskas så mycket: ${variant.stockOnHand} st finns och ${variant.stockReserved} st är reserverade i pågående köp.`,
      };
    }
    await log("stock.adjust", "variant", variant.id, { sku: variant.sku, delta, kind, note: note || null });
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: `${variant.sku}: ${delta > 0 ? "+" : ""}${delta} st. Nytt saldo ${result.balance} st.` };
  });
}

export async function saveProductAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("productId"));
    if (!id.success) return { ok: false, error: "Produkten finns inte." };
    const db = getDb();
    const product = await db.query.products.findFirst({ where: eq(products.id, id.data) });
    if (!product) return { ok: false, error: "Produkten finns inte." };

    const title = str(fd, "title");
    if (!title || title.length > 160) return { ok: false, error: "Produktnamnet saknas eller är för långt." };
    const status = str(fd, "status");
    if (!["active", "draft", "archived"].includes(status)) return { ok: false, error: "Ogiltig status." };
    const description = str(fd, "description").slice(0, 5000);
    const story = str(fd, "story").slice(0, 5000);

    const vs = await db.select().from(variants).where(eq(variants.productId, product.id));
    const updates: {
      id: string;
      priceOre: number;
      weightGrams: number;
      lowStockThreshold: number;
      active: boolean;
    }[] = [];
    for (const v of vs) {
      const priceOre = parseKronor(str(fd, `v_${v.id}_price`));
      const weight = Number(str(fd, `v_${v.id}_weight`));
      const threshold = Number(str(fd, `v_${v.id}_threshold`));
      if (priceOre === null || priceOre < 0) {
        return { ok: false, error: `Priset för ${v.sku} är inte ett giltigt belopp.` };
      }
      if (!Number.isInteger(weight) || weight < 0 || weight > 50_000) {
        return { ok: false, error: `Vikten för ${v.sku} ska anges i hela gram.` };
      }
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100_000) {
        return { ok: false, error: `Varningsgränsen för ${v.sku} ska vara ett heltal.` };
      }
      updates.push({
        id: v.id,
        priceOre,
        weightGrams: weight,
        lowStockThreshold: threshold,
        active: fd.get(`v_${v.id}_active`) === "on",
      });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(products)
        .set({
          title,
          description,
          story: story || null,
          status: status as "active" | "draft" | "archived",
          updatedAt: new Date(),
        })
        .where(eq(products.id, product.id));
      for (const u of updates) {
        await tx
          .update(variants)
          .set({
            priceOre: u.priceOre,
            weightGrams: u.weightGrams,
            lowStockThreshold: u.lowStockThreshold,
            active: u.active,
            updatedAt: new Date(),
          })
          .where(eq(variants.id, u.id));
      }
    });
    const priceChanges = updates
      .map((u) => {
        const before = vs.find((v) => v.id === u.id)!;
        return before.priceOre !== u.priceOre
          ? { sku: before.sku, from: before.priceOre, to: u.priceOre }
          : null;
      })
      .filter(Boolean);
    await log("product.save", "product", product.id, {
      handle: product.handle,
      status,
      priceChanges,
    });
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: "Produkten är sparad och butiken uppdaterad." };
  });
}

/* ------------------------------------------------------------------------ *
 * Kunder och klubb
 * ------------------------------------------------------------------------ */

export async function anonymizeCustomerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("customerId"));
    if (!id.success) return { ok: false, error: "Kunden finns inte." };
    const db = getDb();
    const customer = await db.query.customers.findFirst({ where: eq(customers.id, id.data) });
    if (!customer) return { ok: false, error: "Kunden finns inte." };
    if (str(fd, "confirm") !== "RADERA") {
      return { ok: false, error: "Skriv RADERA i rutan för att bekräfta." };
    }
    const [open] = await db
      .select({ number: orders.number })
      .from(orders)
      .where(
        and(
          eq(orders.customerId, customer.id),
          inArray(orders.status, ["pending", "paid", "partially_refunded"]),
          inArray(orders.fulfillmentStatus, ["unfulfilled", "label_created", "shipped"]),
        ),
      )
      .limit(1);
    if (open) {
      return {
        ok: false,
        error: `Kunden har en order (#${open.number}) som inte är levererad ännu. Slutför eller återbetala den först — annars försvinner adressen paketet ska till.`,
      };
    }
    await anonymizeCustomer(customer.id);
    // Inga personuppgifter i loggen — bara att det gjordes.
    await log("customer.anonymize", "customer", customer.id);
    refresh();
    return { ok: true, message: "Personuppgifterna är raderade. Orderbeloppen finns kvar för bokföringen." };
  });
}

export async function unsubscribeCustomerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("customerId"));
    if (!id.success) return { ok: false, error: "Kunden finns inte." };
    const customer = await getDb().query.customers.findFirst({ where: eq(customers.id, id.data) });
    if (!customer) return { ok: false, error: "Kunden finns inte." };
    await unsubscribe(customer.unsubscribeToken);
    await log("customer.unsubscribe", "customer", customer.id);
    refresh();
    return { ok: true, message: "Avregistrerad från alla utskick." };
  });
}

export async function saveCustomerNoteAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("customerId"));
    if (!id.success) return { ok: false, error: "Kunden finns inte." };
    const rows = await getDb()
      .update(customers)
      .set({ notes: str(fd, "notes").slice(0, 2000) || null, updatedAt: new Date() })
      .where(eq(customers.id, id.data))
      .returning({ id: customers.id });
    if (!rows.length) return { ok: false, error: "Kunden finns inte." };
    await log("customer.note", "customer", id.data);
    refresh();
    return { ok: true, message: "Anteckningen är sparad." };
  });
}

/* ------------------------------------------------------------------------ *
 * Utskick
 * ------------------------------------------------------------------------ */

const campaignSchema = z.object({
  subject: z.string().trim().min(1, "Ämnesraden saknas.").max(150, "Ämnesraden är för lång."),
  preheader: z.string().trim().max(200),
  heading: z.string().trim().max(120),
  body: z.string().trim().min(1, "Brödtexten saknas.").max(10_000),
  ctaLabel: z.string().trim().max(40),
  ctaUrl: z.string().trim().max(500),
  audience: z.enum(["club", "subscribers", "buyers"]),
});

export async function saveCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const parsed = campaignSchema.safeParse({
      subject: str(fd, "subject"),
      preheader: str(fd, "preheader"),
      heading: str(fd, "heading"),
      body: String(fd.get("body") ?? ""),
      ctaLabel: str(fd, "ctaLabel"),
      ctaUrl: str(fd, "ctaUrl"),
      audience: str(fd, "audience"),
    });
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Kontrollera fälten." };
    }
    const c = parsed.data;
    if (Boolean(c.ctaLabel) !== Boolean(c.ctaUrl)) {
      return { ok: false, error: "Knappen behöver både text och länk — eller lämna båda tomma." };
    }
    if (c.ctaUrl && !/^https?:\/\/[^\s]+$/i.test(c.ctaUrl)) {
      return { ok: false, error: "Knappens länk ska börja med https://" };
    }
    const values = {
      subject: c.subject,
      preheader: c.preheader,
      heading: c.heading,
      body: c.body,
      ctaLabel: c.ctaLabel || null,
      ctaUrl: c.ctaUrl || null,
      audience: c.audience,
      updatedAt: new Date(),
    };
    const db = getDb();
    const rawId = str(fd, "campaignId");
    if (!rawId) {
      const [created] = await db.insert(campaigns).values(values).returning({ id: campaigns.id });
      await log("campaign.create", "campaign", created.id, { subject: c.subject });
      refresh();
      return { ok: true, message: "Utkastet är sparat.", data: { id: created.id } };
    }
    const id = uuid.safeParse(rawId);
    if (!id.success) return { ok: false, error: "Utskicket finns inte." };
    const rows = await db
      .update(campaigns)
      .set(values)
      // Ett skickat utskick går inte att skriva om i efterhand.
      .where(and(eq(campaigns.id, id.data), eq(campaigns.status, "draft")))
      .returning({ id: campaigns.id });
    if (!rows.length) return { ok: false, error: "Utskicket är redan skickat och kan inte ändras." };
    await log("campaign.save", "campaign", id.data, { subject: c.subject });
    refresh();
    return { ok: true, message: "Utkastet är sparat.", data: { id: id.data } };
  });
}

/**
 * Renderar utkastet som mottagaren kommer att se det — utan att spara eller
 * skicka något. Anropas medan man skriver.
 */
export async function previewCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const settings = await getSettings();
    const base = siteUrl();
    const mail = campaignMail(
      { settings, siteUrl: base },
      {
        subject: str(fd, "subject") || "(ämnesrad saknas)",
        preheader: str(fd, "preheader"),
        heading: str(fd, "heading"),
        body: String(fd.get("body") ?? ""),
        ctaLabel: str(fd, "ctaLabel") || null,
        ctaUrl: str(fd, "ctaUrl") || null,
      },
      `${base}/avregistrera/exempel`,
    );
    return { ok: true, data: { html: mail.html } };
  });
}

export async function sendCampaignTestAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("campaignId"));
    if (!id.success) return { ok: false, error: "Spara utkastet först." };
    const to = await sendCampaignTest(id.data);
    await log("campaign.test", "campaign", id.data);
    refresh();
    return {
      ok: true,
      message: isEmailConfigured()
        ? `Test skickat till ${to}.`
        : `Ingen mejltjänst är kopplad ännu — testet sparades i mejlloggen under Händelser i stället för att skickas.`,
    };
  });
}

export async function sendCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("campaignId"));
    if (!id.success) return { ok: false, error: "Utskicket finns inte." };
    if (fd.get("confirm") !== "on") {
      return { ok: false, error: "Bocka i rutan för att bekräfta att utskicket ska gå ut." };
    }
    const campaign = await getDb().query.campaigns.findFirst({ where: eq(campaigns.id, id.data) });
    if (!campaign) return { ok: false, error: "Utskicket finns inte." };
    if (campaign.status !== "draft") return { ok: false, error: "Utskicket är redan skickat." };

    const { recipients } = await sendCampaign(campaign.id);
    await log("campaign.send", "campaign", campaign.id, {
      subject: campaign.subject,
      audience: campaign.audience,
      recipients,
    });
    // Börja skicka direkt; resten tas av det schemalagda jobbet.
    await runDueJobs({ budgetMs: 8000 });
    refresh();
    return {
      ok: true,
      message: isEmailConfigured()
        ? `Utskicket är köat till ${recipients} mottagare och går ut nu.`
        : `Köat till ${recipients} mottagare — men ingen mejltjänst är kopplad, så mejlen sparas bara i loggen.`,
    };
  });
}

export async function deleteCampaignAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("campaignId"));
    if (!id.success) return { ok: false, error: "Utskicket finns inte." };
    const rows = await getDb()
      .delete(campaigns)
      .where(and(eq(campaigns.id, id.data), eq(campaigns.status, "draft")))
      .returning({ id: campaigns.id });
    if (!rows.length) return { ok: false, error: "Bara utkast kan tas bort." };
    await log("campaign.delete", "campaign", id.data);
    refresh();
    return { ok: true, message: "Utkastet är borttaget.", data: { deleted: true } };
  });
}

/* ------------------------------------------------------------------------ *
 * Omdömen och meddelanden
 * ------------------------------------------------------------------------ */

export async function moderateReviewAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("reviewId"));
    const status = str(fd, "status");
    if (!id.success || !["approved", "rejected", "pending"].includes(status)) {
      return { ok: false, error: "Ogiltigt val." };
    }
    const review = await getDb().query.reviews.findFirst({ where: eq(reviews.id, id.data) });
    if (!review) return { ok: false, error: "Omdömet finns inte." };
    if (review.status === "requested") {
      return { ok: false, error: "Kunden har inte skrivit något omdöme ännu." };
    }
    await moderateReview(review.id, status as "approved" | "rejected" | "pending");
    await log("review.moderate", "review", review.id, { status });
    refresh();
    revalidatePath("/", "layout"); // omdömet syns på produktsidan
    return {
      ok: true,
      message:
        status === "approved"
          ? "Omdömet är publicerat."
          : status === "rejected"
            ? "Omdömet är avvisat och visas inte."
            : "Omdömet väntar på granskning igen.",
    };
  });
}

export async function replyReviewAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("reviewId"));
    if (!id.success) return { ok: false, error: "Omdömet finns inte." };
    const review = await getDb().query.reviews.findFirst({ where: eq(reviews.id, id.data) });
    if (!review) return { ok: false, error: "Omdömet finns inte." };
    const reply = str(fd, "reply");
    await replyToReview(review.id, reply);
    await log("review.reply", "review", review.id);
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: reply ? "Svaret är sparat och visas under omdömet." : "Svaret är borttaget." };
  });
}

export async function setMessageHandledAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("messageId"));
    if (!id.success) return { ok: false, error: "Meddelandet finns inte." };
    const msg = await getDb().query.messages.findFirst({ where: eq(messages.id, id.data) });
    if (!msg) return { ok: false, error: "Meddelandet finns inte." };
    const handled = fd.get("handled") === "1";
    await setMessageHandled(msg.id, handled);
    await log("message.handled", "message", msg.id, { handled });
    refresh();
    return { ok: true, message: handled ? "Markerat som hanterat." : "Markerat som nytt igen." };
  });
}

/* ------------------------------------------------------------------------ *
 * Händelser
 * ------------------------------------------------------------------------ */

export async function retryJobAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("jobId"));
    if (!id.success) return { ok: false, error: "Steget finns inte." };
    const job = await getDb().query.jobs.findFirst({ where: eq(jobs.id, id.data) });
    if (!job) return { ok: false, error: "Steget finns inte." };
    await retryJob(job.id);
    await log("job.retry", "job", job.id, { type: job.type });
    const stats = await runDueJobs({ budgetMs: 10_000, orderId: job.orderId ?? undefined });
    refresh();
    const after = await getDb().query.jobs.findFirst({ where: eq(jobs.id, job.id) });
    if (after?.status === "done") return { ok: true, message: "Steget gick igenom." };
    return {
      ok: false,
      error: `Steget misslyckades igen${after?.lastError ? `: ${after.lastError.slice(0, 200)}` : ""}. (${stats.ran} klara, ${stats.failed} fel i körningen.)`,
    };
  });
}

export async function runJobsAction(_: ActionState, _fd: FormData): Promise<ActionState> {
  return run(async () => {
    const stats = await runDueJobs({ budgetMs: 15_000 });
    await log("job.run_due", "job", "all", stats);
    refresh();
    if (!stats.ran && !stats.failed) return { ok: true, message: "Inget väntade på att köras." };
    return {
      ok: stats.failed === 0,
      message: stats.failed === 0 ? `${stats.ran} steg körda.` : undefined,
      error:
        stats.failed > 0
          ? `${stats.ran} steg körda, ${stats.failed} misslyckades (${stats.dead} gav upp). Se listan nedan.`
          : undefined,
    };
  });
}

/* ------------------------------------------------------------------------ *
 * Inställningar och import
 * ------------------------------------------------------------------------ */

export async function saveSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const current = await getSettings();

    const methods: ShippingMethod[] = [];
    for (const [i, m] of current.shippingMethods.entries()) {
      const label = str(fd, `sm_${i}_label`);
      const priceOre = parseKronor(str(fd, `sm_${i}_price`));
      if (!label) return { ok: false, error: "Leveranssättet behöver ett namn." };
      if (priceOre === null || priceOre < 0) {
        return { ok: false, error: `Fraktpriset för "${label}" är inte ett giltigt belopp.` };
      }
      methods.push({
        // Kod, fraktbolag och tjänst styr fraktbokningen och ändras inte här.
        ...m,
        label: label.slice(0, 80),
        description: str(fd, `sm_${i}_description`).slice(0, 160),
        priceOre,
        active: fd.get(`sm_${i}_active`) === "on",
      });
    }
    if (!methods.some((m) => m.active)) {
      return { ok: false, error: "Minst ett leveranssätt måste vara aktivt — annars går det inte att handla." };
    }

    const thresholdRaw = str(fd, "freeShippingThreshold");
    const threshold = thresholdRaw ? parseKronor(thresholdRaw) : null;
    if (thresholdRaw && (threshold === null || threshold <= 0)) {
      return { ok: false, error: "Gränsen för fri frakt ska vara ett belopp i kronor, eller lämnas tom." };
    }

    const int = (key: string, min: number, max: number): number | null => {
      const n = Number(str(fd, key));
      return Number.isInteger(n) && n >= min && n <= max ? n : null;
    };
    const reservationMinutes = int("reservationMinutes", 10, 240);
    const reviewRequestDelayDays = int("reviewRequestDelayDays", 0, 60);
    const packagingWeightGrams = int("packagingWeightGrams", 0, 5000);
    if (reservationMinutes === null) return { ok: false, error: "Reservationstiden ska vara 10–240 minuter." };
    if (reviewRequestDelayDays === null) return { ok: false, error: "Dagar till omdömesmejl ska vara 0–60." };
    if (packagingWeightGrams === null) return { ok: false, error: "Emballagevikten ska vara 0–5000 gram." };

    const notifyEmail = normalizeEmail(str(fd, "notifyEmail"));
    const companyEmail = normalizeEmail(str(fd, "company_email"));
    const senderEmail = normalizeEmail(str(fd, "sender_email"));
    if (!notifyEmail) return { ok: false, error: "Larmadressen är inte en giltig e-postadress." };
    if (!companyEmail) return { ok: false, error: "Företagets e-postadress är inte giltig." };
    if (!senderEmail) return { ok: false, error: "Avsändarens e-postadress är inte giltig." };

    const postal = (key: string): string | null | "" => {
      const raw = str(fd, key);
      if (!raw) return "";
      return normalizePostalCode(raw);
    };
    const companyPostal = postal("company_postalCode");
    const senderPostal = postal("sender_postalCode");
    if (companyPostal === null) return { ok: false, error: "Företagets postnummer ska vara fem siffror." };
    if (senderPostal === null) return { ok: false, error: "Avsändarens postnummer ska vara fem siffror." };

    const senderPhoneRaw = str(fd, "sender_phone");
    const senderPhone = senderPhoneRaw ? normalizePhone(senderPhoneRaw) : "";
    if (senderPhone === null) return { ok: false, error: "Avsändarens telefonnummer ser inte rätt ut." };

    const vatRegistered = fd.get("vatRegistered") === "on";
    await saveSettings({
      shippingMethods: methods,
      freeShippingThresholdOre: threshold,
      vatRegistered,
      company: {
        legalName: str(fd, "company_legalName").slice(0, 120),
        orgNumber: str(fd, "company_orgNumber").slice(0, 20),
        vatNumber: str(fd, "company_vatNumber").slice(0, 20),
        address1: str(fd, "company_address1").slice(0, 120),
        postalCode: companyPostal,
        city: str(fd, "company_city").slice(0, 80),
        email: companyEmail,
        phone: str(fd, "company_phone").slice(0, 30),
      },
      sender: {
        name: str(fd, "sender_name").slice(0, 60),
        address1: str(fd, "sender_address1").slice(0, 80),
        postalCode: senderPostal,
        city: str(fd, "sender_city").slice(0, 60),
        countryCode: "SE",
        phone: senderPhone,
        email: senderEmail,
      },
      notifyEmail,
      reservationMinutes,
      reviewRequestDelayDays,
      packagingWeightGrams,
    });
    await log("settings.save", "settings", "shop", {
      vatRegistered,
      vatChanged: vatRegistered !== current.vatRegistered,
      shippingPrices: methods.map((m) => ({ code: m.code, priceOre: m.priceOre, active: m.active })),
    });
    refresh();
    revalidatePath("/", "layout");
    return { ok: true, message: "Inställningarna är sparade." };
  });
}

export async function importShopifyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const dryRun = fd.get("mode") !== "import";
    if (!dryRun && fd.get("confirm") !== "on") {
      return { ok: false, error: "Bocka i rutan för att bekräfta importen." };
    }
    const report = await importFromShopify({ dryRun });
    await log(dryRun ? "import.shopify_preview" : "import.shopify", "import", "shopify", {
      customers: report.customers,
      orders: report.orders,
      warnings: report.warnings.length,
      errors: report.errors.length,
    });
    refresh();
    return {
      ok: report.errors.length === 0,
      message: report.errors.length === 0 ? (dryRun ? "Förhandsgranskning klar — inget är ändrat." : "Importen är klar.") : undefined,
      error: report.errors.length ? "Importen stötte på fel — se rapporten." : undefined,
      data: report,
    };
  });
}

/* ------------------------------------------------------------------------ *
 * Rabattkoder
 * ------------------------------------------------------------------------ */

/** Datum från formuläret tolkas som svensk tid — servern går i UTC. */
function parseWhen(raw: string, endOfDay: boolean): Date | null | "invalid" {
  if (!raw) return null;
  return parseStockholm(raw, endOfDay) ?? "invalid";
}

export async function createDiscountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const code = normalizeCode(str(fd, "code"));
    if (!code) {
      return {
        ok: false,
        error: "Koden ska vara 3–32 tecken: A–Z, siffror, bindestreck eller understreck.",
      };
    }
    const kind = str(fd, "kind");
    if (kind !== "percent" && kind !== "fixed" && kind !== "free_shipping") {
      return { ok: false, error: "Välj vad koden ger." };
    }
    let value = 0;
    if (kind === "percent") {
      value = Number(str(fd, "value").replace(",", "."));
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        return { ok: false, error: "Ange procent som ett heltal mellan 1 och 100." };
      }
    } else if (kind === "fixed") {
      const ore = parseKronor(str(fd, "value"));
      if (ore === null || ore <= 0) return { ok: false, error: "Ange beloppet i kronor, t.ex. 50." };
      value = ore;
    }
    const minRaw = str(fd, "minSubtotal");
    const minSubtotalOre = minRaw ? parseKronor(minRaw) : 0;
    if (minSubtotalOre === null || minSubtotalOre < 0) {
      return { ok: false, error: "Minsta köp ska vara ett belopp i kronor." };
    }
    const maxRaw = str(fd, "maxUses");
    const maxUses = maxRaw ? Number(maxRaw) : null;
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      return { ok: false, error: "Max antal användningar ska vara ett heltal, eller tomt." };
    }
    const startsAt = parseWhen(str(fd, "startsAt"), false);
    const endsAt = parseWhen(str(fd, "endsAt"), true);
    if (startsAt === "invalid" || endsAt === "invalid") {
      return { ok: false, error: "Datumet gick inte att läsa." };
    }
    if (startsAt && endsAt && endsAt <= startsAt) {
      return { ok: false, error: "Slutdatumet måste ligga efter startdatumet." };
    }

    const db = getDb();
    const [taken] = await db
      .select({ id: discountCodes.id })
      .from(discountCodes)
      .where(eq(discountCodes.code, code))
      .limit(1);
    if (taken) return { ok: false, error: `Koden ${code} finns redan.` };
    const [row] = await db
      .insert(discountCodes)
      .values({
        code,
        kind,
        value,
        minSubtotalOre,
        maxUses,
        startsAt,
        endsAt,
        oncePerCustomer: fd.get("oncePerCustomer") === "on",
        note: str(fd, "note").slice(0, 300) || null,
      })
      .returning();
    await log("discount.create", "discount", row.id, { code, kind, value, maxUses });
    refresh();
    return { ok: true, message: `Koden ${code} är skapad och gäller direkt.` };
  });
}

export async function setDiscountActiveAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const id = uuid.safeParse(fd.get("discountId"));
    if (!id.success) return { ok: false, error: "Koden finns inte." };
    const db = getDb();
    const [row] = await db
      .select()
      .from(discountCodes)
      .where(eq(discountCodes.id, id.data))
      .limit(1);
    if (!row) return { ok: false, error: "Koden finns inte." };
    const active = str(fd, "active") === "true";
    await db
      .update(discountCodes)
      .set({ active, updatedAt: new Date() })
      .where(eq(discountCodes.id, row.id));
    await log("discount.set_active", "discount", row.id, { code: row.code, active });
    refresh();
    return {
      ok: true,
      message: active
        ? `${row.code} gäller igen.`
        : `${row.code} är avstängd. Ordrar som redan använt den påverkas inte.`,
    };
  });
}

/* ---- Ekonomi ---- */

/** "1,6" eller "1.6" (procent) → baspunkter, 160. */
function parsePercentBp(raw: string): number | null {
  const cleaned = raw.replace(/\s|%/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const bp = Math.round(Number(cleaned) * 100);
  return bp <= 2000 ? bp : null;
}

export async function saveEconomicsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  return run(async () => {
    const current = await getSettings();
    const skus = await getDb().select({ sku: variants.sku }).from(variants);

    const unitCostOre: Record<string, number> = { ...current.economics.unitCostOre };
    for (const { sku } of skus) {
      const raw = str(fd, `cost_${sku}`);
      if (!raw) {
        delete unitCostOre[sku];
        continue;
      }
      const ore = parseKronor(raw);
      if (ore === null || ore < 0) return { ok: false, error: `Inköpspriset för ${sku} är inte ett giltigt belopp.` };
      unitCostOre[sku] = ore;
    }

    const money = (key: string, label: string): number | { error: string } => {
      const raw = str(fd, key);
      if (!raw) return 0;
      const ore = parseKronor(raw);
      return ore === null || ore < 0 ? { error: `${label} är inte ett giltigt belopp.` } : ore;
    };
    const pct = (key: string, label: string): number | { error: string } => {
      const bp = parsePercentBp(str(fd, key) || "0");
      return bp === null ? { error: `${label} ska vara en procentsats, t.ex. 1,8.` } : bp;
    };

    const fields = {
      shippingCostOre: money("shippingCost", "Fraktkostnaden"),
      packagingCostOre: money("packagingCost", "Emballagekostnaden"),
      fixedCostOrePerMonth: money("fixedPerMonth", "Fasta kostnader per månad"),
      webPct: pct("fee_web_pct", "Avgiften för egna butiken"),
      webFixed: money("fee_web_fixed", "Den fasta avgiften för egna butiken"),
      importPct: pct("fee_import_pct", "Avgiften för Shopify-ordrar"),
      importFixed: money("fee_import_fixed", "Den fasta avgiften för Shopify-ordrar"),
    };
    for (const v of Object.values(fields)) {
      if (typeof v === "object") return { ok: false, error: v.error };
    }
    const n = fields as Record<keyof typeof fields, number>;

    // "2026-12 = 450" per rad.
    const fixedCostOreByMonth: Record<string, number> = {};
    for (const line of str(fd, "fixedByMonth").split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      const m = /^(\d{4}-\d{2})\s*[=:]\s*(.+)$/.exec(t);
      const ore = m ? parseKronor(m[2]) : null;
      if (!m || ore === null || ore < 0) {
        return { ok: false, error: `Raden "${t}" ska se ut som 2026-12 = 450.` };
      }
      fixedCostOreByMonth[m[1]] = ore;
    }

    const excludedOrderNumbers: number[] = [];
    for (const part of str(fd, "excluded").split(/[\s,;]+/)) {
      if (!part) continue;
      const num = Number(part.replace(/^#/, ""));
      if (!Number.isInteger(num) || num <= 0) {
        return { ok: false, error: `"${part}" är inget ordernummer.` };
      }
      excludedOrderNumbers.push(num);
    }

    const economics = {
      unitCostOre,
      shippingCostOre: n.shippingCostOre,
      packagingCostOre: n.packagingCostOre,
      fees: {
        web: { percentBp: n.webPct, fixedOre: n.webFixed },
        import: { percentBp: n.importPct, fixedOre: n.importFixed },
      },
      fixedCostOrePerMonth: n.fixedCostOrePerMonth,
      fixedCostOreByMonth,
      excludedOrderNumbers: [...new Set(excludedOrderNumbers)].sort((a, b) => a - b),
    };
    await saveSettings({ economics });
    await log("settings.economics", "settings", "shop", economics);
    refresh();
    return { ok: true, message: "Kostnaderna är sparade. Siffrorna ovan är uppdaterade." };
  });
}
