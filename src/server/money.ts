/**
 * Money helpers. Everything is integer öre — no floats ever touch a total.
 * Pure functions (no I/O) so they can be used from server and client code.
 */

/** VAT contained in a VAT-inclusive amount. 25 % of 299 kr gross = 59,80 kr. */
export function vatFromGross(grossOre: number, rateBp: number): number {
  if (rateBp <= 0) return 0;
  return Math.round((grossOre * rateBp) / (10_000 + rateBp));
}

const whole = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const exact = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "299 kr" for whole kronor, "59,80 kr" otherwise. */
export function formatOre(ore: number): string {
  // Intl uses a non-breaking space and U+2212 for minus; normalise both so the
  // output is predictable in e-mail clients and tests.
  const out = ore % 100 === 0 ? whole.format(ore / 100) : exact.format(ore / 100);
  return out.replace(/ /g, " ").replace(/−/g, "-");
}

/** "299.00" — the shape the storefront's Money type and structured data use. */
export function oreToAmount(ore: number): string {
  return (ore / 100).toFixed(2);
}

/** Parses "299", "299,50" or "299.5" typed by an admin into öre. */
export function parseKronor(input: string): number | null {
  const cleaned = input.replace(/\s|kr/gi, "").replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}
