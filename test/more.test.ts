/**
 * Customers and consent, mailings, reviews, the job queue and the heartbeat —
 * against the real test database.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  accountOrders,
  consumeLoginToken,
  customerForSession,
  endAllSessions,
  endSession,
  requestLoginLink,
  setClubMembership,
  updateProfile,
} from "@/server/accounts";
import { sendCampaign } from "@/server/campaigns";
import { retryPayment, startCheckout, quoteCart } from "@/server/checkout";
import { anonymizeCustomer, audienceCustomers, subscribe, unsubscribe } from "@/server/customers";
import { closeDb } from "@/server/db/client";
import {
  campaigns,
  customerLoginTokens,
  customerSessions,
  customers,
  discountCodes,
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
import { CheckoutFailed } from "@/server/orders/create";
import { refundOrder } from "@/server/orders/refund";
import { markDelivered } from "@/server/orders/transitions";
import { devProvider, devRefunds } from "@/server/payments/dev";
import { syncPayment } from "@/server/payments/sync";
import { listApprovedReviews, moderateReview, ratingSummary, submitReview } from "@/server/reviews";
import { maybeTick, runTick } from "@/server/tick";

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
    expect(quote.totals).toEqual({
      subtotalOre: 0,
      discountOre: 0,
      shippingOre: 0,
      totalOre: 0,
      vatOre: 0,
    });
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
    expect(mail.toAddress).toBe("ic3.kontakt@gmail.com");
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

describe("discount codes — in the checkout", () => {
  beforeEach(resetDb);

  async function code(values: Partial<typeof discountCodes.$inferInsert> = {}) {
    const [row] = await db()
      .insert(discountCodes)
      .values({ code: "VINTER20", kind: "percent", value: 20, ...values })
      .returning();
    return row;
  }
  const failure = async (p: Promise<unknown>) =>
    p.then(
      () => null,
      (err) => (err instanceof CheckoutFailed ? err.detail : Promise.reject(err)),
    );

  it("shows the discounted price in the checkout and charges exactly that", async () => {
    const { variant } = await seedCap(3);
    await code();
    const quote = await quoteCart([{ variantId: variant.id, quantity: 1 }], null, undefined, " vinter20 ");
    expect(quote.discount).toMatchObject({ code: "VINTER20", applied: true, label: "−20 %" });
    expect(quote.totals).toMatchObject({ discountOre: 5980, totalOre: 28820 });

    const started = await startCheckout(checkoutInput(variant.id, { discountCode: "vinter20" }), {
      origin: ORIGIN,
    });
    expect(started.order).toMatchObject({
      discountCode: "VINTER20",
      discountOre: 5980,
      subtotalOre: 29900,
      totalOre: 28820,
    });
    // The amount paid must equal the order total, or the order is flagged.
    devProvider.settle(started.order.paymentRef!, "paid", "swish");
    await syncPayment(started.order.paymentRef!);
    const [paid] = await db().select().from(orders).where(eq(orders.id, started.order.id));
    expect(paid.status).toBe("paid");
    expect(paid.attention).toBeNull();
  });

  it("stops the order when the code does not apply — never full price by surprise", async () => {
    const { variant } = await seedCap(3);
    const detail = await failure(
      startCheckout(checkoutInput(variant.id, { discountCode: "FINNSINTE" }), { origin: ORIGIN }),
    );
    expect(detail).toMatchObject({ code: "discount" });
    expect(await db().select().from(orders)).toHaveLength(0);
    // The stock that was reserved inside the failed transaction is free again.
    const [v] = await db().select().from(variants).where(eq(variants.id, variant.id));
    expect(v.stockReserved).toBe(0);
  });

  it("respects dates, the minimum basket and the switch", async () => {
    const { variant } = await seedCap(3);
    const lines = [{ variantId: variant.id, quantity: 1 }];
    await code({ code: "GAMMAL", endsAt: new Date(Date.now() - 60_000) });
    await code({ code: "SENARE", startsAt: new Date(Date.now() + 3_600_000) });
    await code({ code: "STOR", minSubtotalOre: 50000 });
    await code({ code: "AV", active: false });
    for (const c of ["GAMMAL", "SENARE", "STOR", "AV"]) {
      const quote = await quoteCart(lines, null, undefined, c);
      expect(quote.discount?.applied, c).toBe(false);
      expect(quote.totals.discountOre, c).toBe(0);
    }
    expect((await quoteCart(lines, null, undefined, "STOR")).discount?.message).toContain("500 kr");
  });

  it("gives the last use to one customer, and back when their order is cancelled", async () => {
    const { variant } = await seedCap(5);
    await code({ code: "FORST", maxUses: 1 });
    const first = await startCheckout(checkoutInput(variant.id, { discountCode: "FORST" }), {
      origin: ORIGIN,
    });
    expect(first.order.discountCode).toBe("FORST");

    const second = await failure(
      startCheckout(
        checkoutInput(variant.id, { discountCode: "FORST", email: "bo@example.com" }),
        { origin: ORIGIN },
      ),
    );
    expect(second).toMatchObject({ code: "discount" });

    // The first customer never pays: the payment dies and the hold is released.
    devProvider.settle(first.order.paymentRef!, "expired");
    await syncPayment(first.order.paymentRef!);
    await db()
      .update(orders)
      .set({ reservationExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(orders.id, first.order.id));
    await runTick("test");
    const [released] = await db().select().from(orders).where(eq(orders.id, first.order.id));
    expect(released.status).toBe("cancelled");

    const third = await startCheckout(
      checkoutInput(variant.id, { discountCode: "FORST", email: "bo@example.com" }),
      { origin: ORIGIN },
    );
    expect(third.order.discountCode).toBe("FORST");
  });

  it("lets a once-per-customer code be used once per e-mail address", async () => {
    const { variant } = await seedCap(5);
    await code({ code: "VALKOMMEN", oncePerCustomer: true });
    await paidOrder(variant.id, { discountCode: "VALKOMMEN" });
    const again = await failure(
      startCheckout(checkoutInput(variant.id, { discountCode: "VALKOMMEN" }), { origin: ORIGIN }),
    );
    expect(again).toMatchObject({ code: "discount", message: "Du har redan använt den här koden." });
    const other = await startCheckout(
      checkoutInput(variant.id, { discountCode: "VALKOMMEN", email: "bo@example.com" }),
      { origin: ORIGIN },
    );
    expect(other.order.discountOre).toBe(5980);
  });

  it("lets a customer redo the checkout without losing their own code", async () => {
    const { variant } = await seedCap(5);
    await code({ code: "ENGANG", oncePerCustomer: true, maxUses: 1 });
    const first = await startCheckout(checkoutInput(variant.id, { discountCode: "ENGANG" }), {
      origin: ORIGIN,
    });
    // They back out of the payment page, fix the address and press Betala again.
    const second = await startCheckout(
      checkoutInput(variant.id, {
        discountCode: "ENGANG",
        address1: "Storgatan 14",
        supersedes: first.order.publicToken,
      }),
      { origin: ORIGIN },
    );
    expect(second.order.discountOre).toBe(5980);
    const [old] = await db().select().from(orders).where(eq(orders.id, first.order.id));
    expect(old.status).toBe("cancelled");

    // Somebody else naming that order gets nothing out of it.
    const other = await failure(
      startCheckout(
        checkoutInput(variant.id, {
          discountCode: "ENGANG",
          email: "bo@example.com",
          supersedes: second.order.publicToken,
        }),
        { origin: ORIGIN },
      ),
    );
    expect(other).toMatchObject({ code: "discount" });
  });

  it("mails a working login link after a paid order when the customer chose an account", async () => {
    const { variant } = await seedCap(3);
    const withAccount = await paidOrder(variant.id, { createAccount: true });
    await paidOrder(variant.id, { email: "gast@example.com", createAccount: false });
    await runDueJobs({});
    const welcome = (await db().select().from(emails)).filter((m) => m.template === "account_welcome");
    expect(welcome).toHaveLength(1);
    expect(welcome[0].orderId).toBe(withAccount);
    const link = welcome[0].html.match(/konto\/verifiera\?t=([\w-]+)/)?.[1];
    expect(link).toBeTruthy();
    const session = await consumeLoginToken(link!);
    expect(session).not.toBeNull();
    // Paying twice for the same order event must not mail twice.
    await runDueJobs({});
    expect(
      (await db().select().from(emails)).filter((m) => m.template === "account_welcome"),
    ).toHaveLength(1);
  });

  it("logs a deleted customer out and keeps them out", async () => {
    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const { url } = await requestLoginLink("anna.test@example.com");
    const session = await consumeLoginToken(new URL(url!).searchParams.get("t")!);
    const pendingLink = await requestLoginLink("anna.test@example.com");
    await anonymizeCustomer(session!.customerId);
    expect(await customerForSession(session!.sessionToken)).toBeNull();
    expect(await consumeLoginToken(new URL(pendingLink.url!).searchParams.get("t")!)).toBeNull();
  });

  it("still charges shipping when a code takes 100 % off the goods", async () => {
    const { variant } = await seedCap(3);
    await code({ code: "GRATIS", kind: "percent", value: 100 });
    const quote = await quoteCart([{ variantId: variant.id, quantity: 1 }], null, undefined, "GRATIS");
    // Shipping is still charged, so 100 % off the goods leaves 49 kr to pay.
    expect(quote.discount?.applied).toBe(true);
    expect(quote.totals.totalOre).toBe(4900);
  });
});

describe("customer accounts — login by mailed link", () => {
  beforeEach(resetDb);

  const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;

  it("mails a link only to an address that belongs to a customer", async () => {
    const stranger = await requestLoginLink("nobody@example.com");
    expect(stranger.sent).toBe(false);
    expect(await db().select().from(customerLoginTokens)).toHaveLength(0);
    expect(await db().select().from(emails)).toHaveLength(0);

    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const before = (await db().select().from(emails)).length;
    const known = await requestLoginLink(" Anna.Test@Example.com ");
    expect(known.sent).toBe(true);
    const mails = await db().select().from(emails);
    expect(mails).toHaveLength(before + 1);
    expect(mails.some((m) => m.template === "login_link" && m.toAddress === "anna.test@example.com")).toBe(true);
  });

  it("stores only a hash of the link, and the link works exactly once", async () => {
    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const { url } = await requestLoginLink("anna.test@example.com");
    const token = tokenOf(url!);
    expect(url).toContain("/konto/verifiera?t=");
    const [stored] = await db().select().from(customerLoginTokens);
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const first = await consumeLoginToken(token);
    expect(first).not.toBeNull();
    expect(await consumeLoginToken(token)).toBeNull();
    expect(await consumeLoginToken("x".repeat(43))).toBeNull();

    const customer = await customerForSession(first!.sessionToken);
    expect(customer?.email).toBe("anna.test@example.com");
    const [session] = await db().select().from(customerSessions);
    expect(session.tokenHash).not.toBe(first!.sessionToken);
  });

  it("refuses a link that has expired", async () => {
    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const { url } = await requestLoginLink("anna.test@example.com");
    await db()
      .update(customerLoginTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await consumeLoginToken(tokenOf(url!))).toBeNull();
  });

  it("logs out for real: one browser, or every browser", async () => {
    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const login = async () =>
      (await consumeLoginToken(tokenOf((await requestLoginLink("anna.test@example.com")).url!)))!;
    const phone = await login();
    const laptop = await login();

    await endSession(phone.sessionToken);
    expect(await customerForSession(phone.sessionToken)).toBeNull();
    expect(await customerForSession(laptop.sessionToken)).not.toBeNull();

    await endAllSessions(laptop.customerId);
    expect(await customerForSession(laptop.sessionToken)).toBeNull();
    expect(await customerForSession(undefined)).toBeNull();
  });

  it("shows a customer their own paid orders and nobody else's", async () => {
    const { variant } = await seedCap(6);
    const mine = await paidOrder(variant.id);
    await paidOrder(variant.id, { email: "bo@example.com" });
    // An unpaid checkout of mine is not order history.
    await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });

    const [anna] = await db()
      .select()
      .from(customers)
      .where(eq(customers.email, "anna.test@example.com"));
    const [order] = await db().select().from(orders).where(eq(orders.id, mine));
    const history = await accountOrders(anna);
    expect(history.map((o) => o.number)).toEqual([order.number]);
    expect(history[0].publicToken).toBe(order.publicToken);
  });

  it("saves the profile and switches club membership with consent", async () => {
    const { variant } = await seedCap(3);
    await paidOrder(variant.id);
    const [anna] = await db().select().from(customers);

    expect(await updateProfile(anna.id, { firstName: " Anna ", lastName: "Ny", phone: "abc" })).toMatchObject({
      ok: false,
    });
    expect(
      await updateProfile(anna.id, { firstName: " Anna ", lastName: "Ny", phone: "070-123 45 67" }),
    ).toEqual({ ok: true });

    await setClubMembership(anna.id, true);
    let [row] = await db().select().from(customers);
    expect(row).toMatchObject({
      firstName: "Anna",
      lastName: "Ny",
      phone: "+46701234567",
      clubMember: true,
      marketingConsent: true,
      consentSource: "konto",
    });
    expect(row.unsubscribedAt).toBeNull();

    await setClubMembership(anna.id, false);
    [row] = await db().select().from(customers);
    expect(row).toMatchObject({ clubMember: false, marketingConsent: false });
    expect(row.unsubscribedAt).not.toBeNull();
  });
});
