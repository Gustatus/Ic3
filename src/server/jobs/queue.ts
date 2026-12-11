/**
 * Job queue on Postgres.
 *
 * Why it exists: booking a label and sending mail are calls to other
 * companies' servers. They fail, time out and get retried. If those calls sat
 * inside the "payment received" handler, a hiccup at PostNord would mean a
 * paid order with no label and no e-mail — and nothing left to notice it.
 * Instead the handler writes the order AND its to-do list in one transaction;
 * the to-do list is worked off afterwards and retried until done.
 */
import "server-only";

import { and, asc, eq, inArray, lt, lte, sql } from "drizzle-orm";

import { getDb, type DbOrTx } from "../db/client";
import { jobs } from "../db/schema";

export type JobType =
  | "shipment.book"
  | "shipment.track"
  | "email.order_confirmation"
  | "email.admin_new_order"
  | "email.shipped"
  | "email.order_link"
  | "email.review_request"
  | "email.refund"
  | "email.club_welcome"
  | "email.account_welcome"
  | "email.contact_notification"
  | "email.admin_alert"
  | "alert.low_stock"
  | "campaign.send";

export type Job = typeof jobs.$inferSelect;

export type EnqueueInput = {
  type: JobType;
  payload?: Record<string, unknown>;
  orderId?: string;
  /** Jobs with the same key are queued once — safe to call repeatedly. */
  dedupeKey?: string;
  runAfter?: Date;
  maxAttempts?: number;
};

export async function enqueue(db: DbOrTx, input: EnqueueInput): Promise<void> {
  await db
    .insert(jobs)
    .values({
      type: input.type,
      payload: input.payload ?? {},
      orderId: input.orderId,
      dedupeKey: input.dedupeKey,
      runAfter: input.runAfter ?? new Date(),
      maxAttempts: input.maxAttempts ?? 8,
    })
    .onConflictDoNothing({ target: jobs.dedupeKey });
}

/** Thrown by a handler when retrying cannot help (bad data, rejected address). */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

/** 1 min, 5 min, 15 min, 1 h, 3 h, 6 h, 12 h — then the job is dead. */
const BACKOFF_MINUTES = [1, 5, 15, 60, 180, 360, 720];

export function backoffMs(attempt: number): number {
  const idx = Math.min(Math.max(attempt - 1, 0), BACKOFF_MINUTES.length - 1);
  return BACKOFF_MINUTES[idx] * 60_000;
}

/** A "running" job older than this crashed mid-flight and is put back. */
const STALE_LOCK_MS = 5 * 60_000;

export async function requeueStale(db: DbOrTx = getDb()): Promise<number> {
  const rows = await db
    .update(jobs)
    .set({ status: "queued", lockedAt: null })
    .where(
      and(
        eq(jobs.status, "running"),
        lt(jobs.lockedAt, new Date(Date.now() - STALE_LOCK_MS)),
      ),
    )
    .returning({ id: jobs.id });
  return rows.length;
}

/**
 * Takes the next due job and marks it running. SKIP LOCKED means two workers
 * running at the same moment can never pick the same job.
 */
export async function claimNext(
  filter: { orderId?: string } = {},
  db = getDb(),
): Promise<Job | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.status, "queued"),
          lte(jobs.runAfter, new Date()),
          filter.orderId ? eq(jobs.orderId, filter.orderId) : undefined,
        ),
      )
      .orderBy(asc(jobs.runAfter), asc(jobs.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!next) return null;
    const [claimed] = await tx
      .update(jobs)
      .set({
        status: "running",
        lockedAt: new Date(),
        attempts: sql`${jobs.attempts} + 1`,
      })
      .where(eq(jobs.id, next.id))
      .returning();
    return claimed ?? null;
  });
}

export async function completeJob(id: string, db: DbOrTx = getDb()): Promise<void> {
  await db
    .update(jobs)
    .set({ status: "done", finishedAt: new Date(), lockedAt: null, lastError: null })
    .where(eq(jobs.id, id));
}

/** Returns true when the job is now dead (no more retries). */
export async function failJob(
  job: Job,
  error: unknown,
  db: DbOrTx = getDb(),
): Promise<boolean> {
  const message = (error instanceof Error ? error.message : String(error)).slice(
    0,
    2000,
  );
  const permanent = error instanceof PermanentJobError;
  const dead = permanent || job.attempts >= job.maxAttempts;
  await db
    .update(jobs)
    .set(
      dead
        ? { status: "dead", finishedAt: new Date(), lockedAt: null, lastError: message }
        : {
            status: "queued",
            lockedAt: null,
            lastError: message,
            runAfter: new Date(Date.now() + backoffMs(job.attempts)),
          },
    )
    .where(eq(jobs.id, job.id));
  return dead;
}

/** Put a dead or waiting job back at the front — the admin "Försök igen" button. */
export async function retryJob(id: string, db: DbOrTx = getDb()): Promise<void> {
  await db
    .update(jobs)
    .set({
      status: "queued",
      runAfter: new Date(),
      attempts: 0,
      lockedAt: null,
      finishedAt: null,
    })
    .where(and(eq(jobs.id, id), inArray(jobs.status, ["dead", "queued"])));
}

/** Make an already-queued job due now (used to run the confirmation right after booking). */
export async function promote(dedupeKey: string, db: DbOrTx = getDb()): Promise<void> {
  await db
    .update(jobs)
    .set({ runAfter: new Date() })
    .where(and(eq(jobs.dedupeKey, dedupeKey), eq(jobs.status, "queued")));
}
