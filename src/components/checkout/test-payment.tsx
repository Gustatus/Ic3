"use client";

import { useState } from "react";

type Outcome = "paid" | "failed" | "cancelled";

/**
 * Stand-in for the payment provider's page when the shop runs on the local
 * payment simulator. Each button reports that outcome to the shop exactly the
 * way a real provider would, so the whole order flow can be tried without
 * moving money.
 */
export function TestPayment({
  paymentRef,
  token,
}: {
  paymentRef: string;
  token: string;
}) {
  const [pending, setPending] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function settle(outcome: Outcome) {
    setPending(outcome);
    setError(null);
    try {
      const res = await fetch("/api/dev/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: paymentRef, outcome }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        redirect?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? `Testbetalningen kunde inte registreras (${res.status}).`);
      }
      const fallback =
        outcome === "cancelled" ? "/kassa?avbruten=1" : `/order/${encodeURIComponent(token)}`;
      window.location.assign(data.redirect ?? fallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Något gick fel.");
      setPending(null);
    }
  }

  const busy = pending !== null;
  return (
    <div className="mt-8 grid gap-3">
      <button
        type="button"
        onClick={() => settle("paid")}
        disabled={busy}
        className="btn btn-primary w-full disabled:opacity-60"
      >
        {pending === "paid" ? "Registrerar…" : "Godkänn betalningen"}
      </button>
      <button
        type="button"
        onClick={() => settle("failed")}
        disabled={busy}
        className="btn btn-ghost w-full disabled:opacity-60"
      >
        {pending === "failed" ? "Registrerar…" : "Neka betalningen"}
      </button>
      <button
        type="button"
        onClick={() => settle("cancelled")}
        disabled={busy}
        className="btn btn-ghost w-full disabled:opacity-60"
      >
        {pending === "cancelled" ? "Registrerar…" : "Avbryt"}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-ember">
          {error}
        </p>
      ) : null}
    </div>
  );
}
