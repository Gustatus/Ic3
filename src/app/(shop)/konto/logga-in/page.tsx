import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { LoginForm } from "@/components/account/forms";
import { isOwnBackend } from "@/lib/backend";
import { siteConfig } from "@/lib/site";
import { requestLoginAction } from "@/server/account-actions";
import { currentCustomer } from "@/server/account-session";
import { isDbConfigured } from "@/server/db/client";
import { isEmailConfigured } from "@/server/email/send";

export const metadata: Metadata = {
  title: "Logga in",
  description: "Logga in på ditt IC3-konto med en länk till din e-post.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/konto/logga-in" },
};

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: { fel?: string; ut?: string };
}) {
  const open = isOwnBackend && isDbConfigured;
  if (open && (await currentCustomer())) redirect("/konto");

  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-xl px-6">
        <span className="chip">Mitt konto</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">Logga in</h1>

        {searchParams.fel === "lank" ? (
          <p role="alert" className="mt-6 rounded-lg border border-ember/40 bg-ember/10 px-4 py-3 text-sm leading-relaxed text-ice-50">
            Länken fungerade inte — den gäller i 15 minuter och bara en gång. Be om en ny här
            nedanför.
          </p>
        ) : null}
        {searchParams.ut === "1" ? (
          <p role="status" className="mt-6 rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-sm text-ice-50/80">
            Du är utloggad.
          </p>
        ) : null}

        {!open ? (
          <p className="mt-5 text-base leading-relaxed text-ice-50/70">
            Kontot är inte öppet ännu. Länken till din order finns i orderbekräftelsen — behöver du
            hjälp, skriv till{" "}
            <a href={`mailto:${siteConfig.email}`} className="text-ice hover:underline">
              {siteConfig.email}
            </a>
            .
          </p>
        ) : !isEmailConfigured() ? (
          // Without a mail service the link cannot reach anyone: say so
          // instead of promising a mail that will never arrive.
          <p className="mt-5 text-base leading-relaxed text-ice-50/70">
            Inloggningen öppnar snart. Under tiden når du din order via{" "}
            <Link href="/spara-order" className="text-ice hover:underline">
              Spåra order
            </Link>{" "}
            eller genom att skriva till{" "}
            <a href={`mailto:${siteConfig.email}`} className="text-ice hover:underline">
              {siteConfig.email}
            </a>
            .
          </p>
        ) : (
          <>
            <p className="mt-5 text-base leading-relaxed text-ice-50/70">
              Inget lösenord att komma ihåg. Skriv din e-postadress så mejlar vi en länk som loggar
              in dig — där ser du dina ordrar, spårning och ditt klubbmedlemskap.
            </p>
            <LoginForm action={requestLoginAction} />
          </>
        )}

        <p className="mt-10 border-t border-white/10 pt-6 text-sm text-ice-50/50">
          Har du inte handlat här förut? Kontot skapas av sig självt vid ditt första köp, eller när
          du går med i{" "}
          <Link href="/klubb" className="text-ice hover:underline">
            IC3 Klubb
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
