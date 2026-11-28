import { NextResponse } from "next/server";

import {
  ADMIN_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionValue,
  isAdminAuthEnabled,
  verifyPassword,
} from "@/lib/admin-session";
import { clientKey } from "@/lib/rate-limit";
import { clearThrottle, throttle } from "@/server/admin/auth";
import { audit } from "@/server/audit";
import { isDbConfigured } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

/**
 * Inloggning och utloggning. De här två är de enda /api/admin-anropen som
 * inte kräver en session — POST skapar den, DELETE tar bara bort den egna.
 */
export async function POST(req: Request) {
  // 8 försök per kvart och IP. Räknaren ligger i databasen, så den håller
  // över serverless-instanser och omstarter.
  const key = clientKey(req, "admin-login");
  const ip = key.split(":").slice(1).join(":");
  const limit = await throttle(key, 8, 15 * 60_000);
  if (!limit.allowed) {
    if (isDbConfigured) await audit({ actor: "anonymous", action: "admin.login_blocked", ip });
    return NextResponse.json(
      { error: "För många försök. Vänta en stund och försök igen." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }
  if (!isAdminAuthEnabled) {
    return NextResponse.json(
      {
        error:
          "ADMIN_PASSWORD är inte satt (minst 12 tecken). Lägg till den i Vercel → Settings → Environment Variables.",
      },
      { status: 503 },
    );
  }

  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password.slice(0, 500) : "";

  if (!verifyPassword(password)) {
    if (isDbConfigured) await audit({ actor: "anonymous", action: "admin.login_failed", ip });
    return NextResponse.json({ error: "Fel lösenord." }, { status: 401 });
  }

  await clearThrottle(key);
  if (isDbConfigured) await audit({ actor: "admin", action: "admin.login", ip });

  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, createSessionValue(), {
    ...cookieOptions,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return res;
}

/** Utloggning — nollställ cookien. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, "", { ...cookieOptions, maxAge: 0 });
  return res;
}
