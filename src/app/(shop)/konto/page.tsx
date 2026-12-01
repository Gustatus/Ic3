import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ClubForm, ProfileForm } from "@/components/account/forms";
import { isOwnBackend } from "@/lib/backend";
import {
  logoutAction,
  logoutEverywhereAction,
  saveProfileAction,
  setClubAction,
} from "@/server/account-actions";
import { currentCustomer } from "@/server/account-session";
import { accountOrders } from "@/server/accounts";
import { isDbConfigured } from "@/server/db/client";
import { formatOre } from "@/server/money";

export const metadata: Metadata = {
  title: "Mitt konto",
  robots: { index: false, follow: false },
  alternates: { canonical: "/konto" },
};

export const dynamic = "force-dynamic";

type OrderRow = Awaited<ReturnType<typeof accountOrders>>[number];

/** One line a customer understands: where the parcel is, or what happened to the money. */
function statusLabel(o: OrderRow): string {
  if (o.status === "refunded") return "Återbetald";
  if (o.fulfillmentStatus === "delivered") return "Levererad";
  if (o.fulfillmentStatus === "shipped") return "Skickad";
  if (o.fulfillmentStatus === "returned") return "Returnerad";
  if (o.fulfillmentStatus === "label_created") return "Packas";
  return "Mottagen";
}

const dateFmt = new Intl.DateTimeFormat("sv-SE", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Stockholm",
});

const linkBtn =
  "text-sm text-ice-50/60 underline underline-offset-4 transition-colors hover:text-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";

export default async function AccountPage() {
  if (!isOwnBackend || !isDbConfigured) redirect("/konto/logga-in");
  const customer = await currentCustomer();
  if (!customer) redirect("/konto/logga-in");
  const orders = await accountOrders(customer);
  const member = customer.clubMember && customer.marketingConsent;

  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-3xl px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="chip">Mitt konto</span>
            <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
              {customer.firstName ? `Hej, ${customer.firstName}.` : "Hej."}
            </h1>
            <p className="mt-3 text-sm text-ice-50/55">Inloggad som {customer.email}</p>
          </div>
          <form action={logoutAction}>
            <button type="submit" className="btn btn-ghost">
              Logga ut
            </button>
          </form>
        </div>

        <section aria-labelledby="konto-ordrar" className="mt-12">
          <h2
            id="konto-ordrar"
            className="font-display text-sm uppercase tracking-[0.25em] text-ice"
          >
            Dina ordrar
          </h2>
          {orders.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-base leading-relaxed text-ice-50/70">
              Inga ordrar ännu.{" "}
              <Link href="/shop" className="text-ice hover:underline">
                Till shoppen
              </Link>
              .
            </p>
          ) : (
            <ul className="mt-4 grid gap-3">
              {orders.map((o) => (
                <li key={o.publicToken}>
                  <Link
                    href={`/order/${o.publicToken}`}
                    className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 transition-colors hover:border-ice/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
                  >
                    <span>
                      <span className="block font-mono text-base text-ice-50">
                        Order {o.externalRef ?? `#${o.number}`}
                      </span>
                      <span className="mt-0.5 block text-sm text-ice-50/55">
                        {dateFmt.format(o.paidAt ?? o.createdAt)}
                      </span>
                    </span>
                    <span className="flex items-center gap-5">
                      <span className="rounded-full border border-white/15 px-3 py-1 text-xs uppercase tracking-[0.15em] text-ice-50/80">
                        {statusLabel(o)}
                      </span>
                      <span className="text-right">
                        <span className="block font-mono text-base text-ice-50">
                          {formatOre(o.totalOre)}
                        </span>
                        {o.refundedOre > 0 ? (
                          <span className="block text-xs text-ice-50/50">
                            varav {formatOre(o.refundedOre)} återbetalt
                          </span>
                        ) : null}
                      </span>
                      <span aria-hidden="true" className="text-ice">
                        →
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="konto-klubb" className="mt-12">
          <h2 id="konto-klubb" className="font-display text-sm uppercase tracking-[0.25em] text-ice">
            IC3 Klubb
          </h2>
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <p className="text-base leading-relaxed text-ice-50/75">
              {member
                ? "Du är med. Du får köplänken till varje drop 24 timmar före alla andra, via mejl."
                : "Du är inte med just nu. Medlemmar får köplänken till varje drop 24 timmar före alla andra, via mejl. Gratis — lämna när du vill."}
            </p>
            <div className="mt-4">
              <ClubForm action={setClubAction} member={member} />
            </div>
          </div>
        </section>

        <section aria-labelledby="konto-uppgifter" className="mt-12">
          <h2
            id="konto-uppgifter"
            className="font-display text-sm uppercase tracking-[0.25em] text-ice"
          >
            Dina uppgifter
          </h2>
          <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <ProfileForm
              action={saveProfileAction}
              firstName={customer.firstName ?? ""}
              lastName={customer.lastName ?? ""}
              phone={customer.phone ?? ""}
            />
            <p className="mt-6 border-t border-white/10 pt-5 text-sm leading-relaxed text-ice-50/50">
              E-postadressen är din inloggning och går inte att byta här. Vill du byta adress eller
              få dina uppgifter raderade?{" "}
              <Link href="/kontakt" className="text-ice hover:underline">
                Hör av dig
              </Link>
              .
            </p>
          </div>
        </section>

        <form action={logoutEverywhereAction} className="mt-10">
          <button type="submit" className={linkBtn}>
            Logga ut från alla enheter
          </button>
        </form>
      </div>
    </div>
  );
}
