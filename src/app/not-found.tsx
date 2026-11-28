import Image from "next/image";
import Link from "next/link";

import { siteConfig } from "@/lib/site";

/**
 * 404 för adresser som inte matchar någon sida alls. Den renderas utanför
 * butikens ram (ingen meny, ingen sidfot), så den bär sin egen logotyp och
 * sina egna länkar tillbaka in.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center px-6 py-10 text-center">
      <Link
        href="/"
        className="flex items-center gap-3"
        aria-label={`${siteConfig.name} hem`}
      >
        <Image
          src="/images/brand/Loga-ic3.png"
          alt=""
          width={44}
          height={44}
          className="h-10 w-10 object-contain"
        />
        <span className="display-heading text-2xl text-ice-50">
          {siteConfig.name}
        </span>
      </Link>

      <main className="flex flex-1 items-center justify-center py-16">
        <div className="max-w-lg">
          <span className="chip">404</span>
          <h1 className="mt-6 display-heading text-6xl text-ice-50 md:text-8xl">
            Offside.
          </h1>
          <p className="mt-5 text-base text-ice-50/70">
            Sidan du letar efter finns inte — eller så har den sålts slut. Gå
            tillbaka till startsidan och upptäck nästa drop.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/" className="btn btn-primary">
              Tillbaka till start
            </Link>
            <Link href="/shop" className="btn btn-ghost">
              Till shopen
            </Link>
          </div>
          <nav
            aria-label="Genvägar"
            className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 font-display text-xs uppercase tracking-[0.25em] text-ice-50/50"
          >
            <Link href="/drop-01" className="hover:text-ice">
              Drop 01
            </Link>
            <Link href="/om-oss" className="hover:text-ice">
              Om oss
            </Link>
            <Link href="/kontakt" className="hover:text-ice">
              Kontakt
            </Link>
          </nav>
        </div>
      </main>
    </div>
  );
}
