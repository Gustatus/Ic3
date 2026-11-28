import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";

import { isOwnBackend } from "@/lib/backend";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { isAdminConfigured, recordContactMessage } from "@/lib/shopify-admin";
import { isDbConfigured } from "@/server/db/client";
import { runDueJobs } from "@/server/jobs/runner";
import { createMessage } from "@/server/messages";

export const runtime = "nodejs";

type Body = {
  name?: unknown;
  email?: unknown;
  message?: unknown;
  topic?: unknown;
  /** Dolt fält som bara ifylls av bottar. */
  company?: unknown;
};

export async function POST(req: Request) {
  const limit = rateLimit(clientKey(req, "contact"), 5, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "För många försök. Vänta en stund och försök igen." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }
  const own = isOwnBackend && isDbConfigured;
  if (!own && !isAdminConfigured) {
    return NextResponse.json(
      { error: "Kontaktformuläret är inte konfigurerat ännu. Mejla oss direkt på ic3.kontakt@outlook.com." },
      { status: 503 },
    );
  }
  try {
    const body = (await req.json()) as Body;
    // Honeypot: osynligt för besökare, så ifyllt = bot. Svara ok så att boten
    // inte lär sig vilket fält som avslöjade den.
    if (typeof body.company === "string" && body.company.trim()) {
      return NextResponse.json({ ok: true });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const message =
      typeof body.message === "string" ? body.message.trim() : "";
    const topic =
      typeof body.topic === "string" && body.topic.trim()
        ? body.topic.trim()
        : "Allmän fråga";

    if (!name || !email || !message) {
      return NextResponse.json(
        { error: "Namn, e-post och meddelande krävs." },
        { status: 400 },
      );
    }
    if (name.length > 120) {
      return NextResponse.json(
        { error: "Namnet är för långt." },
        { status: 400 },
      );
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Ogiltig e-postadress." },
        { status: 400 },
      );
    }
    if (message.length > 4000) {
      return NextResponse.json(
        { error: "Meddelandet är för långt (max 4000 tecken)." },
        { status: 400 },
      );
    }

    if (own) {
      const result = await createMessage({ name, email, topic, body: message });
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      // Notify the shop right away.
      waitUntil(runDueJobs({ budgetMs: 10_000 }).catch(() => undefined));
      return NextResponse.json({ ok: true });
    }
    await recordContactMessage({ name, email, topic, message });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[contact] error", err);
    return NextResponse.json(
      { error: "Kunde inte skicka meddelandet just nu. Mejla oss gärna direkt på ic3.kontakt@outlook.com." },
      { status: 502 },
    );
  }
}
