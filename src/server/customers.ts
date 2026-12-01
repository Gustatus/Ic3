/**
 * Customers, club members and newsletter subscribers.
 *
 * One row per e-mail address. "Subscriber" and "club member" are flags on
 * that row, not separate lists — so a person who buys, joins the club and
 * later opts out is still one person with one history.
 */
import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { getDb, type Db } from "./db/client";
import { customerLoginTokens, customerSessions, customers, orders } from "./db/schema";
import { enqueue } from "./jobs/queue";
import { normalizeEmail } from "./shipping/address";
import { randomToken } from "./tokens";

export type CustomerRow = typeof customers.$inferSelect;
export type SignupSource = "klubb" | "nyhetsbrev";

/**
 * Sign-up from the site (footer box or /klubb). Both sources join the club —
 * it is the same mailing. Idempotent; a returning subscriber is not mailed a
 * second welcome.
 */
export async function subscribe(
  rawEmail: string,
  source: SignupSource,
  db: Db = getDb(),
): Promise<{ ok: true; customerId: string } | { ok: false; error: string }> {
  const email = normalizeEmail(rawEmail);
  if (!email) return { ok: false, error: "Ogiltig e-postadress." };
  const now = new Date();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(customers)
      .values({
        email,
        unsubscribeToken: randomToken(18),
        source: "signup",
        marketingConsent: true,
        consentAt: now,
        consentSource: source,
        clubMember: true,
        clubJoinedAt: now,
      })
      .onConflictDoUpdate({
        target: customers.email,
        set: {
          // Signing up again is a fresh, explicit opt-in.
          marketingConsent: true,
          consentAt: now,
          consentSource: source,
          unsubscribedAt: null,
          clubMember: true,
          clubJoinedAt: sql`COALESCE(${customers.clubJoinedAt}, ${now.toISOString()}::timestamptz)`,
          updatedAt: now,
        },
      })
      .returning({ id: customers.id });
    await enqueue(tx, {
      type: "email.club_welcome",
      payload: { customerId: row.id },
      dedupeKey: `email:club-welcome:${row.id}`,
    });
    return { ok: true as const, customerId: row.id };
  });
}

export async function getByUnsubscribeToken(
  token: string,
  db: Db = getDb(),
): Promise<CustomerRow | null> {
  if (!token || token.length > 80) return null;
  const row = await db.query.customers.findFirst({
    where: eq(customers.unsubscribeToken, token),
  });
  return row ?? null;
}

/** Opt out of marketing mail. Order mails (receipts, tracking) are unaffected. */
export async function unsubscribe(token: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .update(customers)
    .set({
      marketingConsent: false,
      clubMember: false,
      unsubscribedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(customers.unsubscribeToken, token))
    .returning({ id: customers.id });
  return rows.length === 1;
}

export type Audience = "club" | "subscribers" | "buyers";

/** People who may receive a marketing mail right now. */
export async function audienceCustomers(
  audience: Audience,
  db: Db = getDb(),
): Promise<CustomerRow[]> {
  const consenting = and(
    eq(customers.marketingConsent, true),
    isNull(customers.unsubscribedAt),
  );
  if (audience === "club") {
    return db
      .select()
      .from(customers)
      .where(and(consenting, eq(customers.clubMember, true)))
      .orderBy(desc(customers.createdAt));
  }
  if (audience === "buyers") {
    // Consenting customers with at least one paid order.
    return db
      .select()
      .from(customers)
      .where(
        and(
          consenting,
          sql`EXISTS (SELECT 1 FROM ${orders} WHERE ${orders.customerId} = ${customers.id} AND ${orders.status} IN ('paid','partially_refunded'))`,
        ),
      )
      .orderBy(desc(customers.createdAt));
  }
  return db.select().from(customers).where(consenting).orderBy(desc(customers.createdAt));
}

/**
 * GDPR erasure: remove what identifies the person, keep the order rows the
 * Bookkeeping Act requires (amounts, dates, items) without the name on them.
 */
export async function anonymizeCustomer(customerId: string, db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    const gone = `raderad-${customerId.slice(0, 8)}@anonym.invalid`;
    await tx
      .update(customers)
      .set({
        email: gone,
        firstName: null,
        lastName: null,
        phone: null,
        notes: null,
        marketingConsent: false,
        clubMember: false,
        unsubscribedAt: new Date(),
        externalId: null,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId));
    await tx
      .update(orders)
      .set({
        email: gone,
        phone: null,
        shipFirstName: "Raderad",
        shipLastName: "kund",
        shipAddress1: "—",
        shipAddress2: null,
        customerNote: null,
        updatedAt: new Date(),
      })
      .where(eq(orders.customerId, customerId));
    // A deleted customer is logged out everywhere and cannot log in again.
    await tx.delete(customerSessions).where(eq(customerSessions.customerId, customerId));
    await tx.delete(customerLoginTokens).where(eq(customerLoginTokens.customerId, customerId));
  });
}
