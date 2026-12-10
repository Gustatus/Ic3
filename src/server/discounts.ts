/**
 * Discount codes: looking one up and deciding whether it applies.
 *
 * The checkout page asks without a lock (a preview). Order creation asks
 * again inside its transaction WITH a row lock on the code, so two customers
 * cannot both take the last use — the second one waits, then sees it is gone.
 */
import "server-only";

import { and, eq, ne, not, sql } from "drizzle-orm";

import type { DbOrTx } from "./db/client";
import { discountCodes, orders } from "./db/schema";
import { formatOre } from "./money";
import type { DiscountRule } from "./orders/discount-math";

export type DiscountCodeRow = typeof discountCodes.$inferSelect;

export type DiscountCheck =
  | { ok: true; code: string; rule: DiscountRule }
  | { ok: false; message: string };

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

/** Customers type codes in any case and often with spaces around them. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
}

export function ruleOf(row: Pick<DiscountCodeRow, "kind" | "value">): DiscountRule {
  if (row.kind === "percent") return { kind: "percent", percent: row.value };
  if (row.kind === "fixed") return { kind: "fixed", amountOre: row.value };
  return { kind: "free_shipping" };
}

const UNKNOWN = "Koden finns inte eller gäller inte längre.";

/**
 * Orders that hold a use of the code: everything that was not cancelled.
 *
 * `replacing` is the customer's own earlier unpaid attempt that the order
 * being created takes the place of. It is about to be cancelled, so it must
 * not count — otherwise a customer who goes back to fix their address would
 * be told they had already used their own code.
 */
export async function countUses(
  db: DbOrTx,
  code: string,
  opts: { email?: string | null; replacing?: { publicToken: string; email: string } | null } = {},
): Promise<number> {
  const r = opts.replacing;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.discountCode, code),
        ne(orders.status, "cancelled"),
        opts.email ? eq(orders.email, opts.email) : undefined,
        r
          ? not(
              and(
                eq(orders.publicToken, r.publicToken),
                eq(orders.email, r.email),
                eq(orders.status, "pending"),
              )!,
            )
          : undefined,
      ),
    );
  return row?.n ?? 0;
}

export async function checkDiscount(
  db: DbOrTx,
  rawCode: unknown,
  ctx: {
    subtotalOre: number;
    /** Normalised e-mail, when known — needed for "once per customer". */
    email?: string | null;
    /** True inside order creation: lock the code row until the order exists. */
    lock?: boolean;
    /** Public token of the customer's earlier unpaid attempt this order replaces. */
    supersedes?: string | null;
    now?: Date;
  },
): Promise<DiscountCheck> {
  const code = normalizeCode(rawCode);
  if (!code) return { ok: false, message: UNKNOWN };

  const query = db.select().from(discountCodes).where(eq(discountCodes.code, code)).limit(1);
  const [row] = ctx.lock ? await query.for("update") : await query;
  if (!row || !row.active) return { ok: false, message: UNKNOWN };

  const now = ctx.now ?? new Date();
  if (row.startsAt && row.startsAt > now) return { ok: false, message: UNKNOWN };
  if (row.endsAt && row.endsAt <= now) {
    return { ok: false, message: "Koden har gått ut." };
  }
  if (ctx.subtotalOre < row.minSubtotalOre) {
    return {
      ok: false,
      message: `Koden gäller vid köp för minst ${formatOre(row.minSubtotalOre)}.`,
    };
  }
  const replacing =
    ctx.supersedes && ctx.email ? { publicToken: ctx.supersedes, email: ctx.email } : null;
  if (row.maxUses !== null && (await countUses(db, code, { replacing })) >= row.maxUses) {
    return { ok: false, message: "Koden är slut — alla har redan använts." };
  }
  if (
    row.oncePerCustomer &&
    ctx.email &&
    (await countUses(db, code, { email: ctx.email, replacing })) > 0
  ) {
    return { ok: false, message: "Du har redan använt den här koden." };
  }
  return { ok: true, code, rule: ruleOf(row) };
}
