/**
 * Customers and consent, mailings, reviews, the job queue and the heartbeat —
 * against the real test database.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { sendCampaign } from "@/server/campaigns";
import { retryPayment, startCheckout, quoteCart } from "@/server/checkout";
import { audienceCustomers, subscribe, unsubscribe } from "@/server/customers";
import { closeDb } from "@/server/db/client";
import {
  campaigns,
  customers,
  emails,
  jobs,
  orders,
  reviews,
  settings,
  variants,
} from "@/server/db/schema";
import { enqueue, PermanentJobError, claimNext, failJob } from "@/server/jobs/queue";
import { runDueJobs } from "@/server/jobs/runner";
import { createMessage } from "@/server/messages";
import { refundOrder } from "@/server/orders/refund";
import { markDelivered } from "@/server/orders/transitions";
import { devProvider, devRefunds } from "@/server/payments/dev";
import { syncPayment } from "@/server/payments/sync";
import { listApprovedReviews, moderateReview, ratingSummary, submitReview } from "@/server/reviews";
import { maybeTick } from "@/server/tick";

import { checkoutInput, db, resetDb, seedCap } from "./helpers";

const ORIGIN = "https://ic3sweden.test";

async function paidOrder(variantId: string, overrides: Record<string, unknown> = {}) {
  const started = await startCheckout(checkoutInput(variantId, overrides), { origin: ORIGIN });
  devProvider.settle(started.order.paymentRef!, "paid", "swish");
  await syncPayment(started.order.paymentRef!);
  await runDueJobs({ orderId: started.order.id });
  return started.order.id;
}

beforeEach(resetDb);
afterAll(closeDb);

describe("club and newsletter consent", () => {
  it("signs up once, welcomes once, however many times the form is sent", async () => {
    for (let i = 0; i < 3; i += 1) {
      expect((await subscribe(" Ny.Medlem@Example.com", "klubb")).ok).toBe(true);
    }
    await runDueJobs({});
    const all = await db().select().from(customers);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      email: "ny.medlem@example.com",
      marketingConsent: true,
      clubMember: true,
      consentSource: "klubb",
    });
    const welcome = (await db().select().from(emails)).filter((m) => m.template === "club_welcome");
    expect(welcome).toHaveLength(1);
    expect(welcome[0].html).toContain("/avregistrera/");
  });

  it("rejects an invalid address", async () => {
    expect(await subscribe("inte-en-adress", "nyhetsbrev")).toEqual({
      ok: false,
      error: "Ogiltig e-postadress.",
    });
  });

  it("stops marketing mail after an opt-out, and a fresh sign-up turns it back on", async () => {
    await subscribe("a@example.com", "klubb");
    const [c] = await db().select().from(customers);
    expect(await unsubscribe(c.unsubscribeToken)).toBe(true);
    expect(await unsubscribe("finns-inte")).toBe(false);
    expect(await audienceCustomers("club")).toHaveLength(0);
    expect(await audienceCustomers("subscribers")).toHaveLength(0);

    await subscribe("a@example.com", "klubb");
    expect(await audienceCustomers("club")).toHaveLength(1);
  });
});

describe("mailings", () => {
  it("reaches only people who accept marketing mail right now, each with an unsubscribe link", async () => {
    await subscribe("ja1@example.com", "klubb");
    await subscribe("ja2@example.com", "klubb");
    await subscribe("nej@example.com", "klubb");
    const [campaign] = await db()
      .insert(campaigns)
      .values({ subject: "DROP 02", heading: "Nu.", body: "Text", audience: "club" })
      .returning();

    const { recipients } = await sendCampaign(campaign.id);
    expect(recipients).toBe(3);
    // One of them opts out after the send was queued but before it ran.
    const [no] = await db().select().from(customers).where(eq(customers.email, "nej@example.com"));
    await unsubscribe(no.unsubscribeToken);
    await runDueJobs({});

    const sent = (await db().select().from(emails)).filter((m) => m.template === "campaign");
    expect(sent.map((m) => m.toAddress).sort()).toEqual(["ja1@example.com", "ja2@example.com"]);
    expect(sent.every((m) => m.html!.includes("Avregistrera dig"))).toBe(true);
    // A campaign cannot be sent twice.
    await expect(sendCampaign(campaign.id)).rejects.toThrow();
  });
});

describe("reviews", () => {
  it("asks after delivery, accepts one answer per link and publishes only after approval", async () => {
    const { variant, product } = await seedCap(5);
    const orderId = await paidOrder(variant.id);
    await markDelivered({ orderId, actor: "test" });
    await db().update(jobs).set({ runAfter: new Date() }).where(eq(jobs.type, "email.review_request"));
    await runDueJobs({});

    const [request] = await db().select().from(reviews);
    expect(request).toMatchObject({ status: "requested", verified: true });
    const mail = (await db().select().from(emails)).find((m) => m.template === "review_request")!;
    expect(mail.html).toContain(`/recension/${request.token}`);

    expect(await submitReview({ token: request.token, rating: 9 })).toMatchObject({ ok: false });
    expect(await submitReview({ token: request.token, rating: 4, body: "Bra keps" })).toEqual({
      ok: true,
    });
    // The link is used up — a published review cannot be rewritten through it.
    expect(await submitReview({ token: request.token, rating: 1 })).toMatchObject({ ok: false });

    expect(await listApprovedReviews(product.id)).toHaveLength(0);
    await moderateReview(request.id, "approved");
    const published = await listApprovedReviews(product.id);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ rating: 4, body: "Bra keps", verified: true });
    expect(await ratingSummary(product.id)).toEqual({ count: 1, average: 4 });
  });

  it("does not ask for a review of a refunded order", async () => {
    const { variant } = await seedCap(5);
    const orderId = await paidOrder(variant.id);
    await markDelivered({ orderId, actor: "test" });
    await refundOrder({ orderId, amountOre: 34800, restock: false, actor: "test" });
    await db().update(jobs).set({ runAfter: new Date() }).where(eq(jobs.type, "email.review_request"));
    await runDueJobs({});
    expect((await db().select().from(emails)).some((m) => m.template === "review_request")).toBe(
      false,
    );
  });
});

describe("refund through the payment provider", () => {
  it("sends the refund to the provider the money came from, with our refund id", async () => {
    const { variant } = await seedCap(5);
    const orderId = await paidOrder(variant.id);
    devRefunds.length = 0;
    const { refundId } = await refundOrder({
      orderId,
      amountOre: 10000,
      restock: false,
      actor: "admin",
      reason: "Skadad kartong",
    });
    expect(devRefunds).toHaveLength(1);
    expect(devRefunds[0]).toMatchObject({ amountOre: 10000, refundId, orderNumber: 1100 });
    const [o] = await db().select().from(orders).where(eq(orders.id, orderId));
    expect(o.status).toBe("partially_refunded");
  });
});

describe("checkout page data", () => {
  it("prices the cart from the database and trims it to what is in stock", async () => {
    const { variant } = await seedCap(2);
    const quote = await quoteCart(
      [
        { variantId: variant.id, quantity: 5 },
        { variantId: "00000000-0000-4000-8000-000000000000", quantity: 1 },
      ],
      null,
    );
    expect(quote.lines).toHaveLength(1);
    expect(quote.lines[0]).toMatchObject({ quantity: 2, unitPriceOre: 29900, available: 2 });
    expect(quote.totals.totalOre).toBe(2 * 29900 + 4900);
    expect(quote.notices.length).toBe(2);
    expect(quote.shippingMethod).toBe("postnord-home-small");
  });

  it("charges no shipping on an empty cart", async () => {
    await seedCap(2);
    const quote = await quoteCart([], null);
    expect(quote.totals).toEqual({ subtotalOre: 0, shippingOre: 0, totalOre: 0, vatOre: 0 });
  });

  it("lets a customer try paying again for the same order", async () => {
    const { variant } = await seedCap(2);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    const firstRef = started.order.paymentRef!;
    devProvider.settle(firstRef, "failed");
    expect((await syncPayment(firstRef)).outcome).toBe("payment_failed");

    const retry = await retryPayment(started.order.publicToken, { origin: ORIGIN });
    expect(retry!.next.kind).toBe("redirect");
    expect(retry!.order.paymentRef).not.toBe(firstRef);
    devProvider.settle(retry!.order.paymentRef!, "paid", "card");
    expect((await syncPayment(retry!.order.paymentRef!)).outcome).toBe("paid");
    // Still one order, one cap sold.
    expect(await db().select().from(orders)).toHaveLength(1);
    const [v] = await db().select().from(variants);
    expect(v).toMatchObject({ stockOnHand: 1, stockReserved: 0 });
  });
});

describe("contact form", () => {
  it("stores the message and notifies the shop with the customer as reply-to", async () => {
    await createMessage({
      name: "Johan",
      email: "johan@example.com",
      topic: "Storlek",
      body: "Passar 61 cm?",
    });
    await runDueJobs({});
    const mail = (await db().select().from(emails)).find(
      (m) => m.template === "contact_notification",
    )!;
    expect(mail.toAddress).toBe("ic3.kontakt@outlook.com");
    expect(mail.html).toContain("Passar 61 cm?");
  });
});

describe("job queue", () => {
  it("retries a failing job later and gives up loudly when it cannot succeed", async () => {
    await enqueue(db(), { type: "email.order_confirmation", dedupeKey: "t1", maxAttempts: 2 });
    // No order attached → the handler raises a permanent error.
    const stats = await runDueJobs({});
    expect(stats.dead).toBe(1);
    const all = await db().select().from(jobs);
    expect(all.find((j) => j.dedupeKey === "t1")!.status).toBe("dead");
    // …and the shop is told.
    const alert = all.find((j) => j.type === "email.admin_alert");
    expect(alert).toBeTruthy();
    const sent = (await db().select().from(emails)).find((m) => m.template === "admin_alert")!;
    expect(sent.html).toContain("gav upp");
  });

  it("backs off between attempts instead of hammering", async () => {
    await enqueue(db(), { type: "shipment.track", dedupeKey: "t2", maxAttempts: 3 });
    const job = (await claimNext())!;
    expect(job.attempts).toBe(1);
    expect(await failJob(job, new Error("tillfälligt"))).toBe(false);
    const [row] = await db().select().from(jobs);
    expect(row.status).toBe("queued");
    expect(row.runAfter.getTime()).toBeGreaterThan(Date.now() + 30_000);
    // Not due yet, so nothing to claim.
    expect(await claimNext()).toBeNull();
  });

  it("never queues the same thing twice", async () => {
    await enqueue(db(), { type: "shipment.track", dedupeKey: "same" });
    await enqueue(db(), { type: "shipment.track", dedupeKey: "same" });
    expect(await db().select().from(jobs)).toHaveLength(1);
    expect(new PermanentJobError("x").name).toBe("PermanentJobError");
  });
});

describe("heartbeat", () => {
  it("runs once when many requests ask at the same moment, then waits ten minutes", async () => {
    await Promise.all([maybeTick("a"), maybeTick("b"), maybeTick("c")]);
    const [row] = await db().select().from(settings).where(eq(settings.key, "tick"));
    const first = row.value as { at: string; source: string; stats: Record<string, unknown> };
    expect(first.stats).toHaveProperty("jobs");
    expect(first.source).not.toContain("pågår");

    await maybeTick("d");
    const [again] = await db().select().from(settings).where(eq(settings.key, "tick"));
    expect((again.value as { at: string }).at).toBe(first.at);
  });
});

describe("one order is never charged twice", () => {
  it("sends a double-click back to the same payment instead of opening a second", async () => {
    const { variant } = await seedCap(3);
    const input = checkoutInput(variant.id);
    const a = await startCheckout(input, { origin: ORIGIN });
    const b = await startCheckout(input, { origin: ORIGIN });
    expect(b.order.id).toBe(a.order.id);
    expect(b.order.paymentRef).toBe(a.order.paymentRef);
    expect(b.next).toEqual(a.next);
  });

  it("opens no new payment while the bank is still processing the first", async () => {
    const { variant } = await seedCap(3);
    const input = checkoutInput(variant.id);
    const a = await startCheckout(input, { origin: ORIGIN });
    devProvider.settle(a.order.paymentRef!, "in_progress");

    const again = await startCheckout(input, { origin: ORIGIN });
    expect(again.next.kind).toBe("done");
    const retry = await retryPayment(a.order.publicToken, { origin: ORIGIN });
    expect(retry!.next.kind).toBe("done");
    const [o] = await db().select().from(orders);
    expect(o.paymentRef).toBe(a.order.paymentRef);
  });

  it("notices on resubmit that the first payment already went through", async () => {
    const { variant } = await seedCap(3);
    const input = checkoutInput(variant.id);
    const a = await startCheckout(input, { origin: ORIGIN });
    devProvider.settle(a.order.paymentRef!, "paid", "swish");
    // No webhook yet — the customer just clicks "Betala" again.
    const again = await startCheckout(input, { origin: ORIGIN });
    expect(again.next.kind).toBe("done");
    const [o] = await db().select().from(orders);
    expect(o.status).toBe("paid");
    const [v] = await db().select().from(variants);
    expect(v).toMatchObject({ stockOnHand: 2, stockReserved: 0 });
  });
});

describe("order link by e-mail", () => {
  it("mails the link to the order's own address and nowhere else", async () => {
    const { enqueue: q } = await import("@/server/jobs/queue");
    const { variant } = await seedCap(3);
    const orderId = await paidOrder(variant.id);
    await q(db(), { type: "email.order_link", orderId, dedupeKey: "order-link:test:1" });
    // Asking twice within the same hour sends one mail.
    await q(db(), { type: "email.order_link", orderId, dedupeKey: "order-link:test:1" });
    await runDueJobs({ orderId });
    const sent = (await db().select().from(emails)).filter((m) => m.template === "order_link");
    expect(sent).toHaveLength(1);
    expect(sent[0].toAddress).toBe("anna.test@example.com");
    expect(sent[0].html).toContain("/order/");
  });
});

describe("possible double payment", () => {
  it("flags a late payment on an order the customer already replaced, and ships nothing for it", async () => {
    const { shipments } = await import("@/server/db/schema");
    const { variant } = await seedCap(5);
    const first = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    // The customer changes something and starts over; the first attempt is replaced.
    const second = await startCheckout(
      checkoutInput(variant.id, { supersedes: first.order.publicToken, city: "Linköping" }),
      { origin: ORIGIN },
    );
    devProvider.settle(second.order.paymentRef!, "paid", "swish");
    await syncPayment(second.order.paymentRef!);
    await runDueJobs({ orderId: second.order.id });

    // …and then the first payment goes through after all.
    devProvider.settle(first.order.paymentRef!, "paid", "swish");
    await syncPayment(first.order.paymentRef!);
    await runDueJobs({ orderId: first.order.id });

    const [late] = await db().select().from(orders).where(eq(orders.id, first.order.id));
    expect(late.status).toBe("paid");
    expect(late.attention).toContain("betalat två gånger");
    const labels = await db().select().from(shipments);
    expect(labels).toHaveLength(1);
    expect(labels[0].orderId).toBe(second.order.id);
  });
});

describe("analytics never sees secret links", () => {
  it("replaces tokens and drops admin pages", async () => {
    const { safePath } = await import("@/lib/safe-path");
    expect(safePath("/order/SK3nD3zPdCIU2S29eyf2sMml")).toBe("/order/:token");
    expect(safePath("/recension/abc123")).toBe("/recension/:token");
    expect(safePath("/avregistrera/xyz")).toBe("/avregistrera/:token");
    expect(safePath("/kassa/testbetalning", "?ref=dev_1&token=secret&x=1")).toBe(
      "/kassa/testbetalning?x=1",
    );
    expect(safePath("/admin/ordrar/123")).toBeNull();
    expect(safePath("/shop", "?category=drop-01")).toBe("/shop?category=drop-01");
  });
});
