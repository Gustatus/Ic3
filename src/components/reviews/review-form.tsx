"use client";

import { useState } from "react";

import { cx } from "@/lib/format";

import { STAR_PATH } from "./stars";

const LABELS = ["", "Dålig", "Sådär", "Okej", "Bra", "Riktigt bra"];

const inputClasses =
  "mt-2 w-full rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-base text-ice-50 transition-colors focus:border-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";
const labelClasses =
  "flex items-baseline justify-between text-[0.7rem] uppercase tracking-[0.25em] text-ice-50/60";

/**
 * The review form behind the link in the review-request mail. The stars are
 * real radio buttons, so they work with a keyboard (arrow keys) and are read
 * out as "4 av 5 — Bra" by a screen reader.
 */
export function ReviewForm({
  token,
  productTitle,
  defaultName,
}: {
  token: string;
  productTitle: string;
  defaultName: string;
}) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [displayName, setDisplayName] = useState(defaultName);
  const [status, setStatus] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) {
      setError("Välj ett betyg — en till fem stjärnor.");
      document.getElementById("review-star-5")?.focus();
      return;
    }
    setStatus("sending");
    setError(null);
    try {
      const res = await fetch("/api/shop/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, rating, title, body, displayName }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? "Kunde inte spara omdömet just nu.");
      setStatus("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Något gick fel, försök igen.");
      setStatus("idle");
    }
  }

  if (status === "done") {
    return (
      <div role="status" className="mt-8 rounded-2xl border border-ice/30 bg-ice/[0.06] p-8">
        <h2 className="display-heading text-3xl text-ice-50">Tack.</h2>
        <p className="mt-3 text-base leading-relaxed text-ice-50/75">
          Vi har fått ditt omdöme om {productTitle}. Det visas på produktsidan när
          vi har läst igenom det.
        </p>
      </div>
    );
  }

  const shown = hover || rating;

  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 grid gap-6">
      <fieldset>
        <legend className={labelClasses}>Betyg</legend>
        <div
          className="mt-3 flex items-center gap-1"
          onMouseLeave={() => setHover(0)}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <label
              key={n}
              htmlFor={`review-star-${n}`}
              onMouseEnter={() => setHover(n)}
              className="cursor-pointer rounded-md p-1 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ice"
            >
              <input
                id={`review-star-${n}`}
                type="radio"
                name="rating"
                value={n}
                checked={rating === n}
                onChange={() => {
                  setRating(n);
                  setError(null);
                }}
                className="sr-only"
              />
              <svg
                width="36"
                height="36"
                viewBox="0 0 24 24"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
                className={cx(
                  "transition-colors",
                  n <= shown ? "fill-ice text-ice" : "fill-transparent text-ice-50/30",
                )}
              >
                <path d={STAR_PATH} />
              </svg>
              <span className="sr-only">
                {n} av 5 — {LABELS[n]}
              </span>
            </label>
          ))}
          <span className="ml-3 min-w-[6rem] text-sm text-ice-50/60" aria-hidden="true">
            {LABELS[shown]}
          </span>
        </div>
      </fieldset>

      <div>
        <label htmlFor="review-title" className={labelClasses}>
          <span>Rubrik</span>
          <span className="normal-case tracking-normal text-ice-50/35">valfritt</span>
        </label>
        <input
          id="review-title"
          type="text"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputClasses}
        />
      </div>

      <div>
        <label htmlFor="review-body" className={labelClasses}>
          <span>Vad tycker du?</span>
          <span className="normal-case tracking-normal text-ice-50/35">valfritt</span>
        </label>
        <textarea
          id="review-body"
          rows={5}
          maxLength={2000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          aria-describedby="review-body-hint"
          className={cx(inputClasses, "resize-y")}
        />
        <p id="review-body-hint" className="mt-1.5 text-xs text-ice-50/45">
          Passform, kvalitet, leverans — det som hade hjälpt dig innan du köpte.
        </p>
      </div>

      <div>
        <label htmlFor="review-name" className={labelClasses}>
          <span>Namn som visas</span>
        </label>
        <input
          id="review-name"
          type="text"
          maxLength={40}
          autoComplete="given-name"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          aria-describedby="review-name-hint"
          className={inputClasses}
        />
        <p id="review-name-hint" className="mt-1.5 text-xs text-ice-50/45">
          Visas bredvid omdömet, tillsammans med märkningen &quot;Verifierat köp&quot;.
          Förnamn räcker.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-ember/40 bg-ember/10 px-4 py-3 text-sm text-ice-50/90">
          {error}
        </p>
      ) : null}

      <div>
        <button
          type="submit"
          disabled={status === "sending"}
          aria-busy={status === "sending"}
          className="btn btn-primary disabled:cursor-wait disabled:opacity-60"
        >
          {status === "sending" ? "Skickar…" : "Skicka omdöme"}
        </button>
        <p className="mt-4 text-xs leading-relaxed text-ice-50/45">
          Omdömet publiceras på produktsidan efter att vi har läst igenom det.
        </p>
      </div>
    </form>
  );
}
