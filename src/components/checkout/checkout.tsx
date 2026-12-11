"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { trackEvent } from "@/components/analytics";
import { useCart } from "@/components/cart/cart-provider";
import type {
  ShopCheckoutIssue,
  ShopCheckoutNext,
  ShopOrderStatusResponse,
  ShopQuote,
} from "@/lib/types";
import { formatOre } from "@/server/money";
import { validateAddress } from "@/server/shipping/address";

import { Banner, Checkbox, Field, RadioCard, Section } from "./fields";
import {
  ATTEMPT_KEY,
  FORM_KEY,
  newCheckoutKey,
  readSession,
  removeSession,
  writeSession,
  type Attempt,
  type StoredForm,
} from "./storage";
import { Summary } from "./summary";

type Props = {
  /** The customer came back from a cancelled payment (?avbruten=1). */
  cancelled: boolean;
  contactEmail: string;
  /** "dev" = the local payment simulator; no real money moves. */
  provider: "mollie" | "dev" | "none";
  /** The logged-in customer (Mitt konto), used to fill in the form. */
  account?: CheckoutAccount | null;
};

export type CheckoutAccount = {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  address1: string;
  address2: string;
  postalCode: string;
  city: string;
};

type TextField =
  | "email"
  | "phone"
  | "firstName"
  | "lastName"
  | "address1"
  | "address2"
  | "postalCode"
  | "city";

type Errors = Partial<Record<TextField | "acceptTerms", string>>;

const EMPTY: StoredForm = {
  email: "",
  phone: "",
  firstName: "",
  lastName: "",
  address1: "",
  address2: "",
  postalCode: "",
  city: "",
  customerNote: "",
  marketingOptIn: false,
  createAccount: true,
  confirmNoHouseNumber: false,
  shippingMethod: null,
  paymentMethod: null,
  discountCode: null,
};

/** Order the fields appear in — the first one with an error gets focus. */
const FIELD_ORDER: (TextField | "acceptTerms")[] = [
  "email",
  "phone",
  "firstName",
  "lastName",
  "address1",
  "address2",
  "postalCode",
  "city",
  "acceptTerms",
];

const TERMS_ERROR = "Du behöver godkänna köpvillkoren för att slutföra köpet.";

type QuoteState = "loading" | "ready" | "closed" | "error";

function addressOf(form: StoredForm) {
  return {
    firstName: form.firstName,
    lastName: form.lastName,
    address1: form.address1,
    address2: form.address2,
    postalCode: form.postalCode,
    city: form.city,
    phone: form.phone,
    email: form.email,
  };
}

export function Checkout({ cancelled, contactEmail, provider, account = null }: Props) {
  const { lines, hydrated, updateQuantity, removeLine } = useCart();

  const [form, setForm] = useState<StoredForm>(EMPTY);
  const [formLoaded, setFormLoaded] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [touched, setTouched] = useState<Set<TextField>>(new Set());
  const [errors, setErrors] = useState<Errors>({});
  const [askNoNumber, setAskNoNumber] = useState(false);

  const [quote, setQuote] = useState<ShopQuote | null>(null);
  const [quoteState, setQuoteState] = useState<QuoteState>("loading");
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [closedMessage, setClosedMessage] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(cancelled);

  const beganCheckout = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  /* ---- Remembered details (this tab only) ------------------------------ */

  useEffect(() => {
    const stored = readSession<Partial<StoredForm>>(FORM_KEY);
    if (stored) {
      setForm({ ...EMPTY, ...stored });
      if (stored.confirmNoHouseNumber) setAskNoNumber(true);
    } else if (account) {
      // Logged in: start from the account's details and last delivery address.
      setForm({ ...EMPTY, ...account, createAccount: false });
    }
    setFormLoaded(true);
    // Runs once on load; `account` comes from the server and does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (formLoaded) writeSession(FORM_KEY, form);
  }, [form, formLoaded]);

  const set = useCallback(<K extends keyof StoredForm>(key: K, value: StoredForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  }, []);

  /* ---- Quote: the server prices the cart ------------------------------- */

  const linesKey = useMemo(
    () => lines.map((l) => `${l.variantId}:${l.quantity}`).join("|"),
    [lines],
  );
  const shippingChoice = form.shippingMethod;
  const discountChoice = form.discountCode ?? null;
  const [codeInput, setCodeInput] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated || !formLoaded) return;
    if (!lines.length) {
      setQuote(null);
      setQuoteState("ready");
      setQuoteBusy(false);
      return;
    }
    const controller = new AbortController();
    const sent = lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
    setQuoteBusy(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/shop/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lines: sent,
            shippingMethod: shippingChoice ?? undefined,
            discountCode: discountChoice ?? undefined,
          }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as
          | (ShopQuote & { error?: string })
          | null;
        if (controller.signal.aborted) return;

        if (res.status === 503) {
          setClosedMessage(data?.error ?? null);
          setQuoteState("closed");
          return;
        }
        if (!res.ok || !data || !Array.isArray(data.lines)) {
          setQuoteState((prev) => (prev === "ready" ? "ready" : "error"));
          setFormError(data?.error ?? "Kunde inte räkna om korgen just nu. Försök igen om en stund.");
          return;
        }

        setQuote(data);
        setQuoteState("ready");
        if (data.discount && !data.discount.applied) {
          // Keep the reason on screen, but stop sending a code that does not
          // apply with every re-pricing of the cart.
          setCodeError(data.discount.message);
          set("discountCode", null);
        } else if (data.discount?.applied) {
          setCodeError(null);
        }
        if (data.notices.length) {
          setNotices((prev) => [...new Set([...prev, ...data.notices])]);
        }
        // The server may have removed a line or lowered a quantity (sold out,
        // no longer sold). Write that back so cart and checkout agree.
        const priced = new Map(data.lines.map((l) => [l.variantId, l.quantity]));
        for (const line of sent) {
          const quantity = priced.get(line.variantId);
          if (quantity === undefined) removeLine(line.variantId);
          else if (quantity !== line.quantity) updateQuantity(line.variantId, quantity);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setQuoteState((prev) => (prev === "ready" ? "ready" : "error"));
        setFormError("Ingen kontakt med kassan. Kontrollera uppkopplingen och försök igen.");
      } finally {
        if (!controller.signal.aborted) setQuoteBusy(false);
      }
    }, 200);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // `lines` is represented by linesKey; the functions are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, formLoaded, linesKey, shippingChoice, discountChoice, quoteNonce]);

  // begin_checkout — once, when the first priced cart is known.
  useEffect(() => {
    if (!quote || !quote.lines.length || beganCheckout.current) return;
    beganCheckout.current = true;
    trackEvent("begin_checkout", {
      currency: "SEK",
      value: quote.totals.subtotalOre / 100,
      items: quote.lines.map((l) => ({
        item_id: l.productHandle,
        item_name: l.title,
        item_variant: l.variantTitle,
        price: l.unitPriceOre / 100,
        quantity: l.quantity,
      })),
    });
  }, [quote]);

  const paymentMethods = quote?.paymentMethods ?? [];
  const paymentMethod =
    paymentMethods.find((m) => m.id === form.paymentMethod)?.id ??
    paymentMethods[0]?.id ??
    null;

  /* ---- Validation ------------------------------------------------------ */

  const validate = useCallback((current: StoredForm): { errors: Errors; soft: boolean } => {
    const issues = validateAddress(addressOf(current), {
      allowNoHouseNumber: current.confirmNoHouseNumber,
    });
    const found: Errors = {};
    let soft = false;
    for (const issue of issues) {
      if (issue.code === "missing_house_number") soft = true;
      const field = issue.field as TextField;
      if (!found[field]) found[field] = issue.message;
    }
    return { errors: found, soft };
  }, []);

  function onBlur(field: TextField) {
    const nextTouched = new Set(touched).add(field);
    setTouched(nextTouched);
    const result = validate(form);
    if (result.soft && nextTouched.has("address1")) setAskNoNumber(true);
    setErrors((prev) => {
      const next: Errors = { acceptTerms: prev.acceptTerms };
      for (const f of nextTouched) if (result.errors[f]) next[f] = result.errors[f];
      if (!next.acceptTerms) delete next.acceptTerms;
      return next;
    });
  }

  function onChange(field: TextField, value: string) {
    set(field, value);
    // Clear the message as soon as the customer starts fixing the field.
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  function focusFirst(found: Errors) {
    const first = FIELD_ORDER.find((f) => found[f]);
    if (!first) return;
    const el = document.getElementById(`co-${first}`);
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function showFormError(message: string) {
    setFormError(message);
    window.requestAnimationFrame(() =>
      errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  }

  /* ---- Submit ---------------------------------------------------------- */

  async function send(isSecondTry: boolean): Promise<void> {
    if (!quote) return;
    const core = {
      lines: quote.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
      email: form.email,
      phone: form.phone,
      firstName: form.firstName,
      lastName: form.lastName,
      address1: form.address1,
      address2: form.address2,
      postalCode: form.postalCode,
      city: form.city,
      shippingMethod: quote.shippingMethod ?? "",
      marketingOptIn: form.marketingOptIn,
      createAccount: !account && form.createAccount !== false,
      confirmNoHouseNumber: form.confirmNoHouseNumber,
      customerNote: form.customerNote,
      // Part of the signature: a changed code must make a new order, never
      // return the earlier one at its old price.
      ...(quote.discount?.applied ? { discountCode: quote.discount.code } : {}),
    };
    const signature = JSON.stringify(core);

    // Same cart + same details → same key → the server returns the same
    // order (a double click or a retry cannot create two). Anything changed
    // → new key, and the earlier unpaid order is named so its stock is freed.
    const previous = readSession<Attempt>(ATTEMPT_KEY);
    const attempt: Attempt =
      previous && previous.signature === signature
        ? previous
        : {
            key: newCheckoutKey(),
            signature,
            orderToken: null,
            supersedes: previous?.orderToken ?? previous?.supersedes ?? null,
          };
    writeSession(ATTEMPT_KEY, attempt);

    let res: Response;
    try {
      res = await fetch("/api/shop/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...core,
          checkoutKey: attempt.key,
          acceptTerms: true,
          ...(attempt.supersedes ? { supersedes: attempt.supersedes } : {}),
          ...(paymentMethod ? { paymentMethod } : {}),
        }),
      });
    } catch {
      setSubmitting(false);
      showFormError("Ingen kontakt med kassan. Inget har dragits — försök igen.");
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      next?: ShopCheckoutNext;
      orderToken?: string;
      error?: string;
      code?: string;
      issues?: ShopCheckoutIssue[];
    } | null;

    if (res.ok && data?.next?.url && data.orderToken) {
      writeSession(ATTEMPT_KEY, { ...attempt, orderToken: data.orderToken });
      if (data.next.kind === "done" && !isSecondTry) {
        // This exact checkout was already settled. If its order expired
        // unpaid, start a fresh one instead of showing a dead order page.
        const status = (await fetch(`/api/shop/orders/${data.orderToken}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)) as ShopOrderStatusResponse | null;
        if (status?.status === "cancelled") {
          removeSession(ATTEMPT_KEY);
          return send(true);
        }
      }
      // Keep the button in its "working" state until the browser has left.
      window.location.assign(data.next.url);
      return;
    }

    setSubmitting(false);
    if (res.status === 503) {
      setClosedMessage(data?.error ?? null);
      setQuoteState("closed");
      return;
    }
    if (data?.issues?.length) {
      const found: Errors = {};
      for (const issue of data.issues) {
        if (issue.code === "missing_house_number") setAskNoNumber(true);
        const field = issue.field as TextField;
        if (!found[field]) found[field] = issue.message;
      }
      setErrors(found);
      focusFirst(found);
      return;
    }
    if (res.status === 409) {
      // Stock changed under the customer — re-price so the cart shows it.
      setQuoteNonce((n) => n + 1);
    }
    if (data?.code === "discount") {
      // The code stopped applying between the preview and the order (used
      // up, expired). Take it off and show the real price before they pay.
      set("discountCode", null);
      setCodeError(data.error ?? null);
    }
    showFormError(
      data?.error ?? "Betalningen kunde inte startas just nu. Inget har dragits — försök igen.",
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || quoteBusy || !quote || !quote.lines.length) return;
    setFormError(null);

    const result = validate(form);
    const found: Errors = { ...result.errors };
    if (result.soft) setAskNoNumber(true);
    if (!acceptTerms) found.acceptTerms = TERMS_ERROR;
    setTouched(new Set(FIELD_ORDER.filter((f): f is TextField => f !== "acceptTerms")));
    setErrors(found);
    if (Object.keys(found).length) {
      focusFirst(found);
      return;
    }

    setSubmitting(true);
    trackEvent("add_payment_info", {
      currency: "SEK",
      value: quote.totals.totalOre / 100,
      payment_type: paymentMethod ?? "valjs_i_nasta_steg",
    });
    await send(false);
  }

  /* ---- States that replace the form ------------------------------------ */

  if (!hydrated || !formLoaded || (quoteState === "loading" && lines.length > 0)) {
    return <CheckoutShell><LoadingState /></CheckoutShell>;
  }

  if (quoteState === "closed") {
    return (
      <CheckoutShell>
        <Notice title="Kassan är tillfälligt stängd">
          <p>
            {closedMessage ??
              "Vi kan inte ta emot beställningar just nu. Din varukorg ligger kvar."}
          </p>
          <p className="mt-3">
            Skriv till{" "}
            <a href={`mailto:${contactEmail}`} className="text-ice underline">
              {contactEmail}
            </a>{" "}
            så hjälper vi dig.
          </p>
        </Notice>
      </CheckoutShell>
    );
  }

  if (!lines.length || (quote && !quote.lines.length)) {
    return (
      <CheckoutShell>
        {notices.length ? (
          <div className="mx-auto mb-6 max-w-xl">
            <Banner>{notices.join(" ")}</Banner>
          </div>
        ) : null}
        <Notice title="Korgen är tom">
          <p>Det finns inget att betala för ännu.</p>
          <Link href="/shop" className="btn btn-primary mt-6">
            Till shoppen
          </Link>
        </Notice>
      </CheckoutShell>
    );
  }

  if (quoteState === "error" || !quote) {
    return (
      <CheckoutShell>
        <Notice title="Kassan svarar inte">
          <p>{formError ?? "Något gick fel när korgen skulle räknas om."}</p>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setQuoteState("loading");
              setQuoteNonce((n) => n + 1);
            }}
            className="btn btn-primary mt-6"
          >
            Försök igen
          </button>
        </Notice>
      </CheckoutShell>
    );
  }

  /* ---- The checkout ---------------------------------------------------- */

  const total = formatOre(quote.totals.totalOre);

  return (
    <CheckoutShell>
      <h1 className="display-heading text-4xl text-ice-50 md:text-5xl">Kassa</h1>

      <div className="mt-6 grid gap-3">
        {showCancelled ? (
          <Banner onDismiss={() => setShowCancelled(false)}>
            Betalningen avbröts. Inget har dragits — dina uppgifter finns kvar, så du
            kan försöka igen när du vill.
          </Banner>
        ) : null}
        {notices.length ? (
          <Banner onDismiss={() => setNotices([])}>{notices.join(" ")}</Banner>
        ) : null}
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12">
        <div className="order-first lg:order-last">
          <Summary
            quote={quote}
            busy={quoteBusy}
            onQuantity={(variantId, quantity) => updateQuantity(variantId, quantity)}
          />
        </div>

        <form onSubmit={onSubmit} noValidate className="grid gap-8" aria-label="Kassa">
          <Section step="01" title="Kontakt">
            {account ? (
              <p className="text-sm text-ice-50/70">
                Inloggad som <span className="text-ice-50">{account.email}</span>. Ordern
                sparas på ditt konto.
              </p>
            ) : (
              <fieldset className="grid gap-2">
                <legend className="sr-only">Konto eller gäst</legend>
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-white/5 p-1">
                  {[
                    { value: true, label: "Skapa konto", note: "Se ordrar och spårning" },
                    { value: false, label: "Handla som gäst", note: "Inget konto" },
                  ].map((o) => {
                    const active = (form.createAccount !== false) === o.value;
                    return (
                      <button
                        key={o.label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => set("createAccount", o.value)}
                        className={`rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice ${
                          active ? "bg-ice text-ink" : "text-ice-50/80 hover:bg-white/5"
                        }`}
                      >
                        <span className="block text-sm font-semibold">{o.label}</span>
                        <span className={`block text-xs ${active ? "text-ink/70" : "text-ice-50/50"}`}>
                          {o.note}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-ice-50/60">
                  {form.createAccount !== false
                    ? "Inget lösenord — efter köpet får du en inloggningslänk till din e-post."
                    : "Du får orderbekräftelse och spårning på mejlen ändå."}{" "}
                  Har du redan ett konto?{" "}
                  <Link href="/konto/logga-in" className="text-ice underline">
                    Logga in
                  </Link>
                </p>
              </fieldset>
            )}
            <Field
              id="co-email"
              name="email"
              type="email"
              label="E-post"
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={form.email}
              onChange={(e) => onChange("email", e.target.value)}
              onBlur={() => onBlur("email")}
              error={errors.email}
              hint="Hit skickar vi orderbekräftelse och spårningsnummer."
            />
            <Field
              id="co-phone"
              name="tel"
              type="tel"
              label="Mobilnummer"
              autoComplete="tel"
              inputMode="tel"
              required
              placeholder="070-123 45 67"
              value={form.phone}
              onChange={(e) => onChange("phone", e.target.value)}
              onBlur={() => onBlur("phone")}
              error={errors.phone}
              hint="PostNord aviserar via sms när paketet är på väg."
            />
          </Section>

          <Section step="02" title="Leverans">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="co-firstName"
                name="given-name"
                label="Förnamn"
                autoComplete="given-name"
                required
                value={form.firstName}
                onChange={(e) => onChange("firstName", e.target.value)}
                onBlur={() => onBlur("firstName")}
                error={errors.firstName}
              />
              <Field
                id="co-lastName"
                name="family-name"
                label="Efternamn"
                autoComplete="family-name"
                required
                value={form.lastName}
                onChange={(e) => onChange("lastName", e.target.value)}
                onBlur={() => onBlur("lastName")}
                error={errors.lastName}
              />
            </div>
            <Field
              id="co-address1"
              name="address-line1"
              label="Gatuadress"
              autoComplete="address-line1"
              required
              placeholder="Storgatan 12"
              value={form.address1}
              onChange={(e) => onChange("address1", e.target.value)}
              onBlur={() => onBlur("address1")}
              error={errors.address1}
            />
            {askNoNumber ? (
              <Checkbox
                id="co-confirmNoHouseNumber"
                checked={form.confirmNoHouseNumber}
                onChange={(checked) => {
                  set("confirmNoHouseNumber", checked);
                  if (checked) setErrors((prev) => ({ ...prev, address1: undefined }));
                }}
              >
                Adressen stämmer utan husnummer.
              </Checkbox>
            ) : null}
            <Field
              id="co-address2"
              name="address-line2"
              label="c/o, lägenhet"
              optional
              autoComplete="address-line2"
              value={form.address2}
              onChange={(e) => onChange("address2", e.target.value)}
              onBlur={() => onBlur("address2")}
              error={errors.address2}
            />
            <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
              <Field
                id="co-postalCode"
                name="postal-code"
                label="Postnummer"
                autoComplete="postal-code"
                inputMode="numeric"
                required
                placeholder="123 45"
                value={form.postalCode}
                onChange={(e) => onChange("postalCode", e.target.value)}
                onBlur={() => onBlur("postalCode")}
                error={errors.postalCode}
              />
              <Field
                id="co-city"
                name="address-level2"
                label="Ort"
                autoComplete="address-level2"
                required
                value={form.city}
                onChange={(e) => onChange("city", e.target.value)}
                onBlur={() => onBlur("city")}
                error={errors.city}
              />
            </div>
            <p className="text-sm text-ice-50/55">
              <span className="text-ice-50/85">Sverige.</span> Vi skickar bara inom
              Sverige just nu.
            </p>
          </Section>

          <Section step="03" title="Leveranssätt">
            <fieldset className="grid gap-3">
              <legend className="sr-only">Välj leveranssätt</legend>
              {quote.shippingMethods.map((method) => (
                <RadioCard
                  key={method.code}
                  name="co-shipping"
                  value={method.code}
                  checked={quote.shippingMethod === method.code}
                  onChange={(code) => set("shippingMethod", code)}
                  title={method.label}
                  description={method.description}
                  trailing={
                    // Free either because the method costs nothing or because
                    // the order reached the free-shipping threshold.
                    method.priceOre === 0 ||
                    (quote.shippingMethod === method.code && quote.totals.shippingOre === 0)
                      ? "Fri frakt"
                      : formatOre(method.priceOre)
                  }
                />
              ))}
            </fieldset>
          </Section>

          <Section step="04" title="Betalning">
            <div className="mb-6">
              <label
                htmlFor="co-discount"
                className="block text-xs uppercase tracking-[0.2em] text-ice-50/60"
              >
                Rabattkod
              </label>
              {quote?.discount?.applied ? (
                <p className="mt-2 flex flex-wrap items-center gap-3 text-sm text-ice-50">
                  <span className="rounded-md border border-ice/40 bg-ice/10 px-3 py-1.5 font-mono tracking-wider">
                    {quote.discount.code}
                  </span>
                  <span className="text-ice-50/70">{quote.discount.label}</span>
                  <button
                    type="button"
                    onClick={() => {
                      set("discountCode", null);
                      setCodeInput("");
                    }}
                    className="text-ice underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
                  >
                    Ta bort
                  </button>
                </p>
              ) : (
                <>
                  <div className="mt-2 flex gap-3">
                    <input
                      id="co-discount"
                      name="discount"
                      value={codeInput}
                      onChange={(e) => {
                        setCodeInput(e.target.value.toUpperCase());
                        setCodeError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        // Enter here applies the code; it must not submit the order.
                        e.preventDefault();
                        if (codeInput.trim()) set("discountCode", codeInput.trim());
                      }}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={32}
                      aria-describedby="co-discount-msg"
                      className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/5 px-4 py-3 font-mono text-base uppercase tracking-wider text-ice-50 transition-colors focus:border-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
                    />
                    <button
                      type="button"
                      disabled={!codeInput.trim() || quoteBusy}
                      onClick={() => set("discountCode", codeInput.trim())}
                      className="rounded-lg border border-white/15 px-5 py-3 font-display text-sm uppercase tracking-[0.2em] text-ice-50 transition-colors hover:border-ice hover:text-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Använd
                    </button>
                  </div>
                  <p id="co-discount-msg" role="status" className="mt-2 min-h-5 text-sm text-ember">
                    {codeError ?? ""}
                  </p>
                </>
              )}
            </div>
            {paymentMethods.length ? (
              <fieldset className="grid gap-3">
                <legend className="sr-only">Välj betalsätt</legend>
                {paymentMethods.map((method) => (
                  <RadioCard
                    key={method.id}
                    name="co-payment"
                    value={method.id}
                    checked={paymentMethod === method.id}
                    onChange={(id) => set("paymentMethod", id)}
                    title={method.label}
                    description={method.description}
                    imageUrl={method.imageUrl}
                  />
                ))}
              </fieldset>
            ) : (
              <p className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-4 text-sm leading-relaxed text-ice-50/70">
                Du väljer betalsätt i nästa steg — Swish, kort eller Klarna.
              </p>
            )}
            <p className="text-xs leading-relaxed text-ice-50/45">
              {provider === "dev"
                ? "Testläge — ingen riktig betalning sker."
                : "När du klickar på Betala skickas du till vår betalpartner Mollie för att slutföra köpet. Vi ser aldrig dina kortuppgifter."}
            </p>
          </Section>

          <Section step="05" title="Något vi bör veta?">
            <div>
              <label
                htmlFor="co-customerNote"
                className="flex items-baseline justify-between text-[0.7rem] uppercase tracking-[0.25em] text-ice-50/60"
              >
                <span>Meddelande till oss</span>
                <span className="normal-case tracking-normal text-ice-50/35">valfritt</span>
              </label>
              <textarea
                id="co-customerNote"
                name="note"
                rows={3}
                maxLength={500}
                value={form.customerNote}
                onChange={(e) => set("customerNote", e.target.value)}
                className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-base text-ice-50 transition-colors focus:border-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
              />
            </div>
          </Section>

          <div className="grid gap-5 border-t border-white/10 pt-8">
            <Checkbox
              id="co-marketingOptIn"
              checked={form.marketingOptIn}
              onChange={(checked) => set("marketingOptIn", checked)}
            >
              <span className="text-ice-50">Gå med i IC3 Klubb.</span> Köplänken till
              varje drop 24 timmar före alla andra, via mejl. Gratis — avsluta när du
              vill.
            </Checkbox>
            <Checkbox
              id="co-acceptTerms"
              checked={acceptTerms}
              onChange={(checked) => {
                setAcceptTerms(checked);
                if (checked) setErrors((prev) => ({ ...prev, acceptTerms: undefined }));
              }}
              error={errors.acceptTerms}
            >
              Jag godkänner{" "}
              <Link
                href="/legal/villkor"
                target="_blank"
                rel="noopener"
                className="text-ice underline"
              >
                köpvillkoren
              </Link>{" "}
              och har läst{" "}
              <Link
                href="/legal/integritet"
                target="_blank"
                rel="noopener"
                className="text-ice underline"
              >
                integritetspolicyn
              </Link>
              .
            </Checkbox>

            <div ref={errorRef}>
              {formError ? <Banner tone="error">{formError}</Banner> : null}
            </div>

            <button
              type="submit"
              disabled={submitting || quoteBusy}
              aria-busy={submitting}
              className="btn btn-primary w-full py-4 text-lg disabled:cursor-wait disabled:opacity-60 disabled:hover:translate-y-0"
            >
              {submitting ? "Skickar dig till betalningen…" : `Betala ${total}`}
            </button>
            <p className="text-center text-xs leading-relaxed text-ice-50/50">
              Köpet är bindande när du betalar. 14 dagars ångerrätt från att du fått
              varan.
              <br />
              {provider === "dev"
                ? "Testläge — ingen riktig betalning sker."
                : "Säker betalning via Mollie · Swish · Kort · Klarna"}
            </p>
          </div>
        </form>
      </div>
    </CheckoutShell>
  );
}

function CheckoutShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-20 pt-8 sm:px-6 md:pt-12">
      {children}
    </div>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[50vh] max-w-xl flex-col items-center justify-center text-center">
      <h1 className="display-heading text-4xl text-ice-50 md:text-5xl">{title}</h1>
      <div className="mt-5 text-base leading-relaxed text-ice-50/70">{children}</div>
    </div>
  );
}

function LoadingState() {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Laddar kassan…</span>
      <div className="h-12 w-40 animate-pulse rounded bg-white/5" aria-hidden="true" />
      <div
        className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12"
        aria-hidden="true"
      >
        <div className="order-first h-16 animate-pulse rounded-2xl bg-white/5 lg:order-last lg:h-80" />
        <div className="grid gap-4">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-white/5" />
          ))}
        </div>
      </div>
    </div>
  );
}
