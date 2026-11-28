import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type Db } from "./db/client";
import { customers, messages } from "./db/schema";
import { enqueue } from "./jobs/queue";
import { normalizeEmail } from "./shipping/address";

/** Stores a contact-form message and queues the notification to the shop. */
export async function createMessage(
  input: { name: string; email: string; topic: string; body: string },
  db: Db = getDb(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, error: "Ogiltig e-postadress." };
  await db.transaction(async (tx) => {
    const customer = await tx.query.customers.findFirst({
      where: eq(customers.email, email),
    });
    const [msg] = await tx
      .insert(messages)
      .values({
        name: input.name.trim().slice(0, 120),
        email,
        topic: input.topic.trim().slice(0, 120) || "Allmän fråga",
        body: input.body.trim().slice(0, 4000),
        customerId: customer?.id ?? null,
      })
      .returning({ id: messages.id });
    await enqueue(tx, {
      type: "email.contact_notification",
      payload: { messageId: msg.id },
      dedupeKey: `email:contact:${msg.id}`,
    });
  });
  return { ok: true };
}

export async function setMessageHandled(
  id: string,
  handled: boolean,
  db: Db = getDb(),
): Promise<void> {
  await db
    .update(messages)
    .set({ status: handled ? "handled" : "new", handledAt: handled ? new Date() : null })
    .where(eq(messages.id, id));
}
