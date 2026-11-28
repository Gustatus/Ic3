"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import type {
  ShopCheckoutNext,
  ShopOrderStatusResponse,
  ShopPaymentState,
} from "@/lib/types";

const POLL_MS = 3000;
/** Two minutes of polling, then stop asking and say so calmly. */
const MAX_POLLS = 40;

const STOPPED: ShopPaymentState[] = ["failed", "cancelled", "expired"];
/** After this many unanswered polls, offer to reopen an unpaid payment. */
const OFFER_REOPEN_AFTER = 5;

type Phase = "waiting" | "stopped" | "timeout";

/**
 * Shown while an order waits for its payment. It asks the shop every few
 * seconds; the shop in turn asks the payment provider, so the page turns into
 * the "thank you" view the moment the money is confirmed — even if the
 * provider's own notification is late.
 */
export function PendingOrder({
  token,
  initialPaymentState,
}: {
  token: string;
  initialPaymentState: ShopPaymentState | null;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>(
    initialPaymentState && STOPPED.includes(initialPaymentState) ? "stopped" : "waiting",
  );
  const [round, setRound] = useState(0);
  // What the payment provider last said. "open" = the customer has not paid
  // yet; "in_progress" = the bank is working on it and must be left alone.
  const [paymentState, setPaymentState] = useState<ShopPaymentState | null>(
    initialPaymentState,
  );
  const [waited, setWaited] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const polls = useRef(0);

  useEffect(() => {
    if (phase !== "waiting") return;
    let cancelled = false;
    polls.current = 0;

    const tick = async () => {
      if (cancelled) return;
      polls.current += 1;
      try {
        const res = await fetch(`/api/shop/orders/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = (await res.json()) as ShopOrderStatusResponse;
          if (cancelled) return;
          if (data.status !== "pending") {
            // Paid (or closed) — let the server render the real page.
            router.refresh();
            return;
          }
          setPaymentState(data.paymentState);
          if (data.paymentState && STOPPED.includes(data.paymentState)) {
            setPhase("stopped");
            return;
          }
        }
      } catch {
        // A dropped request is not news — just ask again.
      }
      if (cancelled) return;
      if (polls.current >= OFFER_REOPEN_AFTER) setWaited(true);
      if (polls.current >= MAX_POLLS) {
        setPhase("timeout");
        return;
      }
      timer = window.setTimeout(tick, POLL_MS);
    };

    let timer = window.setTimeout(tick, POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, round, token, router]);

  const retry = useCallback(async () => {
    setRetrying(true);
    setError(null);
    try {
      const res = await fetch("/api/shop/checkout/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => null)) as {
        next?: ShopCheckoutNext;
        error?: string;
      } | null;
      if (!res.ok || !data?.next?.url) {
        throw new Error(
          data?.error ?? "Betalningen kunde inte startas just nu. Inget har dragits.",
        );
      }
      if (data.next.kind === "done") {
        // The order is no longer open (already paid, or its hold ran out).
        router.refresh();
        setRetrying(false);
        return;
      }
      window.location.assign(data.next.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Något gick fel.");
      setRetrying(false);
    }
  }, [token, router]);

  if (phase === "stopped") {
    return (
      <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8">
        <p className="text-base leading-relaxed text-ice-50/80">
          Betalningen slutfördes inte, och inget har dragits. Din order ligger kvar
          en stund — du kan försöka igen direkt.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={retry}
            disabled={retrying}
            aria-busy={retrying}
            className="btn btn-primary disabled:cursor-wait disabled:opacity-60"
          >
            {retrying ? "Öppnar betalningen…" : "Försök betala igen"}
          </button>
          <Link href="/kassa" className="btn btn-ghost">
            Ändra i kassan
          </Link>
        </div>
        {error ? (
          <p role="alert" className="mt-4 text-sm text-ember">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  // A new payment may only be opened while the old one is untouched. If the
  // bank is already processing it, opening another could charge twice.
  const canReopen = paymentState === "open";
  const reopen = canReopen ? (
    <div className="mt-6 border-t border-white/10 pt-6">
      <p className="text-sm leading-relaxed text-ice-50/60">
        Hann du inte betala, eller stängdes betalsidan?
      </p>
      <button
        type="button"
        onClick={retry}
        disabled={retrying}
        aria-busy={retrying}
        className="btn btn-ghost mt-4 disabled:cursor-wait disabled:opacity-60"
      >
        {retrying ? "Öppnar betalningen…" : "Öppna betalningen igen"}
      </button>
      {error ? (
        <p role="alert" className="mt-4 text-sm text-ember">
          {error}
        </p>
      ) : null}
    </div>
  ) : null;

  if (phase === "timeout") {
    return (
      <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8">
        <p role="status" className="text-base leading-relaxed text-ice-50/80">
          {canReopen
            ? "Vi har inte fått någon betalning för den här ordern ännu."
            : "Det tar lite längre tid än vanligt att få bekräftelsen. Du behöver inte vänta här — vi mejlar dig så fort betalningen är klar."}
        </p>
        <button
          type="button"
          onClick={() => {
            setPhase("waiting");
            setRound((n) => n + 1);
          }}
          className="btn btn-ghost mt-6"
        >
          Kolla igen
        </button>
        {reopen}
      </div>
    );
  }

  return (
    <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-6 md:p-8">
      <div role="status" aria-live="polite" className="flex items-center gap-4">
        <span className="flex flex-none items-center gap-1.5" aria-hidden="true">
          <span className="h-2 w-2 animate-pulse rounded-full bg-ice" />
          <span className="h-2 w-2 animate-pulse rounded-full bg-ice [animation-delay:120ms]" />
          <span className="h-2 w-2 animate-pulse rounded-full bg-ice [animation-delay:240ms]" />
        </span>
        <p className="text-base leading-relaxed text-ice-50/80">
          Det brukar ta några sekunder. Sidan uppdateras av sig själv — du behöver
          inte ladda om.
        </p>
      </div>
      {waited ? reopen : null}
    </div>
  );
}
