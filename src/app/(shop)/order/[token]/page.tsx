import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { loadOrderWithSync } from "@/app/api/shop/_lib/order-sync";
import { OrderProgress } from "@/components/order/order-progress";
import { PendingOrder } from "@/components/order/pending-order";
import { PurchaseTracker } from "@/components/order/purchase-tracker";
import { siteConfig } from "@/lib/site";
import { isDbConfigured } from "@/server/db/client";
import { isEmailConfigured } from "@/server/email/send";
import { formatOre } from "@/server/money";

export const metadata: Metadata = {
  title: "Din order",
  robots: { index: false, follow: false },
};

// Always the live state of the order — never a cached copy.
export const dynamic = "force-dynamic";
// Checking with the payment provider can take a few seconds.
export const maxDuration = 30;

type PageProps = { params: { token: string } };

const PAYMENT_LABELS: Record<string, string> = {
  swish: "Swish",
  card: "Kort",
  creditcard: "Kort",
  klarna: "Klarna",
  applepay: "Apple Pay",
  googlepay: "Google Pay",
};

const FULFILLMENT_TEXT: Record<string, string> = {
  unfulfilled:
    "Vi plockar din order. Du får ett mejl med spårningsnummer så fort fraktsedeln är klar.",
  label_created:
    "Fraktsedeln är klar och ordern packas. Den lämnas till PostNord inom 1–3 arbetsdagar.",
  shipped:
    "Paketet är på väg med PostNord. Leveransen tar normalt 2–4 arbetsdagar, och PostNord aviserar via sms.",
  delivered: "Paketet är levererat. Hoppas den sitter som den ska.",
  returned:
    "Paketet har kommit i retur till oss. Vi hör av oss — eller svara på ditt ordermejl så löser vi det.",
};

export default async function OrderPage({ params }: PageProps) {
  if (!isDbConfigured || !/^[A-Za-z0-9_-]{16,80}$/.test(params.token)) notFound();

  const loaded = await loadOrderWithSync(params.token).catch((err) => {
    console.error("[order] kunde inte läsa ordern", err);
    return null;
  });
  if (!loaded) notFound();

  const { order, items, shipment } = loaded.bundle;
  const paid =
    order.status === "paid" ||
    order.status === "partially_refunded" ||
    order.status === "refunded";

  /* ---- Waiting for payment --------------------------------------------- */

  if (order.status === "pending") {
    return (
      <Shell>
        <span className="chip">Order #{order.number}</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
          {loaded.paymentState &&
          ["failed", "cancelled", "expired"].includes(loaded.paymentState)
            ? "Betalningen gick inte igenom."
            : "Vi väntar på bekräftelse från din bank."}
        </h1>
        <PendingOrder token={order.publicToken} initialPaymentState={loaded.paymentState} />
        <p className="mt-8 text-sm leading-relaxed text-ice-50/50">
          Frågor? Skriv till{" "}
          <a href={`mailto:${siteConfig.email}`} className="text-ice underline">
            {siteConfig.email}
          </a>{" "}
          och uppge order #{order.number}.
        </p>
      </Shell>
    );
  }

  /* ---- Never completed ------------------------------------------------- */

  if (!paid) {
    return (
      <Shell>
        <span className="chip">Order #{order.number}</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
          Ordern slutfördes inte.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-ice-50/75">
          Betalningen gick aldrig igenom, så inget har dragits och ingenting
          skickas. Vill du ha den ändå? Lägg den i varukorgen och gå till kassan
          igen.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/kassa" className="btn btn-primary">
            Till kassan
          </Link>
          <Link href="/shop" className="btn btn-ghost">
            Till shoppen
          </Link>
        </div>
      </Shell>
    );
  }

  /* ---- Paid ------------------------------------------------------------ */

  const refunded = order.status === "refunded";
  const partlyRefunded = order.status === "partially_refunded";
  const heading = refunded ? "Ordern är återbetald." : `Tack, ${order.shipFirstName}.`;

  return (
    <Shell>
      <PurchaseTracker
        token={order.publicToken}
        orderNumber={order.number}
        totalOre={order.totalOre}
        vatOre={order.vatOre}
        shippingOre={order.shippingOre}
        items={items.map((i) => ({
          id: i.productHandle ?? i.sku ?? i.title,
          name: i.title,
          variant: i.variantTitle,
          priceOre: i.unitPriceOre,
          quantity: i.quantity,
        }))}
      />

      <span className="chip">Order #{order.number}</span>
      <h1 className="mt-6 display-heading text-5xl text-ice-50 md:text-7xl">{heading}</h1>

      {refunded ? (
        <p className="mt-5 max-w-xl text-base leading-relaxed text-ice-50/75">
          Vi har återbetalat {formatOre(order.refundedOre)} till samma betalsätt som
          du använde. Pengarna syns normalt inom 1–5 bankdagar.
        </p>
      ) : (
        <p className="mt-5 max-w-xl text-base leading-relaxed text-ice-50/75">
          Betalningen är klar.{" "}
          {isEmailConfigured() ? (
            <>
              En bekräftelse är skickad till{" "}
              <span className="text-ice-50">{order.email}</span>.
            </>
          ) : (
            // No mail service connected: do not promise a mail that never left.
            <>Spara den här sidan — den är ditt kvitto och visar var paketet är.</>
          )}
        </p>
      )}

      {partlyRefunded ? (
        <p
          role="status"
          className="mt-6 rounded-xl border border-ice/30 bg-ice/[0.06] px-4 py-3 text-sm leading-relaxed text-ice-50/85"
        >
          {formatOre(order.refundedOre)} av ordern är återbetalt till samma
          betalsätt som du använde.
        </p>
      ) : null}

      {!refunded ? (
        <section
          aria-label="Leveransstatus"
          className="mt-10 rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8"
        >
          <OrderProgress status={order.fulfillmentStatus} />
          <p className="mt-6 text-base leading-relaxed text-ice-50/80">
            {FULFILLMENT_TEXT[order.fulfillmentStatus]}
          </p>

          {shipment?.trackingNumber ? (
            <div className="mt-6 border-t border-white/10 pt-6">
              <p className="text-[0.7rem] uppercase tracking-[0.3em] text-ice">
                Spårningsnummer
              </p>
              <p className="mt-2 break-all font-mono text-xl tracking-wider text-ice-50 md:text-2xl">
                {shipment.trackingNumber}
              </p>
              {shipment.trackingUrl ? (
                <a
                  href={shipment.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary mt-5"
                >
                  Spåra paketet
                </a>
              ) : null}
              {order.fulfillmentStatus === "label_created" ||
              order.fulfillmentStatus === "unfulfilled" ? (
                <p className="mt-4 text-sm leading-relaxed text-ice-50/50">
                  Spårningen visar inget förrän paketet har lämnats in hos PostNord —
                  det kan dröja någon dag.
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="mt-8 grid gap-8 md:grid-cols-5">
        <section
          aria-label="Din beställning"
          className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:col-span-3 md:p-8"
        >
          <h2 className="font-display text-lg uppercase tracking-[0.2em] text-ice-50">
            Din beställning
          </h2>
          <ul className="mt-5 flex flex-col gap-5">
            {items.map((item) => (
              <li key={item.id} className="flex gap-4">
                <div className="relative h-20 w-16 flex-none overflow-hidden rounded-md bg-white/5">
                  {item.imageUrl ? (
                    <Image src={item.imageUrl} alt="" fill sizes="64px" className="object-cover" />
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display text-base uppercase leading-tight tracking-[0.06em] text-ice-50">
                      {item.title}
                    </p>
                    <p className="mt-1 text-xs uppercase tracking-[0.2em] text-ice-50/50">
                      {[item.variantTitle, `${item.quantity} st`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <p className="flex-none font-mono text-sm text-ice-50">
                    {formatOre(item.lineTotalOre)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <dl className="mt-6 grid gap-2 border-t border-white/10 pt-5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-ice-50/60">Delsumma</dt>
              <dd className="font-mono text-ice-50">{formatOre(order.subtotalOre)}</dd>
            </div>
            {order.discountOre > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-ice-50/60">
                  Rabatt{order.discountCode ? ` (${order.discountCode})` : ""}
                </dt>
                <dd className="font-mono text-ice">−{formatOre(order.discountOre)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt className="text-ice-50/60">Frakt</dt>
              <dd className="font-mono text-ice-50">
                {order.shippingOre > 0 ? formatOre(order.shippingOre) : "Fri frakt"}
              </dd>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-white/10 pt-4">
              <dt className="font-display text-base uppercase tracking-[0.2em] text-ice-50">
                Totalt
              </dt>
              <dd className="font-mono text-xl text-ice-50">{formatOre(order.totalOre)}</dd>
            </div>
            {order.vatOre > 0 ? (
              <div className="flex justify-between gap-4 text-xs text-ice-50/45">
                <dt>varav moms</dt>
                <dd className="font-mono">{formatOre(order.vatOre)}</dd>
              </div>
            ) : null}
            {order.refundedOre > 0 ? (
              <div className="flex justify-between gap-4 text-sm text-ice">
                <dt>Återbetalt</dt>
                <dd className="font-mono">−{formatOre(order.refundedOre)}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <div className="grid content-start gap-8 md:col-span-2">
          <section
            aria-label="Leverans"
            className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8"
          >
            <h2 className="font-display text-lg uppercase tracking-[0.2em] text-ice-50">
              Levereras till
            </h2>
            <address className="mt-4 text-sm not-italic leading-relaxed text-ice-50/80">
              {order.shipFirstName} {order.shipLastName}
              <br />
              {order.shipAddress1}
              {order.shipAddress2 ? (
                <>
                  <br />
                  {order.shipAddress2}
                </>
              ) : null}
              <br />
              {order.shipPostalCode} {order.shipCity}
            </address>
            <p className="mt-4 text-xs leading-relaxed text-ice-50/50">{order.shippingLabel}</p>
            {order.paymentMethod ? (
              <p className="mt-4 border-t border-white/10 pt-4 text-sm text-ice-50/70">
                Betalsätt:{" "}
                <span className="text-ice-50">
                  {PAYMENT_LABELS[order.paymentMethod.toLowerCase()] ?? order.paymentMethod}
                </span>
              </p>
            ) : null}
          </section>

          <section
            aria-label="Bra att veta"
            className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8"
          >
            <h2 className="font-display text-lg uppercase tracking-[0.2em] text-ice-50">
              Bra att veta
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-ice-50/70">
              Du har 14 dagars ångerrätt från den dag du tar emot varan. Läs mer i
              våra{" "}
              <Link href="/legal/villkor" className="text-ice underline">
                köpvillkor
              </Link>
              .
            </p>
            <p className="mt-3 text-sm leading-relaxed text-ice-50/70">
              Frågor om ordern? Skriv till{" "}
              <a href={`mailto:${siteConfig.email}`} className="text-ice underline">
                {siteConfig.email}
              </a>{" "}
              och uppge order #{order.number}.
            </p>
          </section>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-4xl px-6 md:px-10">{children}</div>
    </div>
  );
}
