"use client";

import Image from "next/image";
import { useState } from "react";

import { cx } from "@/lib/format";
import type { ShopQuote } from "@/lib/types";
import { formatOre } from "@/server/money";

/** Server-side cap per line (MAX_QTY_PER_LINE in the order logic). */
const MAX_PER_LINE = 10;

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";

/**
 * The order summary. Everything shown here — names, prices, totals — comes
 * from the server's quote, i.e. it is what the customer will be charged.
 * Collapsible on phones, always open (and sticky) on desktop.
 */
export function Summary({
  quote,
  busy,
  onQuantity,
}: {
  quote: ShopQuote | null;
  busy: boolean;
  onQuantity: (variantId: string, quantity: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const itemCount = quote?.lines.reduce((n, l) => n + l.quantity, 0) ?? 0;

  return (
    <aside
      aria-label="Ordersammanfattning"
      className="rounded-2xl border border-white/10 bg-white/[0.03] lg:sticky lg:top-8"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="co-summary"
        className={cx(
          "flex w-full items-center justify-between gap-4 rounded-2xl px-5 py-4 text-left lg:hidden",
          focusRing,
        )}
      >
        <span className="font-display text-sm uppercase tracking-[0.2em] text-ice">
          {open ? "Dölj" : "Visa"} ordersammanfattning
          <span className="ml-2 text-ice-50/50">({itemCount} st)</span>
        </span>
        <span className="font-mono text-base text-ice-50">
          {quote ? formatOre(quote.totals.totalOre) : "—"}
        </span>
      </button>

      <div
        id="co-summary"
        aria-busy={busy}
        className={cx(
          open ? "block" : "hidden",
          "border-t border-white/10 px-5 pb-6 pt-5 lg:block lg:border-t-0 lg:pt-6",
        )}
      >
        <h2 className="hidden font-display text-xl uppercase tracking-[0.18em] text-ice-50 lg:block">
          Din order
        </h2>

        {!quote ? (
          <SummarySkeleton />
        ) : (
          <div className={cx("transition-opacity", busy ? "opacity-60" : "opacity-100")}>
            <ul className="flex flex-col gap-5 lg:mt-5">
              {quote.lines.map((line) => {
                const max = Math.min(line.available, MAX_PER_LINE);
                return (
                  <li key={line.variantId} className="flex gap-4">
                    <div className="relative h-20 w-16 flex-none overflow-hidden rounded-md bg-white/5">
                      {line.imageUrl ? (
                        <Image
                          src={line.imageUrl}
                          alt=""
                          fill
                          sizes="64px"
                          className="object-cover"
                        />
                      ) : null}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-display text-base uppercase leading-tight tracking-[0.06em] text-ice-50">
                            {line.title}
                          </p>
                          <p className="mt-0.5 text-xs uppercase tracking-[0.2em] text-ice-50/50">
                            {line.variantTitle}
                          </p>
                        </div>
                        <p className="flex-none font-mono text-sm text-ice-50">
                          {formatOre(line.lineTotalOre)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="inline-flex items-center rounded-full border border-white/10">
                          <button
                            type="button"
                            onClick={() => onQuantity(line.variantId, line.quantity - 1)}
                            aria-label={
                              line.quantity === 1
                                ? `Ta bort ${line.title}`
                                : `Minska antal ${line.title}`
                            }
                            className={cx(
                              "h-9 w-9 rounded-full text-ice-50/70 hover:text-ice",
                              focusRing,
                            )}
                          >
                            −
                          </button>
                          <span
                            className="w-7 text-center font-mono text-sm text-ice-50"
                            aria-live="polite"
                            aria-label={`Antal: ${line.quantity}`}
                          >
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => onQuantity(line.variantId, line.quantity + 1)}
                            disabled={line.quantity >= max}
                            aria-label={`Öka antal ${line.title}`}
                            className={cx(
                              "h-9 w-9 rounded-full text-ice-50/70 hover:text-ice disabled:cursor-not-allowed disabled:text-ice-50/20",
                              focusRing,
                            )}
                          >
                            +
                          </button>
                        </div>
                        {line.quantity >= line.available && line.available < MAX_PER_LINE ? (
                          <span className="text-xs text-ice-50/45">
                            Sista i lager
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            <dl className="mt-6 grid gap-2 border-t border-white/10 pt-5 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-ice-50/60">Delsumma</dt>
                <dd className="font-mono text-ice-50">{formatOre(quote.totals.subtotalOre)}</dd>
              </div>
              {quote.totals.discountOre > 0 ? (
                <div className="flex justify-between gap-4">
                  <dt className="text-ice-50/60">
                    Rabatt{quote.discount?.applied ? ` (${quote.discount.code})` : ""}
                  </dt>
                  <dd className="font-mono text-ice">−{formatOre(quote.totals.discountOre)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4">
                <dt className="text-ice-50/60">Frakt</dt>
                <dd className="font-mono text-ice-50">
                  {quote.totals.shippingOre > 0
                    ? formatOre(quote.totals.shippingOre)
                    : "Fri frakt"}
                </dd>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-white/10 pt-4">
                <dt className="font-display text-base uppercase tracking-[0.2em] text-ice-50">
                  Totalt
                </dt>
                <dd className="font-mono text-xl text-ice-50">
                  {formatOre(quote.totals.totalOre)}
                </dd>
              </div>
              {quote.vatRegistered && quote.totals.vatOre > 0 ? (
                <div className="flex justify-between gap-4 text-xs text-ice-50/45">
                  <dt>varav moms</dt>
                  <dd className="font-mono">{formatOre(quote.totals.vatOre)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        )}
      </div>
    </aside>
  );
}

function SummarySkeleton() {
  return (
    <div className="lg:mt-5" aria-hidden="true">
      <div className="flex gap-4">
        <div className="h-20 w-16 flex-none animate-pulse rounded-md bg-white/5" />
        <div className="flex flex-1 flex-col gap-3 pt-1">
          <div className="h-4 w-3/4 animate-pulse rounded bg-white/5" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-white/5" />
          <div className="h-9 w-28 animate-pulse rounded-full bg-white/5" />
        </div>
      </div>
      <div className="mt-6 grid gap-3 border-t border-white/10 pt-5">
        <div className="h-4 animate-pulse rounded bg-white/5" />
        <div className="h-4 animate-pulse rounded bg-white/5" />
        <div className="mt-2 h-7 animate-pulse rounded bg-white/5" />
      </div>
    </div>
  );
}
