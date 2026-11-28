"use client";

import { useState } from "react";

import { Field } from "@/components/checkout/fields";

type Status = "idle" | "loading" | "error" | "sent";

/** Order number + e-mail → the order link is mailed to that address. */
export function LookupForm() {
  const [orderNumber, setOrderNumber] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === "loading") return;
    setStatus("loading");
    setMessage(null);
    try {
      const res = await fetch("/api/shop/order-lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber, email }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        error?: string;
      } | null;
      if (res.ok && json?.ok) {
        setStatus("sent");
        setMessage(json.message ?? "Vi har skickat länken till din e-post.");
        return;
      }
      setStatus("error");
      setMessage(json?.error ?? "Något gick fel. Försök igen om en stund.");
    } catch {
      setStatus("error");
      setMessage("Ingen kontakt med servern. Kontrollera uppkopplingen och försök igen.");
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-8 grid gap-4" aria-label="Spåra order" noValidate>
      <Field
        id="lookup-order"
        label="Ordernummer"
        hint="Står i ämnesraden på din orderbekräftelse, t.ex. 1107."
        name="orderNumber"
        inputMode="numeric"
        autoComplete="off"
        placeholder="1107"
        required
        value={orderNumber}
        onChange={(e) => setOrderNumber(e.target.value)}
      />
      <Field
        id="lookup-email"
        label="E-post"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="din@mail.se"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <div aria-live="polite" className="min-h-[1.5rem]">
        {message ? (
          <p
            role={status === "sent" ? "status" : "alert"}
            className={
              status === "sent"
                ? "text-sm leading-relaxed text-ice"
                : "text-sm leading-relaxed text-ember"
            }
          >
            {message}
          </p>
        ) : null}
      </div>
      <button
        type="submit"
        disabled={status === "loading" || !orderNumber.trim() || !email.trim()}
        className="btn btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
      >
        {status === "loading" ? "Skickar…" : "Mejla mig länken"}
      </button>
    </form>
  );
}
