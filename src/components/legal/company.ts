import "server-only";

import { siteConfig } from "@/lib/site";
import { isDbConfigured } from "@/server/db/client";
import { DEFAULT_SETTINGS, getSettings, type ShopSettings } from "@/server/settings";

/**
 * Company details for the legal pages — read from admin → Inställningar so
 * the terms always show the same org.nr and address as the receipts. Falls
 * back to the defaults if the database cannot be reached.
 */
export async function legalFacts(): Promise<{
  company: ShopSettings["company"];
  vatRegistered: boolean;
  shippingKr: number;
}> {
  let settings = DEFAULT_SETTINGS;
  if (isDbConfigured) {
    try {
      settings = await getSettings();
    } catch (err) {
      console.error("[legal] kunde inte läsa inställningar", err);
    }
  }
  const method = settings.shippingMethods.find((m) => m.active);
  return {
    company: {
      ...settings.company,
      legalName: settings.company.legalName || siteConfig.legalEntity,
      email: settings.company.email || siteConfig.email,
    },
    vatRegistered: settings.vatRegistered,
    shippingKr: Math.round((method?.priceOre ?? 4900) / 100),
  };
}
