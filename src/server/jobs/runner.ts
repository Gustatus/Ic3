/**
 * Works off the job queue. Called from three places so that nothing depends
 * on a single trigger:
 *   1. right after a payment is confirmed (so label + mail happen in seconds),
 *   2. the scheduled tick (/api/cron/tick) — the safety net,
 *   3. when an admin opens the dashboard.
 */
import "server-only";

import { getDb, type Db } from "../db/client";
import { queueAdminAlert, runHandler } from "./handlers";
import { claimNext, completeJob, failJob, requeueStale } from "./queue";

export type RunStats = { ran: number; failed: number; dead: number };

export async function runDueJobs(
  opts: { orderId?: string; budgetMs?: number; max?: number; db?: Db } = {},
): Promise<RunStats> {
  const db = opts.db ?? getDb();
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  const max = opts.max ?? 50;
  const stats: RunStats = { ran: 0, failed: 0, dead: 0 };

  await requeueStale(db);

  while (stats.ran + stats.failed < max && Date.now() < deadline) {
    const job = await claimNext({ orderId: opts.orderId }, db);
    if (!job) break;
    try {
      await runHandler(job, db);
      await completeJob(job.id, db);
      stats.ran += 1;
    } catch (err) {
      stats.failed += 1;
      console.error(`[jobs] ${job.type} (${job.id}) försök ${job.attempts} misslyckades`, err);
      const dead = await failJob(job, err, db);
      if (dead) {
        stats.dead += 1;
        // A job that gave up is exactly the thing that must not go unnoticed.
        // (An alert mail that itself died is only logged — no alert loops.)
        if (job.type !== "email.admin_alert") {
          const reason = err instanceof Error ? err.message : String(err);
          await queueAdminAlert(db, {
            title: "Ett automatiskt steg gav upp",
            message: `Steget "${job.type}" misslyckades efter ${job.attempts} försök och körs inte igen av sig självt.\n\nFel: ${reason}\n\nÖppna Händelser i admin för att försöka igen.`,
            orderId: job.orderId ?? undefined,
            dedupeKey: `alert:dead:${job.id}`,
          }).catch((e) => console.error("[jobs] kunde inte köa larm", e));
        }
      }
    }
  }
  return stats;
}
