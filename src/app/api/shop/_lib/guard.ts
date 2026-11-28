/**
 * Shared checks for the storefront's own-shop API routes.
 * (Folders starting with "_" are private in the App Router — never a route.)
 */
import "server-only";

import { NextResponse } from "next/server";

import { isOwnBackend } from "@/lib/backend";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { siteConfig } from "@/lib/site";
import { isDbConfigured } from "@/server/db/client";
import { isPaymentConfigured } from "@/server/payments";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/**
 * 503 when the own shop is not switched on or not fully set up. The message
 * is written for a customer — the reason goes to the server log only.
 */
export function shopClosed(opts: { needsPayment?: boolean } = {}): NextResponse | null {
  const needsPayment = opts.needsPayment ?? true;
  const reason = !isOwnBackend
    ? "NEXT_PUBLIC_SHOP_BACKEND är inte \"own\""
    : !isDbConfigured
      ? "DATABASE_URL saknas"
      : needsPayment && !isPaymentConfigured()
        ? "ingen betalleverantör är konfigurerad"
        : null;
  if (!reason) return null;
  console.warn(`[shop] kassan är stängd: ${reason}`);
  return json(
    {
      error: `Kassan är tillfälligt stängd. Hör av dig till ${siteConfig.email} så hjälper vi dig.`,
      code: "closed",
    },
    503,
  );
}

/** 429 when the caller is over the limit for this route. */
export function tooMany(
  req: Request,
  scope: string,
  limit: number,
  windowMs = 60_000,
): NextResponse | null {
  const result = rateLimit(clientKey(req, scope), limit, windowMs);
  if (result.allowed) return null;
  return json(
    { error: "För många försök. Vänta en stund och försök igen.", code: "rate_limited" },
    429,
    { "Retry-After": String(result.retryAfter) },
  );
}

/**
 * Where the customer comes back to after paying. The configured site URL
 * wins; without it we use the address the request actually arrived on.
 */
export function siteOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{16,80}$/;
