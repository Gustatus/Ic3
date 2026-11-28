import "server-only";

import type { DbOrTx } from "../db/client";
import { orderEvents } from "../db/schema";

/** Adds a line to the order's timeline. Shown in admin, never to customers. */
export async function addOrderEvent(
  db: DbOrTx,
  orderId: string,
  type: string,
  message: string,
  opts: { actor?: string; data?: unknown } = {},
): Promise<void> {
  await db.insert(orderEvents).values({
    orderId,
    type,
    message,
    actor: opts.actor ?? "system",
    data: opts.data ?? null,
  });
}
