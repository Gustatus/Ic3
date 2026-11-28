import { NextResponse } from "next/server";

import { unsubscribe } from "@/server/customers";
import { isDbConfigured } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One-click unsubscribe (RFC 8058). Mail clients such as Gmail POST here when
 * the reader presses the client's own "Unsubscribe" button — no page, no
 * confirmation step. Only POST changes anything, so a link scanner following
 * the URL with GET cannot unsubscribe someone by accident.
 */
export async function POST(
  _req: Request,
  { params }: { params: { token: string } },
) {
  if (!isDbConfigured) return NextResponse.json({ ok: false }, { status: 503 });
  await unsubscribe(params.token);
  // Same answer whether or not the token existed — nothing to probe.
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request, { params }: { params: { token: string } }) {
  return NextResponse.redirect(new URL(`/avregistrera/${params.token}`, req.url), 303);
}
