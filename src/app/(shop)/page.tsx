import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { FrostCard } from "@/components/fx/frost-card";
import { Magnetic } from "@/components/fx/magnetic";
import { ScrambleText } from "@/components/fx/scramble-text";
import { TiltCard } from "@/components/fx/tilt-card";
import { Hero } from "@/components/hero/hero";
import { Marquee } from "@/components/marquee";
import { ProductCard } from "@/components/product-card";
import { RevealSection } from "@/components/reveal-section";
import { getProducts } from "@/lib/catalog";
import { formatMoney } from "@/lib/format";
import { FEATURED_PRODUCT_HANDLE, siteConfig } from "@/lib/site";

export const revalidate = 60;

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default async function HomePage() {
  const products = await getProducts();
  const featured =
    products.find((p) => p.handle === FEATURED_PRODUCT_HANDLE) ?? products[0];
  // Länka alltid till en handle som faktiskt finns i katalogen.
  const featuredHref = `/products/${featured?.handle ?? FEATURED_PRODUCT_HANDLE}`;
  // Texterna följer det verkliga lagerläget. Tidigare stod "Restock 1 augusti"
  // och "Gå med i väntelistan" kvar hårdkodat långt efter att kepsen kommit
  // tillbaka — sajten sa alltså åt besökare att det inte gick att köpa.
  const inStock = Boolean(featured?.availableForSale) && !featured?.isPlaceholder;
  const priceLabel = featured
    ? formatMoney(featured.priceRange.minVariantPrice)
    : "299 kr";

  return (
    <>
      <Hero productHandle={featured?.handle} inStock={inStock} priceLabel={priceLabel} />

      <Marquee
        items={[
          "Cold days. Hot drops.",
          "Drop 01 · Face-Off Cap",
          "Made in Sweden",
          inStock ? "I lager nu" : "Slutsåld — klubben får veta först",
          "Hockey roots, urban edge",
        ]}
      />

      <section className="section">
        <div className="container-x">
          <RevealSection>
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <span className="chip">Vår första modell</span>
                <h2 className="mt-4 display-heading text-4xl text-ice-50 md:text-6xl">
                  <ScrambleText duration={1000}>Face-Off Cap</ScrambleText>
                </h2>
                <p className="mt-3 max-w-xl text-sm text-ice-50/60 md:text-base">
                  Vår premiärkeps — just nu vår enda modell.{" "}
                  {inStock
                    ? "I lager och skickas inom 1–3 arbetsdagar."
                    : "Slutsåld just nu."}
                </p>
              </div>
              <Link
                href={featuredHref}
                className="inline-flex items-center gap-2 font-display text-sm uppercase tracking-[0.25em] text-ice hover:text-ice-200"
              >
                Se produkten <span aria-hidden>→</span>
              </Link>
            </div>
          </RevealSection>

          {featured ? (
            <div className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
              <ProductCard product={featured} priority index={0} />
              <RevealSection className="lg:col-span-2">
                <FrostCard blur="lg" className="flex h-full flex-col justify-between p-8">
                <div>
                  <span className="chip">Status</span>
                  <h3 className="mt-4 display-heading text-3xl text-ice-50 md:text-4xl">
                    <ScrambleText duration={1200} delay={300}>
                      {inStock ? "I lager nu" : "Slutsåld just nu"}
                    </ScrambleText>
                  </h3>
                  <p className="mt-4 text-sm leading-relaxed text-ice-50/70 md:text-base">
                    {inStock
                      ? `Face-Off Cap är tillbaka — ${priceLabel}, frakt 49 kr inom Sverige. Vi packar inom 1–3 arbetsdagar och du får spårningsnummer på mejl. 14 dagars ångerrätt.`
                      : "Face-Off Cap är slut för tillfället. Gå med i IC3 Klubb så får du mejl samma dag den är tillbaka — och köplänken 24 timmar före alla andra."}
                  </p>
                </div>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Magnetic>
                    {inStock ? (
                      <Link href={featuredHref} className="btn btn-primary">
                        Köp Face-Off Cap
                      </Link>
                    ) : (
                      <Link href="/klubb" className="btn btn-primary">
                        Gå med i IC3 Klubb
                      </Link>
                    )}
                  </Magnetic>
                  <Magnetic>
                    <Link href="/drop-01" className="btn btn-ghost">
                      Historien bakom Drop 01
                    </Link>
                  </Magnetic>
                </div>
                </FrostCard>
              </RevealSection>
            </div>
          ) : null}
        </div>
      </section>

      <section className="section relative overflow-hidden">
        <div className="grid-divider absolute inset-0 -z-10" />
        <div className="container-x grid items-center gap-12 md:grid-cols-2">
          <RevealSection>
            <span className="chip">Drop 01 · Face-Off Cap</span>
            <h2 className="mt-6 display-heading text-5xl text-ice-50 md:text-7xl">
              Född ur <br />
              kalla hallar
            </h2>
            <p className="mt-6 text-base leading-relaxed text-ice-50/70 md:text-lg">
              Drop 01 — Face-Off Cap är vår första, och just nu enda, keps.
              Strukturerad 6-panel, broderad frontlogga och justerbar passform
              bak. Byggd för att bäras varje dag — på läktaren, på isen och på
              stan.
            </p>
            <p className="mt-4 text-base leading-relaxed text-ice-50/70 md:text-lg">
              Stilren, självsäker och full av attityd — precis som communityn
              bakom märket.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <Magnetic>
                <Link href={featuredHref} className="btn btn-primary">
                  Utforska Face-Off Cap
                </Link>
              </Magnetic>
              <Magnetic>
                <Link href="/om-oss" className="btn btn-ghost">
                  Historien bakom IC3
                </Link>
              </Magnetic>
            </div>
          </RevealSection>
          <RevealSection className="relative">
            <TiltCard
              intensity={10}
              className="relative aspect-square overflow-hidden rounded-sm shadow-[0_25px_80px_-30px_rgba(153,223,251,0.45)]"
            >
              <Image
                src="/images/limited-drop/KepsD1.jpeg"
                alt="IC3 Face-Off Cap"
                fill
                sizes="(min-width: 768px) 50vw, 100vw"
                className="object-cover"
              />
            </TiltCard>
            <div className="absolute -bottom-6 -right-6 hidden h-44 w-44 overflow-hidden border-4 border-ink bg-white/5 md:block">
              <Image
                src="/images/limited-drop/KepsD4.jpeg"
                alt="IC3 Face-Off Cap detail"
                fill
                sizes="176px"
                className="object-cover"
              />
            </div>
          </RevealSection>
        </div>
      </section>

      <section className="section">
        <div className="container-x grid gap-12 md:grid-cols-12">
          <RevealSection className="md:col-span-5">
            <div className="relative aspect-[4/5] overflow-hidden">
              <Image
                src="/images/limited-drop/KepsD3.jpeg"
                alt="IC3 brand imagery"
                fill
                sizes="(min-width: 768px) 40vw, 100vw"
                className="object-cover"
              />
            </div>
          </RevealSection>
          <RevealSection className="md:col-span-7 flex flex-col justify-center">
            <span className="chip">Manifestet</span>
            <h2 className="mt-6 display-heading text-5xl text-ice-50 md:text-6xl">
              <ScrambleText duration={900}>Vi klär inte bara spelare.</ScrambleText>
              <br />
              <span className="shimmer-text">
                <ScrambleText duration={900} delay={400}>Vi klär kulturen.</ScrambleText>
              </span>
            </h2>
            <p className="mt-6 text-base leading-relaxed text-ice-50/70 md:text-lg">
              IC3 står för tre grundare — tre personligheter, ett lag. Vi
              översätter känslan av hockeylivet — intensiteten, gemenskapen och
              karaktären — till plagg som bärs lika rätt på läktaren som på
              gatan.
            </p>
            <dl className="mt-10 grid gap-6 sm:grid-cols-3">
              {[
                {
                  k: "01",
                  t: "Rooted in Sweden",
                  d: "Designat i Stockholm, producerat i små serier.",
                },
                {
                  k: "02",
                  t: "Made to last",
                  d: "Premiummaterial och förstärkta sömmar.",
                },
                {
                  k: "03",
                  t: "Built for the culture",
                  d: "Plagg som bärs lika rätt på läktaren som på stan.",
                },
              ].map((item) => (
                <div key={item.k} className="border-t border-white/10 pt-4">
                  <dt className="display-heading text-3xl text-ice">
                    {item.k}
                  </dt>
                  <dd className="mt-3">
                    <p className="display-heading text-sm tracking-[0.25em] text-ice-50">
                      {item.t}
                    </p>
                    <p className="mt-2 text-sm text-ice-50/60">{item.d}</p>
                  </dd>
                </div>
              ))}
            </dl>
          </RevealSection>
        </div>
      </section>

      <section className="section">
        <div className="container-x">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <span className="chip">På isen & på stan</span>
              <h2 className="mt-4 display-heading text-4xl text-ice-50 md:text-6xl">
                IC3 in the wild
              </h2>
            </div>
            <a
              href={siteConfig.social.instagram}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 font-display text-sm uppercase tracking-[0.25em] text-ice hover:text-ice-200"
            >
              @ic3sweden <span aria-hidden>→</span>
            </a>
          </div>
          <div className="mt-10 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
            {[
              "/images/limited-drop/KepsD.jpeg",
              "/images/limited-drop/KepsD2.jpeg",
              "/images/limited-drop/KepsD3.jpeg",
              "/images/limited-drop/KepsD5.jpeg",
              "/images/limited-drop/KepsD6.jpeg",
              "/images/limited-drop/KepsD7.jpeg",
            ].map((src, i) => (
              <RevealSection
                key={src}
                className="relative aspect-square overflow-hidden"
                delay={i * 0.05}
              >
                <Image
                  src={src}
                  alt="IC3 Face-Off Cap editorial"
                  fill
                  sizes="(min-width: 768px) 16vw, 33vw"
                  className="object-cover transition duration-700 hover:scale-105"
                />
              </RevealSection>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
