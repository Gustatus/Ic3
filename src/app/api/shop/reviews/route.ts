import { submitReview } from "@/server/reviews";

import { TOKEN_RE, json, readJson, shopClosed, tooMany } from "../_lib/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A customer's review, written through the link in the review-request mail. */
export async function POST(req: Request) {
  const limited = tooMany(req, "shop-review", 5);
  if (limited) return limited;
  const closed = shopClosed({ needsPayment: false });
  if (closed) return closed;

  const body = await readJson(req);
  const token = typeof body?.token === "string" ? body.token : "";
  if (!TOKEN_RE.test(token)) {
    return json({ error: "Länken är redan använd eller ogiltig.", code: "invalid" }, 400);
  }
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

  try {
    const result = await submitReview({
      token,
      rating: Number(body?.rating),
      title: text(body?.title, 120),
      body: text(body?.body, 2000),
      displayName: text(body?.displayName, 40),
    });
    if (!result.ok) return json({ error: result.error, code: "invalid" }, 400);
    return json({ ok: true });
  } catch (err) {
    console.error("[shop] omdöme kunde inte sparas", err);
    return json(
      { error: "Kunde inte spara omdömet just nu. Försök igen om en stund.", code: "error" },
      502,
    );
  }
}
