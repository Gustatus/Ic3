import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getByUnsubscribeToken, unsubscribe } from "@/server/customers";
import { isDbConfigured } from "@/server/db/client";

export const metadata: Metadata = {
  title: "Avregistrera",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type PageProps = {
  params: { token: string };
  searchParams: { klar?: string };
};

const TOKEN_RE = /^[A-Za-z0-9_-]{12,80}$/;

/** "anna.lindqvist@example.com" → "a•••••@example.com" */
function mask(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "din adress";
  return `${local.slice(0, 1)}${"•".repeat(Math.min(Math.max(local.length - 1, 3), 6))}@${domain}`;
}

async function unsubscribeAction(formData: FormData) {
  "use server";
  const token = String(formData.get("token") ?? "");
  if (!TOKEN_RE.test(token)) return;
  await unsubscribe(token);
  redirect(`/avregistrera/${token}?klar=1`);
}

export default async function UnsubscribePage({ params, searchParams }: PageProps) {
  if (!isDbConfigured) notFound();

  // "exempel" is the placeholder token used when a mailing is previewed.
  const customer =
    TOKEN_RE.test(params.token) && params.token !== "exempel"
      ? await getByUnsubscribeToken(params.token).catch((err) => {
          console.error("[avregistrera] kunde inte läsa länken", err);
          return null;
        })
      : null;

  if (!customer) {
    return (
      <Shell>
        <h1 className="display-heading text-4xl text-ice-50 md:text-6xl">
          Länken fungerar inte.
        </h1>
        <p className="mt-5 text-base leading-relaxed text-ice-50/70">
          Den här avregistreringslänken är ogiltig. Öppna länken längst ner i ett
          mejl från oss, eller skriv till oss så tar vi bort dig från listan.
        </p>
        <Link href="/kontakt" className="btn btn-ghost mt-8">
          Kontakta oss
        </Link>
      </Shell>
    );
  }

  const done =
    searchParams.klar === "1" || (!customer.marketingConsent && !customer.clubMember);

  if (done) {
    return (
      <Shell>
        <h1 className="display-heading text-4xl text-ice-50 md:text-6xl">
          Du är avregistrerad.
        </h1>
        <p role="status" className="mt-5 text-base leading-relaxed text-ice-50/70">
          {mask(customer.email)} får inga fler utskick från oss — inga drop-mejl,
          inga nyhetsbrev.
        </p>
        <p className="mt-3 text-base leading-relaxed text-ice-50/70">
          Mejl om dina egna beställningar — orderbekräftelse och spårning — skickas
          fortfarande, eftersom de behövs för köpet.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ice-50/50">
          Ångrar du dig? Du kan gå med igen när du vill på{" "}
          <Link href="/klubb" className="text-ice underline">
            klubbsidan
          </Link>
          .
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="display-heading text-4xl text-ice-50 md:text-6xl">
        Avregistrera utskick
      </h1>
      <p className="mt-5 text-base leading-relaxed text-ice-50/70">
        Vill du sluta få mejl från IC3 Klubb till{" "}
        <span className="text-ice-50">{mask(customer.email)}</span>? Det tar ett
        klick och gäller direkt.
      </p>
      <form action={unsubscribeAction} className="mt-8">
        <input type="hidden" name="token" value={params.token} />
        <button type="submit" className="btn btn-primary">
          Avregistrera
        </button>
      </form>
      <p className="mt-6 text-sm leading-relaxed text-ice-50/50">
        Mejl om dina egna beställningar påverkas inte.
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-xl px-6">{children}</div>
    </div>
  );
}
