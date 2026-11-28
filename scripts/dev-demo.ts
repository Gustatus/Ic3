/**
 * Fills the LOCAL development database with a handful of realistic orders,
 * customers, reviews and messages, by running them through the real order
 * pipeline (simulated payment + simulated label).
 *
 *   npm run db:demo
 *
 * Refuses to run against anything but a localhost database.
 */
import { eq } from "drizzle-orm";

import { startCheckout } from "../src/server/checkout";
import { subscribe } from "../src/server/customers";
import { closeDb, getDb } from "../src/server/db/client";
import { campaigns, orders, reviews, variants } from "../src/server/db/schema";
import { runDueJobs } from "../src/server/jobs/runner";
import { createMessage } from "../src/server/messages";
import { refundOrder } from "../src/server/orders/refund";
import { markDelivered, markShipped } from "../src/server/orders/transitions";
import { devProvider } from "../src/server/payments/dev";
import { syncPayment } from "../src/server/payments/sync";
import { moderateReview, submitReview } from "../src/server/reviews";

const ORIGIN = "http://localhost:3000";

const PEOPLE = [
  ["Anna", "Lindqvist", "Storgatan 12", "591 94", "Motala", "anna.lindqvist@example.com", "0701234501", "swish"],
  ["Erik", "Johansson", "Björkvägen 4B", "195 33", "Märsta", "erik.j@example.com", "0701234502", "creditcard"],
  ["Sara", "Nilsson", "Kungsgatan 31", "411 15", "Göteborg", "sara.nilsson@example.com", "0701234503", "klarna"],
  ["Oskar", "Berg", "Hamngatan 2", "972 38", "Luleå", "oskar.berg@example.com", "0701234504", "swish"],
  ["Maja", "Ek", "AVVISA 7", "635 10", "Eskilstuna", "maja.ek@example.com", "0701234505", "swish"],
  ["Linus", "Holm", "Parkvägen 9", "752 37", "Uppsala", "linus.holm@example.com", "0701234506", "creditcard"],
  ["Elsa", "Sandberg", "Ringvägen 55", "118 61", "Stockholm", "elsa.s@example.com", "0701234507", "swish"],
] as const;

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/localhost|127\.0\.0\.1/.test(url)) {
    throw new Error("db:demo körs bara mot en lokal databas.");
  }
  process.env.PAYMENT_PROVIDER = "dev";
  process.env.SHIPPING_MODE = "simulated";
  const db = getDb();
  const [variant] = await db.select().from(variants).limit(1);
  if (!variant) throw new Error("Kör npm run db:seed först.");

  const made: string[] = [];
  for (const [i, p] of PEOPLE.entries()) {
    const [firstName, lastName, address1, postalCode, city, email, phone, method] = p;
    const started = await startCheckout(
      {
        checkoutKey: `demo-checkout-${Date.now()}-${i}`,
        lines: [{ variantId: variant.id, quantity: i === 2 ? 2 : 1 }],
        email,
        phone,
        firstName,
        lastName,
        address1,
        postalCode,
        city,
        shippingMethod: "postnord-home-small",
        acceptTerms: true,
        marketingOptIn: i % 2 === 0,
        paymentMethod: method,
      },
      { origin: ORIGIN },
    );
    made.push(started.order.id);
    // The last person never pays — an open, unpaid checkout.
    if (i === PEOPLE.length - 1) continue;
    devProvider.settle(started.order.paymentRef!, "paid", method);
    await syncPayment(started.order.paymentRef!);
    await runDueJobs({ orderId: started.order.id });
  }

  // Orders 1–2: shipped, order 1 also delivered with a review.
  await markShipped({ orderId: made[0], actor: "demo" });
  await markShipped({ orderId: made[1], actor: "demo" });
  await markDelivered({ orderId: made[0], actor: "demo" });
  // Order 4: refunded in full, cap back on the shelf.
  await refundOrder({
    orderId: made[3],
    amountOre: 34800,
    reason: "Ångrat köp",
    restock: true,
    actor: "demo",
  });
  // Make the review request due now so there is something to moderate.
  await db.execute(
    `UPDATE jobs SET run_after = now() WHERE type = 'email.review_request'` as never,
  );
  await runDueJobs({});
  const [request] = await db.select().from(reviews).where(eq(reviews.orderId, made[0]));
  if (request) {
    await submitReview({
      token: request.token,
      rating: 5,
      title: "Sitter perfekt",
      body: "Snygg brodyr och bra passform. Kom snabbt.",
      displayName: "Anna",
    });
    await moderateReview(request.id, "approved");
  }
  // Backdate one paid order so the "older than two days" warning shows.
  await db
    .update(orders)
    .set({ paidAt: new Date(Date.now() - 3 * 86_400_000), createdAt: new Date(Date.now() - 3 * 86_400_000) })
    .where(eq(orders.id, made[2]));

  await subscribe("klubbmedlem1@example.com", "klubb");
  await subscribe("klubbmedlem2@example.com", "klubb");
  await subscribe("nyhetsbrev@example.com", "nyhetsbrev");
  await createMessage({
    name: "Johan Test",
    email: "johan.test@example.com",
    topic: "Fråga om storlek",
    body: "Hej! Passar kepsen ett huvud på 61 cm?\n\nMvh Johan",
  });
  await db.insert(campaigns).values({
    subject: "24 timmar före alla andra: DROP 02",
    preheader: "Du får länken ett dygn innan resten.",
    heading: "DROP 02 är här.",
    body: "Du får den här länken ett dygn innan resten av världen.\n\nDROP 02 — 349 kr. Frakt 49 kr inom Sverige.",
    ctaLabel: "Köp nu",
    ctaUrl: "http://localhost:3000/shop",
    audience: "club",
  });
  await runDueJobs({});
  console.log(`Klart: ${made.length} ordrar, 3 anmälningar, 1 meddelande, 1 utskicksutkast.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
