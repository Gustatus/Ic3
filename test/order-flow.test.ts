/**
 * The order pipeline against a real Postgres (database ic3_test), with the
 * payment and carrier simulators standing in for Mollie and PostNord.
 *
 * These tests are the answer to "can we lose or double an order?".
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { startCheckout } from "@/server/checkout";
import { closeDb } from "@/server/db/client";
import {
  customers,
  emails,
  jobs,
  orders,
  shipments,
  stockMovements,
  variants,
} from "@/server/db/schema";
import { runDueJobs } from "@/server/jobs/runner";
import { CheckoutFailed, createOrder } from "@/server/orders/create";
import {
  beginRefund,
  finalizeRefund,
  markDelivered,
  markShipped,
  RefundError,
} from "@/server/orders/transitions";
import { devProvider } from "@/server/payments/dev";
import { expireStaleOrders, syncPayment } from "@/server/payments/sync";
import { bookShipmentForOrder, rebookShipment } from "@/server/shipping/book";

import { checkoutInput, db, resetDb, seedCap } from "./helpers";

const ORIGIN = "https://ic3sweden.test";

async function stock(variantId: string) {
  const [v] = await db().select().from(variants).where(eq(variants.id, variantId));
  return { onHand: v.stockOnHand, reserved: v.stockReserved };
}
async function order(id: string) {
  const [o] = await db().select().from(orders).where(eq(orders.id, id));
  return o;
}
async function mails(orderId: string) {
  return db().select().from(emails).where(eq(emails.orderId, orderId));
}
async function checkoutAndPay(variantId: string, overrides: Record<string, unknown> = {}) {
  const started = await startCheckout(checkoutInput(variantId, overrides), { origin: ORIGIN });
  const ref = started.order.paymentRef!;
  devProvider.settle(ref, "paid", "swish");
  await syncPayment(ref);
  return { orderId: started.order.id, ref };
}

beforeEach(resetDb);
afterAll(closeDb);

describe("paid order, start to finish", () => {
  it("reserves stock, takes payment, books a label and mails customer and shop", async () => {
    const { variant } = await seedCap(5);

    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    expect(started.next.kind).toBe("redirect");
    expect(started.order.status).toBe("pending");
    expect(started.order.number).toBe(1100);
    // Normalised on the way in.
    expect(started.order.email).toBe("anna.test@example.com");
    expect(started.order.phone).toBe("+46701234567");
    expect(started.order.shipPostalCode).toBe("591 94");
    // 299 kr + 49 kr frakt, moms 20 % av bruttot.
    expect(started.order.subtotalOre).toBe(29900);
    expect(started.order.shippingOre).toBe(4900);
    expect(started.order.totalOre).toBe(34800);
    expect(started.order.vatOre).toBe(6960);
    expect(await stock(variant.id)).toEqual({ onHand: 5, reserved: 1 });

    const ref = started.order.paymentRef!;
    devProvider.settle(ref, "paid", "swish");
    const synced = await syncPayment(ref);
    expect(synced.outcome).toBe("paid");

    const paid = await order(started.order.id);
    expect(paid.status).toBe("paid");
    expect(paid.paymentMethod).toBe("swish");
    expect(paid.customerId).not.toBeNull();
    expect(await stock(variant.id)).toEqual({ onHand: 4, reserved: 0 });
    const moves = await db().select().from(stockMovements);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ delta: -1, balanceAfter: 4, reason: "sale" });

    const stats = await runDueJobs({ orderId: paid.id });
    expect(stats.failed).toBe(0);

    const [shipment] = await db().select().from(shipments).where(eq(shipments.orderId, paid.id));
    expect(shipment.status).toBe("booked");
    expect(shipment.trackingNumber).toMatch(/^TEST\d+SE$/);
    expect(shipment.labelPdf!.subarray(0, 4).toString()).toBe("%PDF");
    expect((await order(paid.id)).fulfillmentStatus).toBe("label_created");

    const sent = await mails(paid.id);
    const confirmation = sent.find((m) => m.template === "order_confirmation")!;
    expect(confirmation.toAddress).toBe("anna.test@example.com");
    expect(confirmation.subject).toContain("#1100");
    expect(confirmation.html).toContain("Tack, Anna.");
    // The tracking number is already in the first mail.
    expect(confirmation.html).toContain(shipment.trackingNumber!);
    expect(confirmation.html).toContain("348");
    expect(sent.some((m) => m.template === "admin_new_order")).toBe(true);
  });

  it("does nothing new when the same payment is reported again", async () => {
    const { variant } = await seedCap(5);
    const { orderId, ref } = await checkoutAndPay(variant.id);
    await runDueJobs({ orderId });
    const before = {
      stock: await stock(variant.id),
      mails: (await mails(orderId)).length,
      jobs: (await db().select().from(jobs)).length,
    };

    for (let i = 0; i < 3; i += 1) {
      expect((await syncPayment(ref)).outcome).toBe("already_paid");
    }
    await runDueJobs({});

    expect(await stock(variant.id)).toEqual(before.stock);
    expect((await mails(orderId)).length).toBe(before.mails);
    expect((await db().select().from(jobs)).length).toBe(before.jobs);
    expect(await db().select().from(shipments)).toHaveLength(1);
  });

  it("handles two simultaneous 'paid' notifications as one", async () => {
    const { variant } = await seedCap(5);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    const ref = started.order.paymentRef!;
    devProvider.settle(ref, "paid", "card");

    const results = await Promise.all([syncPayment(ref), syncPayment(ref), syncPayment(ref)]);
    expect(results.filter((r) => r.outcome === "paid")).toHaveLength(1);
    expect(await stock(variant.id)).toEqual({ onHand: 4, reserved: 0 });
    expect(await db().select().from(stockMovements)).toHaveLength(1);
  });

  it("moves through shipped and delivered, mailing the customer once each", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    await runDueJobs({ orderId });

    expect(await markShipped({ orderId, actor: "admin" })).toBe(true);
    expect(await markShipped({ orderId, actor: "admin" })).toBe(false);
    await runDueJobs({ orderId });
    const shippedMails = (await mails(orderId)).filter((m) => m.template === "order_shipped");
    expect(shippedMails).toHaveLength(1);
    expect(shippedMails[0].html).toContain("Nu är den på väg.");

    expect(await markDelivered({ orderId, actor: "postnord" })).toBe(true);
    expect((await order(orderId)).fulfillmentStatus).toBe("delivered");
    const [review] = await db()
      .select()
      .from(jobs)
      .where(and(eq(jobs.orderId, orderId), eq(jobs.type, "email.review_request")));
    // Scheduled days ahead, not sent on the spot.
    expect(review.runAfter.getTime()).toBeGreaterThan(Date.now() + 3 * 86_400_000);
  });
});

describe("stock can never be oversold", () => {
  it("lets exactly one of two simultaneous buyers have the last cap", async () => {
    const { variant } = await seedCap(1);
    const attempts = await Promise.allSettled([
      createOrder(checkoutInput(variant.id)),
      createOrder(checkoutInput(variant.id, { email: "b@example.com" })),
    ]);
    const ok = attempts.filter((a) => a.status === "fulfilled");
    const failed = attempts.filter((a) => a.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0].reason as CheckoutFailed).detail.code).toBe("out_of_stock");
    expect(await stock(variant.id)).toEqual({ onHand: 1, reserved: 1 });
  });

  it("refuses more than is available and reserves nothing", async () => {
    const { variant } = await seedCap(2);
    await expect(
      createOrder(checkoutInput(variant.id, { lines: [{ variantId: variant.id, quantity: 3 }] })),
    ).rejects.toMatchObject({ detail: { code: "out_of_stock" } });
    expect(await stock(variant.id)).toEqual({ onHand: 2, reserved: 0 });
  });

  it("takes the price from the database, whatever the browser sends", async () => {
    const { variant } = await seedCap(5);
    const { order: o } = await createOrder(
      checkoutInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: 2, price: 1, unitPriceOre: 1 }],
        totalOre: 1,
      }),
    );
    expect(o.totalOre).toBe(2 * 29900 + 4900);
  });

  it("returns the same order when the same checkout is submitted twice", async () => {
    const { variant } = await seedCap(5);
    const input = checkoutInput(variant.id);
    const a = await createOrder(input);
    const b = await createOrder(input);
    expect(b.reused).toBe(true);
    expect(b.order.id).toBe(a.order.id);
    expect(await stock(variant.id)).toEqual({ onHand: 5, reserved: 1 });
  });
});

describe("checkout validation", () => {
  it("stops an address without a house number unless the customer confirms it", async () => {
    const { variant } = await seedCap(5);
    await expect(
      createOrder(checkoutInput(variant.id, { address1: "Hällbyvårborg" })),
    ).rejects.toMatchObject({
      detail: { code: "invalid", issues: [{ code: "missing_house_number", soft: true }] },
    });
    const ok = await createOrder(
      checkoutInput(variant.id, { address1: "Hällbyvårborg", confirmNoHouseNumber: true }),
    );
    expect(ok.order.shipAddress1).toBe("Hällbyvårborg");
  });

  it("requires the terms to be accepted", async () => {
    const { variant } = await seedCap(5);
    await expect(
      createOrder(checkoutInput(variant.id, { acceptTerms: false })),
    ).rejects.toBeInstanceOf(CheckoutFailed);
    expect(await stock(variant.id)).toEqual({ onHand: 5, reserved: 0 });
  });
});

describe("abandoned and late payments", () => {
  it("releases the stock of an abandoned checkout", async () => {
    const { variant } = await seedCap(3);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    await db()
      .update(orders)
      .set({ reservationExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, started.order.id));

    const result = await expireStaleOrders();
    expect(result.cancelled).toBe(1);
    expect((await order(started.order.id)).status).toBe("cancelled");
    expect(await stock(variant.id)).toEqual({ onHand: 3, reserved: 0 });
  });

  it("rescues an order that was paid but whose notification never arrived", async () => {
    const { variant } = await seedCap(3);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    devProvider.settle(started.order.paymentRef!, "paid", "klarna");
    // No webhook. Only the clock runs out.
    await db()
      .update(orders)
      .set({ reservationExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, started.order.id));

    const result = await expireStaleOrders();
    expect(result).toMatchObject({ rescued: 1, cancelled: 0 });
    expect((await order(started.order.id)).status).toBe("paid");
    expect(await stock(variant.id)).toEqual({ onHand: 2, reserved: 0 });
  });

  it("honours a payment that lands after the hold expired", async () => {
    const { variant } = await seedCap(3);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    const ref = started.order.paymentRef!;
    await db()
      .update(orders)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(orders.id, started.order.id));
    await db().update(variants).set({ stockReserved: 0 }).where(eq(variants.id, variant.id));

    devProvider.settle(ref, "paid", "swish");
    expect((await syncPayment(ref)).outcome).toBe("paid");
    const o = await order(started.order.id);
    expect(o.status).toBe("paid");
    expect(o.attention).toBeNull();
    expect(await stock(variant.id)).toEqual({ onHand: 2, reserved: 0 });
  });

  it("flags a late payment for a human when the stock is gone, and books no label", async () => {
    const { variant } = await seedCap(1);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    const ref = started.order.paymentRef!;
    await db()
      .update(orders)
      .set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(orders.id, started.order.id));
    // Meanwhile the last cap was sold to someone else.
    await db()
      .update(variants)
      .set({ stockReserved: 0, stockOnHand: 0 })
      .where(eq(variants.id, variant.id));

    devProvider.settle(ref, "paid", "swish");
    await syncPayment(ref);
    const o = await order(started.order.id);
    expect(o.status).toBe("paid");
    expect(o.attention).toContain("Sålt utan lager");
    expect(await stock(variant.id)).toEqual({ onHand: 0, reserved: 0 });

    await runDueJobs({ orderId: o.id });
    expect(await db().select().from(shipments)).toHaveLength(0);
    // The shop is told, and the customer still gets a confirmation.
    const sent = await mails(o.id);
    expect(sent.find((m) => m.template === "admin_new_order")!.subject).toContain("⚠");
    expect(sent.some((m) => m.template === "order_confirmation")).toBe(true);
  });

  it("flags an amount that does not match the order", async () => {
    const { variant } = await seedCap(3);
    const started = await startCheckout(checkoutInput(variant.id), { origin: ORIGIN });
    const ref = started.order.paymentRef!;
    devProvider.settle(ref, "paid", "card");
    const original = devProvider.fetch.bind(devProvider);
    devProvider.fetch = async (r) => ({ ...(await original(r)), amountOre: 100 });
    try {
      await syncPayment(ref);
    } finally {
      devProvider.fetch = original;
    }
    expect((await order(started.order.id)).attention).toContain("stämmer inte");
  });
});

describe("label booking is never doubled", () => {
  it("books once even when the booking job runs repeatedly", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    const outcomes = [
      (await bookShipmentForOrder(orderId)).outcome,
      (await bookShipmentForOrder(orderId)).outcome,
      (await bookShipmentForOrder(orderId)).outcome,
    ];
    expect(outcomes).toEqual(["booked", "already_booked", "already_booked"]);
    expect(await db().select().from(shipments)).toHaveLength(1);
  });

  it("hands an interrupted booking to a human instead of booking again", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    // A previous attempt died between "calling PostNord" and "saving the answer".
    await db().insert(shipments).values({ orderId, carrier: "simulated", status: "booking" });

    const result = await bookShipmentForOrder(orderId);
    expect(result.outcome).toBe("needs_review");
    const [s] = await db().select().from(shipments);
    expect(s.status).toBe("needs_review");
    expect(s.trackingNumber).toBeNull();
    expect((await order(orderId)).attention).toContain("PostNord Portal");
  });

  it("reports a rejected address, alerts the shop, and books after a fix", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id, { address1: "AVVISA 1" });
    await runDueJobs({ orderId });

    let [s] = await db().select().from(shipments);
    expect(s.status).toBe("failed");
    expect((await order(orderId)).attention).toContain("kunde inte skapas");
    const sent = await mails(orderId);
    expect(sent.some((m) => m.template === "admin_alert")).toBe(true);
    // The customer still got a confirmation — just without a tracking number.
    expect(sent.some((m) => m.template === "order_confirmation")).toBe(true);

    await db().update(orders).set({ shipAddress1: "Storgatan 1" }).where(eq(orders.id, orderId));
    await rebookShipment({ orderId, actor: "admin" });
    await runDueJobs({ orderId });
    const live = (await db().select().from(shipments)).filter((x) => x.status !== "voided");
    expect(live).toHaveLength(1);
    [s] = live;
    expect(s.status).toBe("booked");
    expect((await order(orderId)).attention).toBeNull();
  });
});

describe("refunds", () => {
  it("refunds in full, puts the cap back and mails the customer", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    await runDueJobs({ orderId });

    const { refundId } = await beginRefund({
      orderId,
      amountOre: 34800,
      restock: true,
      actor: "admin",
      reason: "Ångrat köp",
    });
    expect(await finalizeRefund({ refundId, providerRef: "re_1" })).toBe(true);
    // The provider's own notification arrives too — must not apply twice.
    expect(await finalizeRefund({ refundId, providerRef: "re_1" })).toBe(false);

    const o = await order(orderId);
    expect(o.status).toBe("refunded");
    expect(o.refundedOre).toBe(34800);
    expect(await stock(variant.id)).toEqual({ onHand: 5, reserved: 0 });
    // The unused label is voided.
    const [s] = await db().select().from(shipments);
    expect(s.status).toBe("voided");

    await runDueJobs({ orderId });
    expect((await mails(orderId)).some((m) => m.template === "refund")).toBe(true);
  });

  it("never refunds more than was paid, even across two requests", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    await beginRefund({ orderId, amountOre: 30000, restock: false, actor: "admin" });
    await expect(
      beginRefund({ orderId, amountOre: 5000, restock: false, actor: "admin" }),
    ).rejects.toBeInstanceOf(RefundError);
  });

  it("marks a partial refund as partial", async () => {
    const { variant } = await seedCap(5);
    const { orderId } = await checkoutAndPay(variant.id);
    const { refundId } = await beginRefund({
      orderId,
      amountOre: 4900,
      restock: false,
      actor: "admin",
    });
    await finalizeRefund({ refundId, providerRef: "re_2" });
    const o = await order(orderId);
    expect(o.status).toBe("partially_refunded");
    expect(o.refundedOre).toBe(4900);
  });
});

describe("customers and consent", () => {
  it("creates one customer per e-mail and only subscribes on an explicit tick", async () => {
    const { variant } = await seedCap(5);
    await checkoutAndPay(variant.id);
    let [c] = await db().select().from(customers);
    expect(c.marketingConsent).toBe(false);
    expect(c.clubMember).toBe(false);

    await checkoutAndPay(variant.id, { marketingOptIn: true });
    const all = await db().select().from(customers);
    expect(all).toHaveLength(1);
    [c] = all;
    expect(c.marketingConsent).toBe(true);
    expect(c.clubMember).toBe(true);
    expect(c.consentSource).toBe("checkout");

    // A later order without the tick does not remove the consent.
    await checkoutAndPay(variant.id);
    [c] = await db().select().from(customers);
    expect(c.marketingConsent).toBe(true);
  });
});

describe("manual label mode", () => {
  it("queues the order for a hand-booked label and mails tracking once the number is typed in", async () => {
    const { setManualTracking } = await import("@/server/shipping/book");
    const { variant } = await seedCap(5);
    process.env.SHIPPING_MODE = "manual";
    try {
      const { orderId } = await checkoutAndPay(variant.id);
      await runDueJobs({ orderId });
      const [s] = await db().select().from(shipments);
      expect(s.status).toBe("awaiting_manual");
      // The shop is told to book it by hand; the customer is not promised a number yet.
      const first = await mails(orderId);
      expect(first.find((m) => m.template === "admin_new_order")!.html).toContain(
        "PostNord Portal",
      );
      expect(first.some((m) => m.template === "order_shipped")).toBe(false);

      expect(
        (await setManualTracking({ orderId, trackingNumber: "x", actor: "admin" })).ok,
      ).toBe(false);
      expect(
        (await setManualTracking({ orderId, trackingNumber: "uo 399 893 344 se", actor: "admin" }))
          .ok,
      ).toBe(true);
      await runDueJobs({ orderId });

      expect((await order(orderId)).fulfillmentStatus).toBe("shipped");
      const shipped = (await mails(orderId)).find((m) => m.template === "order_shipped")!;
      expect(shipped.html).toContain("UO399893344SE");
    } finally {
      process.env.SHIPPING_MODE = "simulated";
    }
  });
});
