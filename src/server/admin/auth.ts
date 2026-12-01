/**
 * Åtkomstkontroll för admin.
 *
 * `requireAdmin()` ska stå överst i VARJE adminsida, VARJE server action och
 * VARJE route under /api/admin. Layouten räcker inte som spärr — den körs
 * inte om vid navigering mellan sidor, och server actions och routes kan
 * anropas direkt utan att någon sida renderas alls.
 */
import "server-only";

import { sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { ADMIN_COOKIE, isValidSession } from "@/lib/admin-session";
import { rateLimit } from "@/lib/rate-limit";
import { getDb, isDbConfigured } from "@/server/db/client";
import { rateLimits } from "@/server/db/schema";

export class AdminAuthError extends Error {
  constructor() {
    super("Inte inloggad.");
    this.name = "AdminAuthError";
  }
}

export function isAdmin(): boolean {
  return isValidSession(cookies().get(ADMIN_COOKIE)?.value);
}

/** Besökarens IP enligt Vercels proxy — för loggning och spärrar. */
export function requestIp(): string {
  const h = headers();
  return (
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

/**
 * - sida (standard): ej inloggad → /admin/login. Saknas databasen →
 *   /admin/setup, så att ingen sida kraschar på en databas som inte finns.
 * - "action": ej inloggad → kastar AdminAuthError.
 * - "route": ej inloggad → returnerar ett 401-svar som routen skickar vidare.
 */
export async function requireAdmin(kind: "route"): Promise<Response | null>;
export async function requireAdmin(
  kind?: "page" | "action",
  opts?: { allowNoDb?: boolean },
): Promise<void>;
export async function requireAdmin(
  kind: "page" | "action" | "route" = "page",
  opts: { allowNoDb?: boolean } = {},
): Promise<Response | null | void> {
  const ok = isAdmin();
  if (kind === "route") {
    if (ok) return null;
    return new Response(JSON.stringify({ error: "Inte inloggad." }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
  if (kind === "action") {
    if (!ok) throw new AdminAuthError();
    return;
  }
  if (!ok) redirect("/admin/login");
  if (!isDbConfigured && !opts.allowNoDb) redirect("/admin/setup");
}

export type ThrottleResult = { allowed: boolean; retryAfter: number };

/**
 * Räknare som överlever serverless: en rad per nyckel i `rate_limits`.
 * Utan databas faller den tillbaka på minnesräknaren — sämre, men aldrig
 * obegränsat.
 */
export async function throttle(
  key: string,
  limit: number,
  windowMs: number,
): Promise<ThrottleResult> {
  if (!isDbConfigured) return rateLimit(key, limit, windowMs);
  try {
    const resetAt = new Date(Date.now() + windowMs);
    const [row] = await getDb()
      .insert(rateLimits)
      .values({ key, count: 1, resetAt })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${rateLimits.resetAt} <= now() THEN 1 ELSE ${rateLimits.count} + 1 END`,
          resetAt: sql`CASE WHEN ${rateLimits.resetAt} <= now() THEN ${resetAt.toISOString()}::timestamptz ELSE ${rateLimits.resetAt} END`,
        },
      })
      .returning();
    if (row.count > limit) {
      return {
        allowed: false,
        retryAfter: Math.max(
          1,
          Math.ceil((row.resetAt.getTime() - Date.now()) / 1000),
        ),
      };
    }
    return { allowed: true, retryAfter: 0 };
  } catch (err) {
    // Databasen nere får inte låsa ute ägarna — men spärren ska finnas kvar.
    console.error("[admin] spärräknaren kunde inte nå databasen", err);
    return rateLimit(key, limit, windowMs);
  }
}

/**
 * Läser spärren utan att räkna upp den: är nyckeln redan över gränsen?
 * Används där bara MISSLYCKADE försök ska räknas (gissade rabattkoder).
 */
export async function isThrottled(key: string, limit: number): Promise<boolean> {
  if (!isDbConfigured) return false;
  try {
    const [row] = await getDb()
      .select()
      .from(rateLimits)
      .where(sql`${rateLimits.key} = ${key} AND ${rateLimits.resetAt} > now()`)
      .limit(1);
    return !!row && row.count >= limit;
  } catch {
    return false;
  }
}

/** Nollställ räknaren efter en lyckad inloggning. */
export async function clearThrottle(key: string): Promise<void> {
  if (!isDbConfigured) return;
  try {
    await getDb().delete(rateLimits).where(sql`${rateLimits.key} = ${key}`);
  } catch {
    // Räknaren löper ut av sig själv.
  }
}
