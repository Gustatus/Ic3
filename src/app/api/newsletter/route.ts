import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";

import { isOwnBackend } from "@/lib/backend";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { isAdminConfigured, upsertNewsletterSubscriber } from "@/lib/shopify-admin";
import { subscribe } from "@/server/customers";
import { isDbConfigured } from "@/server/db/client";
import { runDueJobs } from "@/server/jobs/runner";

export const runtime = "nodejs";

/** company = dolt fält som bara ifylls av bottar. source = var anmälan gjordes. */
type Body = { email?: unknown; company?: unknown; source?: unknown };

export async function POST(req: Request) {
  const limit = rateLimit(clientKey(req, "newsletter"), 5, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "För många försök. Vänta en stund och försök igen." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }
  // Own backend: the sign-up is stored in the shop's own database.
  // Otherwise: in Shopify, as before.
  const own = isOwnBackend && isDbConfigured;
  if (!own && !isAdminConfigured) {
    return NextResponse.json(
      { error: "Nyhetsbrevet är inte konfigurerat ännu. Försök igen senare." },
      { status: 503 },
    );
  }
  try {
    const body = (await req.json()) as Body;
    // Honeypot: fältet är osynligt för besökare, så ifyllt = bot. Svara ok så
    // att boten inte lär sig att fältet avslöjade den.
    if (typeof body.company === "string" && body.company.trim()) {
      return NextResponse.json({ ok: true });
    }
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Ogiltig e-postadress." },
        { status: 400 },
      );
    }
    const source = body.source === "klubb" ? "klubb" : "nyhetsbrev";
    if (own) {
      const result = await subscribe(email, source);
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      // Send the welcome mail now rather than at the next scheduled run.
      waitUntil(runDueJobs({ budgetMs: 10_000 }).catch(() => undefined));
      return NextResponse.json({ ok: true });
    }
    await upsertNewsletterSubscriber(email, source);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[newsletter] error", err);
    return NextResponse.json(
      { error: "Kunde inte registrera dig just nu, försök igen om en stund." },
      { status: 502 },
    );
  }
}
