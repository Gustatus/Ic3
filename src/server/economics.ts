/**
 * Ekonomi: försäljning, täckningsbidrag (TB) och EBITDA per månad.
 *
 * Bygger på betalda ordrar i butikens egen databas — både de som lagts här och
 * historiken som importerats från Shopify — och på kostnaderna som ägaren
 * skriver in under Ekonomi (inköpspris, frakt, avgifter, fasta kostnader).
 *
 * Räkningen är ren (inga anrop) så att den går att testa; laddningen ligger
 * längst ned.
 */
import "server-only";

import { and, asc, inArray, sql } from "drizzle-orm";

import { getDb } from "./db/client";
import { orderItems, orders } from "./db/schema";
import { vatFromGross } from "./money";
import type { EconomicsSettings } from "./settings";

export type EconomicsOrder = {
  number: number;
  paidAt: Date;
  source: "web" | "import" | "manual";
  totalOre: number;
  vatOre: number;
  refundedOre: number;
  items: { sku: string | null; quantity: number }[];
};

export type EconomicsRow = {
  month: string;
  orders: number;
  units: number;
  /** Betalt inkl. moms och frakt, minus återbetalningar. */
  grossOre: number;
  vatOre: number;
  netOre: number;
  cogsOre: number;
  shippingCostOre: number;
  feesOre: number;
  /** TB = netto − varukostnad − frakt och emballage − betalavgifter. */
  contributionOre: number;
  fixedOre: number;
  /** EBITDA = TB − fasta kostnader. */
  ebitdaOre: number;
};

export type EconomicsReport = {
  rows: EconomicsRow[];
  total: EconomicsRow;
  /** Artiklar som sålts men saknar inköpspris — då blir TB för högt. */
  missingCostSkus: string[];
};

const VAT_BP = 2500;

const monthFmt = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
});

/** "2026-12" för ett ögonblick, i svensk tid. */
export function monthKey(d: Date): string {
  const parts = monthFmt.formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

/** Årets månader, fram till och med `untilMonth` om den ligger i samma år. */
export function monthsOfYear(year: number, untilMonth?: string): string[] {
  const out: string[] = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    if (untilMonth && key > untilMonth) break;
    out.push(key);
  }
  return out;
}

function emptyRow(month: string): EconomicsRow {
  return {
    month,
    orders: 0,
    units: 0,
    grossOre: 0,
    vatOre: 0,
    netOre: 0,
    cogsOre: 0,
    shippingCostOre: 0,
    feesOre: 0,
    contributionOre: 0,
    fixedOre: 0,
    ebitdaOre: 0,
  };
}

export function computeEconomics(
  list: EconomicsOrder[],
  econ: EconomicsSettings,
  opts: { vatRegistered: boolean; months: string[] },
): EconomicsReport {
  const byMonth = new Map(opts.months.map((m) => [m, emptyRow(m)]));
  const excluded = new Set(econ.excludedOrderNumbers);
  const missing = new Set<string>();

  for (const o of list) {
    if (excluded.has(o.number)) continue;
    const row = byMonth.get(monthKey(o.paidAt));
    if (!row) continue;

    const gross = Math.max(0, o.totalOre - o.refundedOre);
    const fullyRefunded = gross === 0;
    let vat = 0;
    if (opts.vatRegistered) {
      // Momsen som sparades på ordern gäller bara utan återbetalning; importerad
      // historik saknar den. Annars räknas den fram ur bruttobeloppet.
      vat = o.refundedOre === 0 && o.vatOre > 0 ? o.vatOre : vatFromGross(gross, VAT_BP);
    }

    let units = 0;
    let cogs = 0;
    if (!fullyRefunded) {
      for (const it of o.items) {
        units += it.quantity;
        const cost = it.sku ? econ.unitCostOre[it.sku] : undefined;
        if (cost === undefined) {
          missing.add(it.sku ?? "(utan artikelnummer)");
          continue;
        }
        cogs += cost * it.quantity;
      }
    }

    const fee = o.source === "import" ? econ.fees.import : econ.fees.web;
    const fees = Math.round((o.totalOre * fee.percentBp) / 10_000) + fee.fixedOre;

    row.orders += 1;
    row.units += units;
    row.grossOre += gross;
    row.vatOre += vat;
    row.netOre += gross - vat;
    row.cogsOre += cogs;
    row.shippingCostOre += econ.shippingCostOre + econ.packagingCostOre;
    row.feesOre += fees;
  }

  const rows = [...byMonth.values()].map((r) => {
    const fixed = econ.fixedCostOreByMonth[r.month] ?? econ.fixedCostOrePerMonth;
    const contribution = r.netOre - r.cogsOre - r.shippingCostOre - r.feesOre;
    return { ...r, contributionOre: contribution, fixedOre: fixed, ebitdaOre: contribution - fixed };
  });

  const total = rows.reduce((t, r) => {
    for (const k of Object.keys(t) as (keyof EconomicsRow)[]) {
      if (k !== "month") (t[k] as number) += r[k] as number;
    }
    return t;
  }, emptyRow("Totalt"));

  return { rows, total, missingCostSkus: [...missing].sort() };
}

/** TB i procent av nettot, eller null utan försäljning. */
export function marginPct(r: EconomicsRow): number | null {
  return r.netOre > 0 ? (r.contributionOre / r.netOre) * 100 : null;
}

const PAID_EVER = ["paid", "partially_refunded", "refunded"] as const;

/** Betalda ordrar under ett år (svensk tid), med artiklar. */
export async function loadEconomicsOrders(year: number): Promise<EconomicsOrder[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: orders.id,
      number: orders.number,
      paidAt: orders.paidAt,
      source: orders.source,
      totalOre: orders.totalOre,
      vatOre: orders.vatOre,
      refundedOre: orders.refundedOre,
    })
    .from(orders)
    .where(
      and(
        inArray(orders.status, [...PAID_EVER]),
        sql`extract(year from (${orders.paidAt} AT TIME ZONE 'Europe/Stockholm')) = ${year}`,
      ),
    )
    .orderBy(asc(orders.paidAt))
    .limit(50_000);
  if (!rows.length) return [];

  const items = await db
    .select({ orderId: orderItems.orderId, sku: orderItems.sku, quantity: orderItems.quantity })
    .from(orderItems)
    .where(inArray(orderItems.orderId, rows.map((r) => r.id)));
  const byOrder = new Map<string, { sku: string | null; quantity: number }[]>();
  for (const it of items) {
    const list = byOrder.get(it.orderId) ?? [];
    list.push({ sku: it.sku, quantity: it.quantity });
    byOrder.set(it.orderId, list);
  }

  return rows
    .filter((r) => r.paidAt)
    .map((r) => ({
      number: r.number,
      paidAt: r.paidAt as Date,
      source: r.source,
      totalOre: r.totalOre,
      vatOre: r.vatOre,
      refundedOre: r.refundedOre,
      items: byOrder.get(r.id) ?? [],
    }));
}

/** Åren som har betalda ordrar, nyast först. */
export async function economicsYears(): Promise<number[]> {
  const rows = await getDb()
    .select({
      year: sql<number>`distinct extract(year from (${orders.paidAt} AT TIME ZONE 'Europe/Stockholm'))::int`,
    })
    .from(orders)
    .where(inArray(orders.status, [...PAID_EVER]));
  return rows
    .map((r) => Number(r.year))
    .filter((y) => Number.isFinite(y))
    .sort((a, b) => b - a);
}
