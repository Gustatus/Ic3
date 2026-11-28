import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";

import { isDbConfigured } from "@/server/db/client";
import { runDueJobs } from "@/server/jobs/runner";
import { paymentProviderId, providerById } from "@/server/payments";
import { syncPayment } from "@/server/payments/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Payment provider → us: "something changed on payment X".
 *
 * Mollie posts a form body with only the payment id, unsigned. Nothing in the
 * request is trusted: the id is used to fetch the payment from Mollie with
 * our own API key, and the order follows what Mollie says there. Someone
 * posting a made-up id achieves nothing — an unknown or unpaid payment
 * changes no order.
 *
 * Response codes matter: 200 means "received, stop retrying". A 5xx makes
 * Mollie try again (10 attempts over ~26 hours), which is what we want when
 * our database or their API is briefly down.
 */
export async function POST(
  req: Request,
  { params }: { params: { provider: string } },
) {
  const provider = providerById(params.provider);
  if (!provider || paymentProviderId() !== params.provider || !isDbConfigured) {
    // Not active (yet). 503 so the provider retries rather than drops it.
    return NextResponse.json({ error: "Inte aktiv." }, { status: 503 });
  }

  let ref = "";
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const body = (await req.json()) as { id?: unknown };
      ref = typeof body.id === "string" ? body.id : "";
    } else {
      ref = String((await req.formData()).get("id") ?? "");
    }
  } catch {
    ref = "";
  }
  // Mollie asks for 200 on ids we do not recognise — it will not change on retry.
  if (!/^[A-Za-z0-9_]{4,64}$/.test(ref)) {
    return NextResponse.json({ ok: true, ignored: "no-id" });
  }

  try {
    const { outcome, orderId } = await syncPayment(ref, { provider });
    if (outcome === "paid" && orderId) {
      // Label + mails right away, without making the provider wait for them.
      waitUntil(
        runDueJobs({ orderId, budgetMs: 40_000 }).catch((err) =>
          console.error("[webhook] jobb efter betalning misslyckades", err),
        ),
      );
    }
    return NextResponse.json({ ok: true, outcome });
  } catch (err) {
    console.error(`[webhook] ${params.provider} ${ref}`, err);
    return NextResponse.json({ error: "Tillfälligt fel." }, { status: 500 });
  }
}
