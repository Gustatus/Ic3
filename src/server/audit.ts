import "server-only";

import { getDb, type DbOrTx } from "./db/client";
import { auditLog } from "./db/schema";

/**
 * Records who did what in admin. Never throws — a failed log line must not
 * stop the action it describes.
 */
export async function audit(
  entry: {
    actor: string;
    action: string;
    entity?: string;
    entityId?: string;
    data?: unknown;
    ip?: string | null;
  },
  db: DbOrTx = getDb(),
): Promise<void> {
  try {
    await db.insert(auditLog).values({
      actor: entry.actor,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      data: entry.data ?? null,
      ip: entry.ip ?? null,
    });
  } catch (err) {
    console.error("[audit] kunde inte logga", entry.action, err);
  }
}
