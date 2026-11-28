import type { Metadata } from "next";

import { AdminShell, type ShellCounts } from "@/components/admin/shell";
import { isAdmin } from "@/server/admin/auth";
import { getNavCounts } from "@/server/admin/queries";
import { isDbConfigured } from "@/server/db/client";
import { paymentProviderId } from "@/server/payments";
import { isMollieTestMode } from "@/server/payments/mollie";
import { shippingMode } from "@/server/shipping";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · IC3 admin" },
  robots: { index: false, follow: false, nocache: true },
};

// Admin visar alltid färska data och får aldrig cachas.
export const dynamic = "force-dynamic";
// Åtgärder som bokar frakt, skickar utskick eller importerar kan ta en stund.
export const maxDuration = 60;

/**
 * Admins egen ram — ingen butiksmeny, ingen sidfot, inga effekter.
 *
 * Obs: den här layouten är INTE åtkomstkontrollen. Den avgör bara om menyn
 * ska visas. Varje sida, åtgärd och route anropar själv requireAdmin().
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (!isAdmin()) {
    return <div className="min-h-screen bg-ink text-ice-50">{children}</div>;
  }

  let counts: ShellCounts = null;
  if (isDbConfigured) {
    counts = await getNavCounts().catch((err) => {
      console.error("[admin] kunde inte läsa menyräknare", err);
      return null;
    });
  }

  const provider = paymentProviderId();
  const shipping = shippingMode();
  const notes: string[] = [];
  if (provider === "dev") notes.push("betalningar simuleras");
  if (provider === "mollie" && isMollieTestMode()) notes.push("Mollie körs med testnyckel");
  if (shipping === "simulated") notes.push("fraktsedlar simuleras");
  const banner = notes.length ? (
    <div className="border-b border-amber-400/30 bg-amber-400/[0.08] px-4 py-2 text-center text-xs text-amber-200">
      Testläge: {notes.join(" · ")}. Inga riktiga pengar eller paket.
    </div>
  ) : null;

  return (
    <AdminShell counts={counts} banner={banner}>
      {children}
    </AdminShell>
  );
}
