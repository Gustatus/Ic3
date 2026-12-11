import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Checkout } from "@/components/checkout/checkout";
import { isOwnBackend } from "@/lib/backend";
import { siteConfig } from "@/lib/site";
import { currentCustomer } from "@/server/account-session";
import { checkoutPrefill } from "@/server/accounts";
import { paymentProviderId } from "@/server/payments";

export const metadata: Metadata = {
  title: "Kassa",
  robots: { index: false, follow: false },
};

// Reads the query string and the live payment setup — never prerendered.
export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: { avbruten?: string };
};

export default async function CheckoutPage({ searchParams }: PageProps) {
  // With Shopify as backend the checkout lives at Shopify, not here.
  if (!isOwnBackend) redirect("/shop");

  const customer = await currentCustomer().catch(() => null);
  const account = customer ? await checkoutPrefill(customer).catch(() => null) : null;

  return (
    <Checkout
      account={account}
      cancelled={searchParams.avbruten === "1"}
      contactEmail={siteConfig.email}
      provider={paymentProviderId()}
    />
  );
}
