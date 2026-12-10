/**
 * Discount arithmetic. Pure functions, integer öre only.
 *
 * One place decides how a discount is spread over VAT rates, and both the
 * order totals and the payment provider's order lines use it — so the VAT on
 * the order and the VAT sent to the provider can never drift apart.
 */
import { vatFromGross } from "../money";

export type DiscountRule =
  | { kind: "percent"; percent: number }
  | { kind: "fixed"; amountOre: number }
  | { kind: "free_shipping" };

/** Öre taken off the goods. Never more than the goods are worth. */
export function discountAmount(rule: DiscountRule | null | undefined, subtotalOre: number): number {
  if (!rule || subtotalOre <= 0) return 0;
  if (rule.kind === "percent") {
    const percent = Math.min(Math.max(rule.percent, 0), 100);
    return Math.min(Math.round((subtotalOre * percent) / 100), subtotalOre);
  }
  if (rule.kind === "fixed") return Math.min(Math.max(rule.amountOre, 0), subtotalOre);
  return 0;
}

export type DiscountPart = { vatRateBp: number; amountOre: number; vatOre: number };

/**
 * Splits a discount over the VAT rates in the basket, in proportion to the
 * goods at each rate. The parts always add up to exactly `discountOre`
 * (largest-remainder rounding). With one VAT rate there is one part.
 */
export function allocateDiscount(
  items: { lineTotalOre: number; vatRateBp: number }[],
  discountOre: number,
  vatRegistered = true,
): DiscountPart[] {
  if (discountOre <= 0) return [];
  const byRate = new Map<number, number>();
  for (const i of items) byRate.set(i.vatRateBp, (byRate.get(i.vatRateBp) ?? 0) + i.lineTotalOre);
  const subtotal = [...byRate.values()].reduce((s, v) => s + v, 0);
  if (subtotal <= 0) return [];
  const amount = Math.min(discountOre, subtotal);

  const groups = [...byRate.entries()]
    // Highest rate first, so the order is stable from run to run.
    .sort((a, b) => b[0] - a[0])
    .map(([vatRateBp, goods]) => {
      const exact = (amount * goods) / subtotal;
      return { vatRateBp, share: Math.floor(exact), rest: exact - Math.floor(exact) };
    });
  let left = amount - groups.reduce((s, g) => s + g.share, 0);
  for (const g of [...groups].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    g.share += 1;
    left -= 1;
  }
  return groups
    .filter((g) => g.share > 0)
    .map((g) => ({
      vatRateBp: g.vatRateBp,
      amountOre: g.share,
      vatOre: vatRegistered ? vatFromGross(g.share, g.vatRateBp) : 0,
    }));
}

/** "−20 %", "−50 kr" or "Fri frakt" — how a rule is shown to people. */
export function discountLabel(rule: DiscountRule): string {
  if (rule.kind === "percent") return `−${rule.percent} %`;
  if (rule.kind === "fixed") {
    const kr = rule.amountOre / 100;
    return `−${Number.isInteger(kr) ? kr : kr.toFixed(2).replace(".", ",")} kr`;
  }
  return "Fri frakt";
}
