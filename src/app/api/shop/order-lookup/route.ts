import { waitUntil } from "@vercel/functions";
import { and, eq } from "drizzle-orm";

import { clientKey } from "@/lib/rate-limit";
import { siteConfig } from "@/lib/site";
import { getDb, isDbConfigured } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { enqueue } from "@/server/jobs/queue";
import { runDueJobs } from "@/server/jobs/runner";
import { normalizeEmail } from "@/server/shipping/address";
import { throttle } from "@/server/throttle";

import { json, readJson } from "../_lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Track my order": order number + e-mail → the order link is MAILED to that
 * address.
 *
 * It is deliberately not shown on screen. Order numbers run in sequence and a
 * person's e-mail address is rarely a secret, so "number + e-mail" is not
 * proof of who is asking — and the order page shows a name and a home
 * address. Sending the link to the inbox means only the person who owns the
 * address can open it.
 *
 * The answer is the same whether or not an order matched, so the form cannot
 * be used to find out which order numbers or e-mail addresses exist.
 */
const SENT =
  "Om uppgifterna stämmer har vi skickat en länk till e-postadressen. Den brukar komma inom någon minut — kolla skräpposten om den dröjer.";

export async function POST(req: Request) {
  if (!isDbConfigured) {
    return json(
      {
        error: `Orderspårningen är inte tillgänglig just nu. Använd länken i din orderbekräftelse, eller skriv till ${siteConfig.email}.`,
        code: "closed",
      },
      503,
    );
  }
  // Durable limits (shared by all server instances): per visitor …
  const perIp = await throttle(clientKey(req, "order-lookup"), 6, 15 * 60_000);
  if (!perIp.allowed) {
    return json(
      { error: "För många försök. Vänta en stund och försök igen.", code: "rate_limited" },
      429,
    );
  }

  const body = await readJson(req);
  const digits =
    typeof body?.orderNumber === "string" || typeof body?.orderNumber === "number"
      ? String(body.orderNumber).replace(/[^\d]/g, "")
      : "";
  const number = /^\d{1,9}$/.test(digits) ? Number(digits) : null;
  const email = typeof body?.email === "string" ? normalizeEmail(body.email) : null;
  if (!number || !email) {
    return json({ error: "Fyll i ordernummer och e-postadress.", code: "invalid" }, 400);
  }
  // … and per address, so nobody can make the shop mail a stranger repeatedly.
  const perEmail = await throttle(`order-lookup-mail:${email}`, 3, 60 * 60_000);
  if (!perEmail.allowed) return json({ ok: true, message: SENT });

  try {
    const db = getDb();
    const order = await db.query.orders.findFirst({
      where: and(eq(orders.number, number), eq(orders.email, email)),
      columns: { id: true },
    });
    if (order) {
      const hour = new Date().toISOString().slice(0, 13);
      await enqueue(db, {
        type: "email.order_link",
        orderId: order.id,
        dedupeKey: `order-link:${order.id}:${hour}`,
        maxAttempts: 4,
      });
      waitUntil(runDueJobs({ orderId: order.id, budgetMs: 10_000 }).catch(() => undefined));
    }
    return json({ ok: true, message: SENT });
  } catch (err) {
    console.error("[shop] orderspårning misslyckades", err);
    return json(
      {
        error: `Det gick inte att slå upp ordern just nu. Försök igen om en stund, eller skriv till ${siteConfig.email}.`,
        code: "error",
      },
      502,
    );
  }
}
