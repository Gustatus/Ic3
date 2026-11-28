import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "@/server/db/client";
import { orders } from "@/server/db/schema";
import { runDueJobs } from "@/server/jobs/runner";
import { paymentProviderId } from "@/server/payments";
import { devProvider } from "@/server/payments/dev";
import { syncPayment } from "@/server/payments/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Finishes a SIMULATED payment — the local stand-in for what Mollie's webhook
 * does. Exists only while the dev provider is active, which is impossible in
 * production (see payments/index.ts); otherwise it answers 404.
 */
export async function POST(req: Request) {
  if (paymentProviderId() !== "dev") {
    return NextResponse.json({ error: "Finns inte." }, { status: 404 });
  }
  const body = (await req.json().catch(() => null)) as {
    ref?: unknown;
    outcome?: unknown;
    method?: unknown;
  } | null;
  const ref = typeof body?.ref === "string" ? body.ref : "";
  const outcome = body?.outcome;
  if (!ref.startsWith("dev_") || !["paid", "failed", "cancelled"].includes(String(outcome))) {
    return NextResponse.json({ error: "Ogiltig begäran." }, { status: 400 });
  }
  try {
    devProvider.settle(
      ref,
      outcome as "paid" | "failed" | "cancelled",
      typeof body?.method === "string" ? body.method : undefined,
    );
  } catch {
    return NextResponse.json(
      { error: "Testbetalningen finns inte längre — gå tillbaka till kassan." },
      { status: 404 },
    );
  }
  const { outcome: result, orderId } = await syncPayment(ref, { provider: devProvider });
  if (result === "paid" && orderId) await runDueJobs({ orderId, budgetMs: 15_000 });

  const order = orderId
    ? await getDb().query.orders.findFirst({ where: eq(orders.id, orderId) })
    : null;
  return NextResponse.json({
    ok: true,
    outcome: result,
    redirect: order ? `/order/${order.publicToken}` : "/kassa",
  });
}
