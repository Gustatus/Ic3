/**
 * The shop's heartbeat: release abandoned checkouts (rescuing any that were
 * actually paid), refresh parcel tracking, work off the job queue.
 *
 * It is driven from two directions so it never depends on one trigger:
 *   - the scheduled call to /api/cron/tick, and
 *   - maybeTick(), called in the background from ordinary traffic (an admin
 *     opening the dashboard, a customer in the checkout). If the last run is
 *     more than ten minutes old, one of those requests starts a new one.
 */
import "server-only";

import { sql } from "drizzle-orm";

import { getDb, isDbConfigured, type Db } from "./db/client";
import { settings } from "./db/schema";
import { runDueJobs } from "./jobs/runner";
import { expireStaleOrders } from "./payments/sync";
import { refreshTracking } from "./shipping/book";

export type TickRecord = {
  at: string;
  ms: number;
  source: string;
  stats: Record<string, unknown>;
  errors: string[];
};

const KEY = "tick";
const MIN_INTERVAL_MS = 10 * 60_000;

export async function runTick(source: string, db: Db = getDb()): Promise<TickRecord> {
  const started = Date.now();
  const stats: Record<string, unknown> = {};
  const errors: string[] = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      stats[name] = await fn();
    } catch (err) {
      // One failing step must not stop the others.
      console.error(`[tick] ${name}`, err);
      errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  await step("orders", () => expireStaleOrders(db));
  await step("tracking", () => refreshTracking(db));
  await step("jobs", () => runDueJobs({ budgetMs: 30_000, db }));

  const record: TickRecord = {
    at: new Date().toISOString(),
    ms: Date.now() - started,
    source,
    stats,
    errors,
  };
  await db
    .insert(settings)
    .values({ key: KEY, value: record })
    .onConflictDoUpdate({ target: settings.key, set: { value: record, updatedAt: new Date() } })
    .catch((err) => console.error("[tick] kunde inte spara körningen", err));
  return record;
}

/**
 * Starts a tick if the last one is old enough. Safe to call from many
 * requests at once: the claim is a single conditional UPDATE, so only one of
 * them proceeds. Never throws.
 */
export async function maybeTick(source: string): Promise<void> {
  if (!isDbConfigured) return;
  try {
    const db = getDb();
    const cutoff = new Date(Date.now() - MIN_INTERVAL_MS).toISOString();
    const claim: TickRecord = {
      at: new Date().toISOString(),
      ms: 0,
      source: `${source} (pågår)`,
      stats: {},
      errors: [],
    };
    const claimed = await db
      .insert(settings)
      .values({ key: KEY, value: claim })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: claim, updatedAt: new Date() },
        setWhere: sql`${settings.value}->>'at' < ${cutoff}`,
      })
      .returning({ key: settings.key });
    if (!claimed.length) return;
    await runTick(source, db);
  } catch (err) {
    console.error("[tick] maybeTick", err);
  }
}
