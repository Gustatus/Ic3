/**
 * Product reviews.
 *
 * A review can only be written through the link in the review-request mail,
 * which is tied to a paid, delivered order — so every review is a verified
 * purchase. Nothing is published until someone approves it in admin. Both
 * facts are stated next to the reviews on the product page (the Marketing
 * Act requires telling customers how reviews are verified).
 */
import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";

import { getDb, type Db } from "./db/client";
import { products, reviews } from "./db/schema";

export type ReviewRow = typeof reviews.$inferSelect;

export type PublicReview = {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  displayName: string;
  verified: boolean;
  reply: string | null;
  submittedAt: string;
};

export async function getReviewByToken(
  token: string,
  db: Db = getDb(),
): Promise<{ review: ReviewRow; productTitle: string; productHandle: string } | null> {
  if (!token || token.length > 80) return null;
  const [row] = await db
    .select({ review: reviews, title: products.title, handle: products.handle })
    .from(reviews)
    .innerJoin(products, eq(products.id, reviews.productId))
    .where(eq(reviews.token, token));
  if (!row) return null;
  return { review: row.review, productTitle: row.title, productHandle: row.handle };
}

export async function submitReview(
  input: { token: string; rating: number; title?: string; body?: string; displayName?: string },
  db: Db = getDb(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rating = Math.round(Number(input.rating));
  if (!(rating >= 1 && rating <= 5)) return { ok: false, error: "Välj ett betyg mellan 1 och 5." };
  const body = (input.body ?? "").trim().slice(0, 2000);
  const title = (input.title ?? "").trim().slice(0, 120);
  const displayName = (input.displayName ?? "").trim().slice(0, 40);
  const rows = await db
    .update(reviews)
    .set({
      rating,
      title: title || null,
      body: body || null,
      ...(displayName ? { displayName } : {}),
      status: "pending",
      submittedAt: new Date(),
    })
    // Only an unanswered request can be filled in — a published review
    // cannot be silently rewritten through the old link.
    .where(and(eq(reviews.token, input.token), eq(reviews.status, "requested")))
    .returning({ id: reviews.id });
  if (!rows.length) return { ok: false, error: "Länken är redan använd eller ogiltig." };
  return { ok: true };
}

export async function listApprovedReviews(
  productId: string,
  db: Db = getDb(),
): Promise<PublicReview[]> {
  const rows = await db
    .select()
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.status, "approved")))
    .orderBy(desc(reviews.submittedAt))
    .limit(50);
  return rows.map((r) => ({
    id: r.id,
    rating: r.rating ?? 0,
    title: r.title,
    body: r.body,
    displayName: r.displayName || "Kund",
    verified: r.verified,
    reply: r.reply,
    submittedAt: (r.submittedAt ?? r.createdAt).toISOString(),
  }));
}

export async function ratingSummary(
  productId: string,
  db: Db = getDb(),
): Promise<{ count: number; average: number }> {
  const [row] = await db
    .select({
      count: sql<number>`COUNT(*)::int`,
      average: sql<number>`COALESCE(AVG(${reviews.rating}), 0)::float`,
    })
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.status, "approved")));
  return { count: row?.count ?? 0, average: Math.round((row?.average ?? 0) * 10) / 10 };
}

export async function moderateReview(
  id: string,
  status: "approved" | "rejected" | "pending",
  db: Db = getDb(),
): Promise<void> {
  await db.update(reviews).set({ status }).where(eq(reviews.id, id));
}

export async function replyToReview(id: string, reply: string, db: Db = getDb()): Promise<void> {
  const text = reply.trim().slice(0, 1000);
  await db
    .update(reviews)
    .set({ reply: text || null, repliedAt: text ? new Date() : null })
    .where(eq(reviews.id, id));
}
