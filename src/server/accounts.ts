/**
 * Customer accounts — "Mitt konto".
 *
 * There are no passwords. A customer asks for a login link, it is mailed to
 * the address, and opening it logs that browser in. Owning the inbox is the
 * proof of identity — the same proof the order mails already rely on.
 *
 *   login link   single use, 15 minutes; the tokens table holds only its
 *                SHA-256 hash. (With no mail service connected the unsent
 *                mail, link included, is kept in the mail log for testing —
 *                and the login page is closed in that state.)
 *   session      opaque random token in an httpOnly cookie, hash in the
 *                database, 30 days; deleting the row logs the browser out
 *
 * An account is a row in `customers` — anyone who has bought something or
 * signed up for the club has one. Nothing is created by asking for a link.
 */
import "server-only";

import { createHash } from "node:crypto";

import { and, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";

import { getDb, type Db } from "./db/client";
import { customerLoginTokens, customerSessions, customers, orders } from "./db/schema";
import { sendEmail } from "./email/send";
import { loginLink } from "./email/templates";
import { getSettings } from "./settings";
import { normalizeEmail, normalizePhone } from "./shipping/address";
import { randomToken } from "./tokens";

export const LOGIN_LINK_MINUTES = 15;
export const SESSION_DAYS = 30;

export type AccountCustomer = typeof customers.$inferSelect;

const hash = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

function siteUrl(): string {
  // Always the configured address — never the host a request happened to
  // arrive on, which an attacker can choose.
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://ic3sweden.se").replace(/\/$/, "");
}

/**
 * Mails a login link if the address belongs to a customer. Says nothing
 * about whether it did: the caller shows the same message either way.
 * Returns the link only so tests can follow it.
 */
export async function requestLoginLink(
  rawEmail: string,
  db: Db = getDb(),
): Promise<{ sent: boolean; url?: string }> {
  const email = normalizeEmail(rawEmail);
  if (!email) return { sent: false };
  const customer = await db.query.customers.findFirst({ where: eq(customers.email, email) });
  if (!customer) return { sent: false };

  const token = randomToken(32);
  await db.insert(customerLoginTokens).values({
    customerId: customer.id,
    tokenHash: hash(token),
    expiresAt: new Date(Date.now() + LOGIN_LINK_MINUTES * 60_000),
  });
  const url = `${siteUrl()}/konto/verifiera?t=${token}`;
  const mail = loginLink(
    { settings: await getSettings(db), siteUrl: siteUrl() },
    url,
    LOGIN_LINK_MINUTES,
  );
  await sendEmail({ to: email, ...mail, template: "login_link", customerId: customer.id }, db);
  return { sent: true, url };
}

/**
 * A fresh single-use login link for a known customer — for the "Skapa konto"
 * mail after checkout. The caller mails it; nothing is sent here.
 */
export const WELCOME_LINK_MINUTES = 24 * 60;

export async function createLoginUrl(
  customerId: string,
  minutes: number = WELCOME_LINK_MINUTES,
  db: Db = getDb(),
): Promise<string> {
  const token = randomToken(32);
  await db.insert(customerLoginTokens).values({
    customerId,
    tokenHash: hash(token),
    expiresAt: new Date(Date.now() + minutes * 60_000),
  });
  return `${siteUrl()}/konto/verifiera?t=${token}`;
}

/**
 * Trades a login link for a session. The link works once: it is marked used
 * in the same statement that finds it, so two clicks cannot both succeed.
 */
export async function consumeLoginToken(
  token: string,
  db: Db = getDb(),
): Promise<{ sessionToken: string; customerId: string } | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const now = new Date();
  const [used] = await db
    .update(customerLoginTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(customerLoginTokens.tokenHash, hash(token)),
        isNull(customerLoginTokens.usedAt),
        gt(customerLoginTokens.expiresAt, now),
      ),
    )
    .returning({ customerId: customerLoginTokens.customerId });
  if (!used) return null;

  const sessionToken = randomToken(32);
  await db.insert(customerSessions).values({
    customerId: used.customerId,
    tokenHash: hash(sessionToken),
    expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000),
  });
  // Housekeeping while we are here: old links and sessions are of no use.
  await db.delete(customerLoginTokens).where(lt(customerLoginTokens.expiresAt, now));
  await db.delete(customerSessions).where(lt(customerSessions.expiresAt, now));
  return { sessionToken, customerId: used.customerId };
}

export async function customerForSession(
  sessionToken: string | undefined,
  db: Db = getDb(),
): Promise<AccountCustomer | null> {
  if (!sessionToken || sessionToken.length > 100) return null;
  const [row] = await db
    .select({ customer: customers })
    .from(customerSessions)
    .innerJoin(customers, eq(customers.id, customerSessions.customerId))
    .where(
      and(
        eq(customerSessions.tokenHash, hash(sessionToken)),
        gt(customerSessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row?.customer ?? null;
}

export async function endSession(sessionToken: string | undefined, db: Db = getDb()): Promise<void> {
  if (!sessionToken) return;
  await db.delete(customerSessions).where(eq(customerSessions.tokenHash, hash(sessionToken)));
}

/** Logs the customer out everywhere — every browser, every device. */
export async function endAllSessions(customerId: string, db: Db = getDb()): Promise<void> {
  await db.delete(customerSessions).where(eq(customerSessions.customerId, customerId));
}

/** Details to fill the checkout with: the profile plus the last delivery address. */
export async function checkoutPrefill(customer: AccountCustomer, db: Db = getDb()) {
  const [last] = await db
    .select()
    .from(orders)
    .where(eq(orders.email, customer.email))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  return {
    email: customer.email,
    firstName: customer.firstName ?? last?.shipFirstName ?? "",
    lastName: customer.lastName ?? last?.shipLastName ?? "",
    phone: customer.phone ?? last?.phone ?? "",
    address1: last?.shipAddress1 ?? "",
    address2: last?.shipAddress2 ?? "",
    postalCode: last?.shipPostalCode ?? "",
    city: last?.shipCity ?? "",
  };
}

/**
 * The customer's orders: everything placed with their e-mail address that
 * was actually paid. Abandoned and unpaid checkouts are not history.
 */
export async function accountOrders(customer: Pick<AccountCustomer, "email">, db: Db = getDb()) {
  return db
    .select({
      number: orders.number,
      publicToken: orders.publicToken,
      status: orders.status,
      fulfillmentStatus: orders.fulfillmentStatus,
      totalOre: orders.totalOre,
      refundedOre: orders.refundedOre,
      paidAt: orders.paidAt,
      createdAt: orders.createdAt,
      externalRef: orders.externalRef,
    })
    .from(orders)
    .where(
      and(
        eq(orders.email, customer.email),
        inArray(orders.status, ["paid", "partially_refunded", "refunded"]),
      ),
    )
    .orderBy(desc(sql`COALESCE(${orders.paidAt}, ${orders.createdAt})`))
    .limit(100);
}

export async function updateProfile(
  customerId: string,
  input: { firstName: string; lastName: string; phone: string },
  db: Db = getDb(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const firstName = input.firstName.trim().slice(0, 80);
  const lastName = input.lastName.trim().slice(0, 80);
  const rawPhone = input.phone.trim();
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (rawPhone && !phone) {
    return { ok: false, error: "Mobilnumret ser inte rätt ut. Skriv t.ex. 070-123 45 67." };
  }
  await db
    .update(customers)
    .set({
      firstName: firstName || null,
      lastName: lastName || null,
      phone,
      updatedAt: new Date(),
    })
    .where(eq(customers.id, customerId));
  return { ok: true };
}

/**
 * Club membership and marketing mail are one thing in this shop (the club IS
 * the mailing), so they are switched together — the same rule the sign-up
 * box and the unsubscribe link follow.
 */
export async function setClubMembership(
  customerId: string,
  member: boolean,
  db: Db = getDb(),
): Promise<void> {
  const now = new Date();
  await db
    .update(customers)
    .set(
      member
        ? {
            marketingConsent: true,
            consentAt: now,
            consentSource: "konto",
            unsubscribedAt: null,
            clubMember: true,
            clubJoinedAt: sql`COALESCE(${customers.clubJoinedAt}, ${now.toISOString()}::timestamptz)`,
            updatedAt: now,
          }
        : {
            marketingConsent: false,
            clubMember: false,
            unsubscribedAt: now,
            updatedAt: now,
          },
    )
    .where(eq(customers.id, customerId));
}
