"use client";

import { useId, useState } from "react";

import { cx } from "@/lib/format";

type Status = "idle" | "submitting" | "ok" | "error";

type Props = {
  /** "klubb" taggar kunden som medlem och ger tidig access. */
  source?: "nyhetsbrev" | "klubb";
  label?: string;
  hint?: string;
  successMessage?: string;
  cta?: string;
  /** "lg" används på klubbsidan, "sm" i sidfoten. */
  size?: "sm" | "lg";
};

export function NewsletterForm({
  source = "nyhetsbrev",
  label = "Få nästa drop först",
  hint = "Inga spam-mail. Endast droppar, restocks och events.",
  successMessage = "Du är på listan. Varmare dagar väntar.",
  cta = "Anmäl",
  size = "sm",
}: Props = {}) {
  const id = useId();
  const [email, setEmail] = useState("");
  // Honeypot — dolt för besökare, ifyllt av bottar.
  const [company, setCompany] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const large = size === "lg";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email) return;
    setStatus("submitting");
    setMessage(null);
    try {
      const res = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, company, source }),
      });
      if (!res.ok) {
        // Servern skickar ett läsbart felmeddelande (ogiltig adress, för många
        // försök) — visa det istället för en generisk text.
        const json = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(json?.error ?? "Registrering misslyckades");
      }
      setStatus("ok");
      setMessage(successMessage);
      setEmail("");
    } catch (err) {
      setStatus("error");
      setMessage(
        err instanceof Error ? err.message : "Något gick fel, försök igen.",
      );
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-3"
      aria-label={
        source === "klubb" ? "Gå med i IC3 Klubb" : "Prenumerera på IC3 nyhetsbrev"
      }
    >
      <label
        htmlFor={`${id}-email`}
        className={cx(
          "display-heading text-ice",
          large ? "text-sm tracking-[0.32em]" : "text-xs tracking-[0.3em]",
        )}
      >
        {label}
      </label>
      <div
        aria-hidden="true"
        className="pointer-events-none h-0 w-0 overflow-hidden opacity-0"
      >
        <label htmlFor={`${id}-company`}>Företag (lämna tomt)</label>
        <input
          id={`${id}-company`}
          name="company"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
      </div>
      <div
        className={cx(
          "flex w-full overflow-hidden border border-white/10 bg-white/5 focus-within:border-ice",
          large ? "rounded-full sm:text-base" : "rounded-full",
        )}
      >
        <input
          id={`${id}-email`}
          type="email"
          required
          placeholder="din@mail.se"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={status === "submitting"}
          className={cx(
            "flex-1 bg-transparent text-ice-50 placeholder:text-ice-50/40 focus:outline-none",
            large ? "px-6 py-4 text-base" : "px-5 py-3 text-sm",
          )}
        />
        <button
          type="submit"
          disabled={status === "submitting"}
          className={cx(
            "bg-ice font-display uppercase text-ink transition hover:bg-ice-200 disabled:opacity-50",
            large
              ? "px-8 py-4 text-base tracking-[0.22em]"
              : "px-5 py-3 text-sm tracking-[0.2em]",
          )}
        >
          {status === "submitting" ? "Laddar…" : cta}
        </button>
      </div>
      {message ? (
        <p
          role="status"
          className={cx(
            large ? "text-sm" : "text-xs",
            status === "error" ? "text-ember" : "text-ice",
          )}
        >
          {message}
        </p>
      ) : (
        <p className={cx(large ? "text-sm" : "text-xs", "text-ice-50/40")}>
          {hint}
        </p>
      )}
    </form>
  );
}
