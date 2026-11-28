/**
 * Sending e-mail, with a record of every mail in the `emails` table.
 *
 * - `dedupeKey` makes a mail once-only: an order confirmation is keyed on the
 *   order id, so a retried job can never send it twice.
 * - Without RESEND_API_KEY + EMAIL_FROM nothing leaves the building. The mail
 *   is stored with status "logged" and can be read in admin — that is how the
 *   flow is tested locally, and it means a missing key never loses a mail
 *   silently: the row is there and says why.
 *
 * Provider: Resend's REST API, called directly (no SDK needed).
 */
import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type Db } from "../db/client";
import { emails } from "../db/schema";

export type Attachment = { filename: string; content: Buffer };

export type SendInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
  template: string;
  orderId?: string;
  customerId?: string;
  campaignId?: string;
  dedupeKey?: string;
  replyTo?: string;
  attachments?: Attachment[];
  /**
   * Marketing mail: the one-click unsubscribe endpoint (accepts POST). Adds
   * the List-Unsubscribe headers mail clients use for their own button.
   */
  unsubscribeUrl?: string;
};

export type SendResult = "sent" | "logged" | "duplicate";

export function emailConfig(): { apiKey: string; from: string; replyTo: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return null;
  return {
    apiKey,
    from,
    replyTo: process.env.EMAIL_REPLY_TO?.trim() || "ic3.kontakt@outlook.com",
  };
}

export function isEmailConfigured(): boolean {
  return emailConfig() !== null;
}

export async function sendEmail(input: SendInput, db: Db = getDb()): Promise<SendResult> {
  const cfg = emailConfig();

  // Claim the dedupe key first. If the row already exists and went out, stop.
  let rowId: string;
  const [inserted] = await db
    .insert(emails)
    .values({
      toAddress: input.to,
      template: input.template,
      subject: input.subject,
      orderId: input.orderId,
      customerId: input.customerId,
      campaignId: input.campaignId,
      dedupeKey: input.dedupeKey,
      status: "sending",
      // Stored only when nothing is actually sent, so it can be inspected.
      html: cfg ? null : input.html,
    })
    .onConflictDoNothing({ target: emails.dedupeKey })
    .returning({ id: emails.id });

  if (inserted) {
    rowId = inserted.id;
  } else {
    const existing = await db.query.emails.findFirst({
      where: eq(emails.dedupeKey, input.dedupeKey!),
    });
    if (!existing) throw new Error("E-postloggen kunde inte läsas.");
    if (existing.status === "sent" || existing.status === "logged") return "duplicate";
    // "failed" or a stale "sending": try again on the same row.
    rowId = existing.id;
    await db
      .update(emails)
      .set({ status: "sending", error: null, html: cfg ? null : input.html })
      .where(eq(emails.id, rowId));
  }

  if (!cfg) {
    await db.update(emails).set({ status: "logged" }).where(eq(emails.id, rowId));
    console.info(`[email] (ej skickat — ingen leverantör) ${input.template} → ${input.to}: ${input.subject}`);
    return "logged";
  }

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    };
    // Resend drops a second request with the same key within 24 h — a second
    // safety net behind our own dedupe row.
    if (input.dedupeKey) headers["Idempotency-Key"] = input.dedupeKey.slice(0, 256);

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
      body: JSON.stringify({
        from: cfg.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
        reply_to: input.replyTo ?? cfg.replyTo,
        ...(input.unsubscribeUrl
          ? {
              headers: {
                "List-Unsubscribe": `<${input.unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }
          : {}),
        ...(input.attachments?.length
          ? {
              attachments: input.attachments.map((a) => ({
                filename: a.filename,
                content: a.content.toString("base64"),
              })),
            }
          : {}),
      }),
    });
    const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!res.ok) {
      throw new Error(`Resend ${res.status}: ${body?.message ?? "okänt fel"}`);
    }
    await db
      .update(emails)
      .set({ status: "sent", providerId: body?.id ?? null })
      .where(eq(emails.id, rowId));
    return "sent";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(emails)
      .set({ status: "failed", error: message.slice(0, 1000) })
      .where(eq(emails.id, rowId));
    throw err;
  }
}
