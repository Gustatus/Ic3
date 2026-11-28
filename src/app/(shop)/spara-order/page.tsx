import type { Metadata } from "next";
import Link from "next/link";

import { siteConfig } from "@/lib/site";
import { isDbConfigured } from "@/server/db/client";

import { LookupForm } from "./lookup-form";

export const metadata: Metadata = {
  title: "Spåra din order",
  description: "Se var din IC3-order är — ange ordernummer och e-postadress.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/spara-order" },
};

export const dynamic = "force-dynamic";

export default function TrackOrderPage() {
  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-xl px-6">
        <span className="chip">Orderstatus</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
          Spåra din order
        </h1>

        {isDbConfigured ? (
          <>
            <p className="mt-5 text-base leading-relaxed text-ice-50/70">
              Ange ordernumret och e-postadressen du beställde med, så mejlar
              vi länken till din ordersida — där ser du status och
              spårningsnummer.
            </p>
            <LookupForm />
            <p className="mt-8 text-sm leading-relaxed text-ice-50/50">
              Länken i din orderbekräftelse går till samma sida — har du mejlet
              kvar behöver du inte fylla i något här.
            </p>
          </>
        ) : (
          <p className="mt-5 text-base leading-relaxed text-ice-50/70">
            Spårningslänken finns i mejlet du fick när paketet skickades. Hittar
            du inte mejlet? Skriv till{" "}
            <a href={`mailto:${siteConfig.email}`} className="text-ice hover:underline">
              {siteConfig.email}
            </a>{" "}
            och uppge ditt ordernummer, så hjälper vi dig.
          </p>
        )}

        <p className="mt-10 border-t border-white/10 pt-6 text-sm text-ice-50/50">
          Något som inte stämmer med ordern?{" "}
          <Link href="/kontakt" className="text-ice hover:underline">
            Hör av dig
          </Link>{" "}
          — uppge gärna ordernumret.
        </p>
      </div>
    </div>
  );
}
