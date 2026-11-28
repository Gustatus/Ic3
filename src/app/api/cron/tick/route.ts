import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { isDbConfigured } from "@/server/db/client";
import { runTick } from "@/server/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduled safety net (see vercel.json and src/server/tick.ts): releases
 * abandoned checkouts — rescuing any that were actually paid — refreshes
 * parcel tracking and works off the job queue.
 *
 * Protected by CRON_SECRET, which Vercel sends as a Bearer token. Without
 * the variable set, the route refuses every call.
 */
function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(req.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Ej behörig." }, { status: 401 });
  }
  if (!isDbConfigured) {
    return NextResponse.json({ ok: true, skipped: "ingen databas" });
  }
  const record = await runTick("schema");
  return NextResponse.json({ ok: record.errors.length === 0, ...record });
}

export const GET = handle;
export const POST = handle;
