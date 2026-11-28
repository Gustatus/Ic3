import type { Metadata } from "next";
import Link from "next/link";

import { Faq } from "@/components/faq";
import { NewsletterForm } from "@/components/newsletter-form";
import { isOwnBackend } from "@/lib/backend";
import { siteConfig } from "@/lib/site";

export const metadata: Metadata = {
  title: "IC3 Klubb",
  description:
    "IC3 Klubb är gratis. Medlemmar får köplänken till varje drop 24 timmar före alla andra, restock-varningar och insyn bakom nästa släpp.",
  alternates: { canonical: "/klubb" },
  openGraph: {
    title: "IC3 Klubb — 24 timmar före alla andra",
    description:
      "Gratis medlemskap. Köplänken till varje drop 24 timmar i förväg, restock-varning och första titten på nästa släpp.",
    url: `${siteConfig.url}/klubb`,
  },
};

const benefits = [
  {
    number: "01",
    title: "24 timmar före",
    body: "Köplänken till varje drop mejlas till klubben ett dygn innan den announceras publikt. Storlekarna tar slut i den ordningen.",
  },
  {
    number: "02",
    title: "Restock-varning",
    body: "Är en modell slut får du mejl samma dag den är tillbaka i lager — inte en vecka senare när den är slut igen.",
  },
  {
    number: "03",
    title: "Insyn bakom droppen",
    body: "Skisser, provexemplar och releasedatum innan de syns någon annanstans. Du ser vad som kommer, inte bara vad som redan hänt.",
  },
];

const steps = [
  {
    step: "Anmäl dig",
    body: "Mejladressen räcker. Inget konto, inget lösenord, ingen avgift.",
  },
  {
    step: "Du får mejlet först",
    body: "Ett dygn före varje drop landar länken i din inkorg. Inga andra utskick än droppar, restocks och events.",
  },
  {
    step: "Du handlar i lugn och ro",
    body: "Full storleksskala, ingen kö. Frakt 49 kr inom Sverige som vanligt.",
  },
];

const faqItems = [
  {
    q: "Kostar medlemskapet något?",
    a: "Nej. IC3 Klubb är gratis och kommer alltid att vara det. Vi tar inte betalt för att få veta när något släpps.",
  },
  {
    q: "Är jag redan medlem?",
    a: "Har du handlat av oss eller anmält dig till nyhetsbrevet ligger du redan på listan. Anmäl dig ändå med samma adress om du är osäker — det skapar ingen dubblett och du får inga dubbla mejl.",
  },
  {
    q: "Behöver jag ett konto eller lösenord?",
    a: "Nej. Medlemskapet är kopplat till din mejladress. Du loggar aldrig in någonstans — allt kommer till inkorgen.",
  },
  {
    q: "Hur många mejl får jag?",
    a: "Några stycken per drop, inte fler. Vi mejlar när något släpps, när något är tillbaka i lager och när något händer värt att veta. Aldrig veckobrev för sakens skull.",
  },
  {
    q: "Hur lämnar jag klubben?",
    a: "Klicka på avregistreringslänken längst ner i vilket mejl som helst, så är du borta direkt. Du kan också mejla oss så tar vi bort dig manuellt.",
  },
  {
    q: "Vad gör ni med min mejladress?",
    // Var adressen lagras beror på vilket butikssystem som är påslaget.
    a: isOwnBackend
      ? "Den lagras i vår egen kunddatabas och används bara för utskicken ovan. Vi säljer aldrig vidare adresser. Läs mer i integritetspolicyn."
      : "Den lagras hos Shopify som är vår e-handelsplattform, och används bara för utskicken ovan. Vi säljer aldrig vidare adresser. Läs mer i integritetspolicyn.",
  },
];

export default function KlubbPage() {
  return (
    <div className="relative pb-24 pt-40">
      {/* Hero */}
      <section className="container-x px-6 md:px-10">
        <div className="grid items-center gap-14 lg:grid-cols-12">
          <header className="lg:col-span-7">
            <span className="chip">Gratis medlemskap</span>
            <h1 className="mt-6 display-heading text-6xl text-ice-50 md:text-8xl">
              IC3 <span className="shimmer-text">Klubb</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-ice-50/75">
              Droppen är liten och storlekarna tar slut. Klubben finns för att
              du ska hinna först — köplänken mejlas{" "}
              <span className="text-ice">24 timmar</span> innan droppen
              announceras publikt.
            </p>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-ice-50/50">
              Ingen avgift, inget konto, inget lösenord. Bara en mejladress.
            </p>
          </header>

          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-ice/20 bg-white/[0.03] p-8 shadow-glass backdrop-blur-sm">
              <p className="display-heading text-2xl text-ice-50">
                Gå med nu
              </p>
              <p className="mt-2 text-sm leading-relaxed text-ice-50/60">
                Du står på listan inom två sekunder.
              </p>
              <div className="mt-6">
                <NewsletterForm
                  source="klubb"
                  size="lg"
                  label="Din mejladress"
                  cta="Gå med"
                  hint="Gratis. Avregistrera när du vill med ett klick."
                  successMessage="Välkommen in i klubben. Du får nästa drop först."
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Förmåner */}
      <section className="section">
        <div className="container-x px-6 md:px-10">
          <div className="mb-10 flex flex-col gap-4">
            <span className="chip">Det här får du</span>
            <h2 className="display-heading text-4xl text-ice-50 md:text-6xl">
              Tre skäl att stå på listan
            </h2>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {benefits.map((benefit) => (
              <article
                key={benefit.number}
                className="group relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.02] p-8 transition hover:border-ice/40"
              >
                <span className="font-mono text-xs tracking-[0.35em] text-ice/60">
                  {benefit.number}
                </span>
                <h3 className="mt-5 display-heading text-3xl text-ice-50">
                  {benefit.title}
                </h3>
                <p className="mt-4 text-sm leading-relaxed text-ice-50/70">
                  {benefit.body}
                </p>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-ice/10 opacity-0 blur-2xl transition group-hover:opacity-100"
                />
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Så funkar det */}
      <section className="section pt-0">
        <div className="container-x px-6 md:px-10">
          <div className="mb-10 flex flex-col gap-4">
            <span className="chip">Så funkar det</span>
            <h2 className="display-heading text-4xl text-ice-50 md:text-6xl">
              Tre steg, noll krångel
            </h2>
          </div>
          <ol className="grid gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 md:grid-cols-3">
            {steps.map((item, index) => (
              <li key={item.step} className="bg-ink p-8">
                <span className="display-heading text-5xl text-ice/25">
                  {index + 1}
                </span>
                <h3 className="mt-3 font-display text-xl uppercase tracking-[0.16em] text-ice-50">
                  {item.step}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-ice-50/70">
                  {item.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ */}
      <section className="section pt-0">
        <div className="container-x px-6 md:px-10">
          <div className="mb-10 flex flex-col gap-4">
            <span className="chip">FAQ</span>
            <h2 className="display-heading text-4xl text-ice-50 md:text-6xl">
              Frågor om klubben
            </h2>
          </div>
          <Faq items={faqItems} />
          <p className="mt-8 text-sm text-ice-50/50">
            Hittar du inte svaret?{" "}
            <Link href="/kontakt" className="text-ice underline-offset-4 hover:underline">
              Mejla oss
            </Link>
            .
          </p>
        </div>
      </section>

      {/* Avslutande CTA */}
      <section className="container-x px-6 md:px-10">
        <div className="rounded-2xl border border-ice/20 bg-ice-gradient p-10 text-center md:p-14">
          <h2 className="display-heading text-4xl text-ice-50 md:text-6xl">
            Nästa drop väntar inte
          </h2>
          <p className="mx-auto mt-4 max-w-lg text-sm leading-relaxed text-ice-50/70">
            Medlemmarna får länken ett dygn i förväg. Alla andra får den när
            storlekarna redan börjat ta slut.
          </p>
          <div className="mx-auto mt-8 max-w-md text-left">
            <NewsletterForm
              source="klubb"
              size="lg"
              label="Din mejladress"
              cta="Gå med"
              hint="Gratis. Avregistrera när du vill med ett klick."
              successMessage="Välkommen in i klubben. Du får nästa drop först."
            />
          </div>
        </div>
      </section>
    </div>
  );
}
