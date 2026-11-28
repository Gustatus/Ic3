import Image from "next/image";
import Link from "next/link";

import { CartProvider } from "@/components/cart/cart-provider";
import { siteConfig } from "@/lib/site";

/**
 * Kassans ram. Medvetet avskalad: ingen meny, inga effekter, ingen
 * nyhetsbrevsruta — bara logotypen och en väg tillbaka. Den som är här ska
 * betala, inte distraheras.
 */
export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  return (
    <CartProvider>
      <div className="relative flex min-h-screen flex-col">
        <header className="border-b border-white/5 bg-ink/80 backdrop-blur-md">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
            <Link
              href="/"
              className="flex items-center gap-3 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ice"
              aria-label={`${siteConfig.name} hem`}
            >
              <Image
                src="/images/brand/Loga-ic3.png"
                alt=""
                width={40}
                height={40}
                priority
                className="h-9 w-9 object-contain"
              />
              <span className="display-heading text-xl text-ice-50">
                {siteConfig.name}
              </span>
            </Link>
            <Link
              href="/shop"
              className="rounded-sm font-display text-xs uppercase tracking-[0.25em] text-ice-50/60 transition hover:text-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ice"
            >
              ← Tillbaka till shoppen
            </Link>
          </div>
        </header>

        <main className="relative flex-1">{children}</main>

        <footer className="border-t border-white/5">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-6 text-xs text-ice-50/45 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>
              © {new Date().getFullYear()} {siteConfig.legalEntity}
            </p>
            <nav aria-label="Villkor" className="flex flex-wrap gap-x-5 gap-y-2">
              <Link href="/legal/villkor" className="hover:text-ice">
                Köpvillkor
              </Link>
              <Link href="/legal/integritet" className="hover:text-ice">
                Integritet
              </Link>
              <a href={`mailto:${siteConfig.email}`} className="hover:text-ice">
                {siteConfig.email}
              </a>
            </nav>
          </div>
        </footer>
      </div>
    </CartProvider>
  );
}
