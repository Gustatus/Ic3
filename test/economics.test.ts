/** Ekonomi: TB och EBITDA per månad — ren räkning, ingen databas. */
import { describe, expect, it } from "vitest";

import { computeEconomics, monthKey, monthsOfYear, type EconomicsOrder } from "@/server/economics";
import { DEFAULT_SETTINGS, type EconomicsSettings } from "@/server/settings";

const econ: EconomicsSettings = {
  ...DEFAULT_SETTINGS.economics,
  unitCostOre: { CAP: 8500 },
  shippingCostOre: 3600,
  packagingCostOre: 400,
  fees: { web: { percentBp: 180, fixedOre: 290 }, import: { percentBp: 160, fixedOre: 185 } },
  fixedCostOrePerMonth: 50_000,
  fixedCostOreByMonth: { "2026-11": 0 },
  excludedOrderNumbers: [1100],
};

const order = (o: Partial<EconomicsOrder>): EconomicsOrder => ({
  number: 1,
  paidAt: new Date("2026-12-09T12:00:00Z"),
  source: "web",
  totalOre: 34_800,
  vatOre: 6_960,
  refundedOre: 0,
  items: [{ sku: "CAP", quantity: 1 }],
  ...o,
});

describe("economics", () => {
  it("keys months in Swedish time", () => {
    // 23:30 UTC on 30 Nov is already 1 Dec in Stockholm.
    expect(monthKey(new Date("2026-11-30T23:30:00Z"))).toBe("2026-12");
    expect(monthsOfYear(2026, "2026-03")).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  it("computes TB and EBITDA for one web order", () => {
    const r = computeEconomics([order({})], econ, { vatRegistered: true, months: ["2026-12"] });
    const m = r.rows[0];
    expect(m.grossOre).toBe(34_800);
    expect(m.vatOre).toBe(6_960);
    expect(m.netOre).toBe(27_840);
    expect(m.cogsOre).toBe(8_500);
    expect(m.shippingCostOre).toBe(4_000);
    expect(m.feesOre).toBe(Math.round(34_800 * 0.018) + 290);
    expect(m.contributionOre).toBe(27_840 - 8_500 - 4_000 - m.feesOre);
    expect(m.ebitdaOre).toBe(m.contributionOre - 50_000);
    expect(r.missingCostSkus).toEqual([]);
  });

  it("derives VAT for imported history and uses Shopify fees", () => {
    const r = computeEconomics([order({ source: "import", vatOre: 0 })], econ, {
      vatRegistered: true,
      months: ["2026-12"],
    });
    expect(r.rows[0].vatOre).toBe(6_960);
    expect(r.rows[0].feesOre).toBe(Math.round(34_800 * 0.016) + 185);
  });

  it("leaves out excluded orders, counts refunds and flags missing costs", () => {
    const r = computeEconomics(
      [
        order({ number: 1100 }),
        order({ number: 2, refundedOre: 34_800 }),
        order({ number: 3, items: [{ sku: "HOODIE", quantity: 2 }] }),
      ],
      econ,
      { vatRegistered: true, months: ["2026-12"] },
    );
    const m = r.rows[0];
    expect(m.orders).toBe(2);
    expect(m.grossOre).toBe(34_800);
    expect(m.units).toBe(2);
    expect(m.cogsOre).toBe(0);
    expect(r.missingCostSkus).toEqual(["HOODIE"]);
  });

  it("applies per-month fixed costs and sums the year", () => {
    const r = computeEconomics([], econ, { vatRegistered: true, months: ["2026-11", "2026-12"] });
    expect(r.rows.map((x) => x.fixedOre)).toEqual([0, 50_000]);
    expect(r.total.ebitdaOre).toBe(-50_000);
  });
});

describe("imported VAT", () => {
  it("books 25 % of what was paid when Shopify recorded none", async () => {
    const { importedVat } = await import("@/server/import/shopify");
    expect(importedVat(0, 34_800, true)).toBe(6_960);
    expect(importedVat(0, 44_800, true)).toBe(8_960);
    expect(importedVat(5_000, 34_800, true)).toBe(5_000);
    expect(importedVat(0, 34_800, false)).toBe(0);
  });
});
