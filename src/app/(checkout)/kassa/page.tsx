import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Checkout } from "@/components/checkout/checkout";
import { isOwnBackend } from "@/lib/backend";
import { siteConfig } from "@/lib/site";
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

export default function CheckoutPage({ searchParams }: PageProps) {
  // With Shopify as backend the checkout lives at Shopify, not here.
  if (!isOwnBackend) redirect("/shop");

  return (
    <Checkout
      cancelled={searchParams.avbruten === "1"}
      contactEmail={siteConfig.email}
      provider={paymentProviderId()}
    />
  );
}
