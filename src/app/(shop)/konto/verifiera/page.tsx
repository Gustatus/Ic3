import type { Metadata } from "next";
import Link from "next/link";

import { verifyLoginAction } from "@/server/account-actions";

export const metadata: Metadata = {
  title: "Logga in",
  robots: { index: false, follow: false },
  // The address of this page holds the login link: never pass it on.
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

/**
 * Where the mailed link lands. Opening the page does nothing — the link is
 * only used when the button is pressed. Mail programs and security scanners
 * open links on their own, and would otherwise use it up before the customer.
 */
export default function VerifyPage({ searchParams }: { searchParams: { t?: string } }) {
  const token = typeof searchParams.t === "string" ? searchParams.t.slice(0, 100) : "";
  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-xl px-6">
        <span className="chip">Mitt konto</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">Nästan inne</h1>
        {token ? (
          <form action={verifyLoginAction} className="mt-8">
            <input type="hidden" name="t" value={token} />
            <p className="text-base leading-relaxed text-ice-50/70">
              Tryck på knappen för att logga in i den här webbläsaren.
            </p>
            <button type="submit" className="btn btn-primary mt-6 w-full">
              Logga in
            </button>
          </form>
        ) : (
          <p className="mt-5 text-base leading-relaxed text-ice-50/70">
            Länken är inte komplett.{" "}
            <Link href="/konto/logga-in" className="text-ice hover:underline">
              Be om en ny
            </Link>
            .
          </p>
        )}
      </div>
    </div>
  );
}
