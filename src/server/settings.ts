/**
 * Shop settings — the things an owner changes without a deploy: shipping
 * price, sender address, company details on receipts, alert address.
 *
 * Defaults live here; anything saved in the `settings` table overrides them.
 * Secrets (API keys) are NOT settings — they stay in environment variables.
 */
import "server-only";

import { getDb, type DbOrTx } from "./db/client";
import { settings as settingsTable } from "./db/schema";

export type ShippingMethod = {
  code: string;
  label: string;
  description: string;
  priceOre: number;
  /** "postnord" books automatically when the API is configured, else manual. */
  carrier: "postnord" | "manual";
  /** Carrier service key, resolved to codes in the carrier module. */
  service: string;
  active: boolean;
};

export type ShopSettings = {
  shippingMethods: ShippingMethod[];
  /** Order value from which shipping is free, or null for never. */
  freeShippingThresholdOre: number | null;
  /**
   * Whether the company charges VAT. Decides the "varav moms" line on
   * receipts and the "inkl. moms" wording. Must match the company's actual
   * registration — a human has to confirm it.
   */
  vatRegistered: boolean;
  company: {
    legalName: string;
    orgNumber: string;
    vatNumber: string;
    address1: string;
    postalCode: string;
    city: string;
    email: string;
    phone: string;
  };
  /** Sender printed on shipping labels. */
  sender: {
    name: string;
    address1: string;
    postalCode: string;
    city: string;
    countryCode: string;
    phone: string;
    email: string;
  };
  /** Where "new order", "label failed" and "low stock" mails go. */
  notifyEmail: string;
  /** Minutes an unpaid checkout holds its stock. */
  reservationMinutes: number;
  /** Days after delivery before the review request is sent. */
  reviewRequestDelayDays: number;
  /** Added on top of the items' weight when booking a parcel. */
  packagingWeightGrams: number;
  /** Costs behind the Ekonomi page (TB and EBITDA). Never shown to customers. */
  economics: EconomicsSettings;
};

/** A payment fee: a share of the amount plus a fixed part per payment. */
export type PaymentFee = { percentBp: number; fixedOre: number };

export type EconomicsSettings = {
  /** Purchase price per item excl. VAT, freight and customs included, by SKU. */
  unitCostOre: Record<string, number>;
  /** What one parcel costs us to send, excl. VAT. */
  shippingCostOre: number;
  /** Box, bag and the like per order, excl. VAT. */
  packagingCostOre: number;
  /** Fees on payments taken in the own shop (Mollie) and on imported Shopify orders. */
  fees: { web: PaymentFee; import: PaymentFee };
  /** Fixed costs per month excl. VAT (subscriptions, hosting…). */
  fixedCostOrePerMonth: number;
  /** Months that differ from the standard, keyed "2026-12". */
  fixedCostOreByMonth: Record<string, number>;
  /** Order numbers left out of the figures, e.g. test orders. */
  excludedOrderNumbers: number[];
};

export const DEFAULT_SETTINGS: ShopSettings = {
  shippingMethods: [
    {
      code: "postnord-home-small",
      label: "PostNord — hem till brevlådan",
      description: "2–4 arbetsdagar. Spårbart. Levereras i brevlådan.",
      priceOre: 4900,
      carrier: "postnord",
      service: "home_small",
      active: true,
    },
  ],
  freeShippingThresholdOre: null,
  vatRegistered: true,
  company: {
    legalName: "Ferdin Sweden AB",
    orgNumber: "",
    vatNumber: "",
    address1: "",
    postalCode: "",
    city: "",
    email: "ic3.kontakt@outlook.com",
    phone: "",
  },
  sender: {
    name: "Ferdin Sweden AB",
    address1: "",
    postalCode: "",
    city: "",
    countryCode: "SE",
    phone: "",
    email: "ic3.kontakt@outlook.com",
  },
  notifyEmail: "ic3.kontakt@outlook.com",
  reservationMinutes: 45,
  reviewRequestDelayDays: 5,
  packagingWeightGrams: 0,
  economics: {
    unitCostOre: {},
    // PostNord Home Small, open price per parcel (Portal, 2026-12). Change when an agreement is in place.
    shippingCostOre: 3590,
    packagingCostOre: 0,
    fees: {
      // Mollie, EEA consumer cards: 1,80 % + €0,25 (≈ 2,90 kr). Swish and Klarna differ.
      web: { percentBp: 180, fixedOre: 290 },
      // Shopify Basic, online: 1,6 % + 1,85 kr.
      import: { percentBp: 160, fixedOre: 185 },
    },
    fixedCostOrePerMonth: 0,
    fixedCostOreByMonth: {},
    excludedOrderNumbers: [],
  },
};

const KEY = "shop";
const TTL_MS = 15_000;
let cached: { value: ShopSettings; at: number } | null = null;

function merge(saved: Partial<ShopSettings> | null): ShopSettings {
  if (!saved) return DEFAULT_SETTINGS;
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    company: { ...DEFAULT_SETTINGS.company, ...(saved.company ?? {}) },
    sender: { ...DEFAULT_SETTINGS.sender, ...(saved.sender ?? {}) },
    economics: {
      ...DEFAULT_SETTINGS.economics,
      ...(saved.economics ?? {}),
      fees: {
        web: { ...DEFAULT_SETTINGS.economics.fees.web, ...(saved.economics?.fees?.web ?? {}) },
        import: { ...DEFAULT_SETTINGS.economics.fees.import, ...(saved.economics?.fees?.import ?? {}) },
      },
    },
    shippingMethods:
      Array.isArray(saved.shippingMethods) && saved.shippingMethods.length
        ? saved.shippingMethods
        : DEFAULT_SETTINGS.shippingMethods,
  };
}

export async function getSettings(db: DbOrTx = getDb()): Promise<ShopSettings> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const row = await db.query.settings.findFirst({
    where: (s, { eq }) => eq(s.key, KEY),
  });
  const value = merge((row?.value as Partial<ShopSettings>) ?? null);
  cached = { value, at: Date.now() };
  return value;
}

export async function saveSettings(
  patch: Partial<ShopSettings>,
  db: DbOrTx = getDb(),
): Promise<ShopSettings> {
  const current = await getSettings(db);
  const next = merge({ ...current, ...patch });
  await db
    .insert(settingsTable)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({
      target: settingsTable.key,
      set: { value: next, updatedAt: new Date() },
    });
  cached = { value: next, at: Date.now() };
  return next;
}

/** Tests and scripts call this so a stale cache never leaks between runs. */
export function clearSettingsCache(): void {
  cached = null;
}

/** What is still missing before receipts and labels are legally complete. */
export function settingsGaps(s: ShopSettings): string[] {
  const gaps: string[] = [];
  if (!s.company.orgNumber) gaps.push("Organisationsnummer saknas (krävs på kvitto och sajt).");
  if (!s.company.address1 || !s.company.postalCode || !s.company.city)
    gaps.push("Företagets postadress saknas.");
  if (s.vatRegistered && !s.company.vatNumber)
    gaps.push("Momsregistreringsnummer saknas trots att moms är påslaget.");
  if (!s.sender.address1 || !s.sender.postalCode || !s.sender.city)
    gaps.push("Avsändaradress för fraktsedlar saknas.");
  if (!s.sender.phone) gaps.push("Avsändarens telefonnummer saknas (PostNord kräver det).");
  return gaps;
}
