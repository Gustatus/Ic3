import "server-only";

import { devProvider } from "./dev";
import { mollieProvider, isMollieConfigured } from "./mollie";
import type { PaymentProvider } from "./types";

export type PaymentProviderId = "mollie" | "dev" | "none";

/** True on the live site. The simulator is never allowed there. */
function isProduction(): boolean {
  return (
    process.env.VERCEL_ENV === "production" ||
    (process.env.NODE_ENV === "production" && !process.env.VERCEL_ENV)
  );
}

export function paymentProviderId(): PaymentProviderId {
  const forced = process.env.PAYMENT_PROVIDER;
  if (forced === "dev") {
    // A stray PAYMENT_PROVIDER=dev on the live site must close the checkout,
    // not hand out free orders.
    return isProduction() ? "none" : "dev";
  }
  if (isMollieConfigured()) return "mollie";
  return "none";
}

export function isPaymentConfigured(): boolean {
  return paymentProviderId() !== "none";
}

export function getPaymentProvider(): PaymentProvider {
  const id = paymentProviderId();
  if (id === "mollie") return mollieProvider;
  if (id === "dev") return devProvider;
  throw new Error("Ingen betalleverantör är konfigurerad.");
}

/** Provider by the id stored on an order — refunds must go where the money came from. */
export function providerById(id: string | null): PaymentProvider | null {
  if (id === "mollie" && isMollieConfigured()) return mollieProvider;
  if (id === "dev" && !isProduction()) return devProvider;
  return null;
}

export type { PaymentProvider } from "./types";
