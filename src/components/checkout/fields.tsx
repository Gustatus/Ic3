"use client";

import type { InputHTMLAttributes, ReactNode } from "react";

import { cx } from "@/lib/format";

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";

export function Section({
  step,
  title,
  children,
}: {
  step: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-white/10 pt-8 first:border-t-0 first:pt-0">
      <h2 className="flex items-baseline gap-3 font-display text-xl uppercase tracking-[0.18em] text-ice-50">
        <span className="font-mono text-xs tracking-normal text-ice" aria-hidden="true">
          {step}
        </span>
        {title}
      </h2>
      <div className="mt-5 grid gap-4">{children}</div>
    </section>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
};

/**
 * Label + input + hint + error, wired for screen readers: the error is
 * announced when it appears and tied to the input through aria-describedby.
 * The error row always reserves its line so the page does not jump.
 */
export function Field({ id, label, hint, error, optional, className, ...input }: FieldProps) {
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className={className}>
      <label
        htmlFor={id}
        className="flex items-baseline justify-between text-[0.7rem] uppercase tracking-[0.25em] text-ice-50/60"
      >
        <span>{label}</span>
        {optional ? (
          <span className="normal-case tracking-normal text-ice-50/35">valfritt</span>
        ) : null}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cx(
          "mt-2 w-full rounded-lg border bg-white/5 px-4 py-3 text-base text-ice-50 placeholder:text-ice-50/30 transition-colors",
          focusRing,
          error ? "border-ember" : "border-white/10 focus:border-ice",
        )}
        {...input}
      />
      {hint && !error ? (
        <p id={`${id}-hint`} className="mt-1.5 min-h-[1.25rem] text-xs text-ice-50/45">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 min-h-[1.25rem] text-xs text-ember">
          {error}
        </p>
      ) : null}
      {!hint && !error ? <div className="mt-1.5 min-h-[1.25rem]" aria-hidden="true" /> : null}
    </div>
  );
}

export function Checkbox({
  id,
  checked,
  onChange,
  children,
  error,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  error?: string;
}) {
  return (
    <div>
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cx(
            "mt-0.5 h-5 w-5 flex-none cursor-pointer rounded border bg-white/5 accent-[#99dffb]",
            focusRing,
            error ? "border-ember" : "border-white/20",
          )}
        />
        <label htmlFor={id} className="cursor-pointer text-sm leading-relaxed text-ice-50/80">
          {children}
        </label>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 pl-8 text-xs text-ember">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A choice shown as a card. It is a real radio input underneath, so arrow
 * keys, Tab and screen readers behave exactly like any radio group.
 */
export function RadioCard({
  name,
  value,
  checked,
  onChange,
  title,
  description,
  trailing,
  imageUrl,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  title: string;
  description?: string;
  trailing?: ReactNode;
  imageUrl?: string | null;
}) {
  const id = `${name}-${value}`;
  return (
    <label
      htmlFor={id}
      className={cx(
        "flex cursor-pointer items-center gap-4 rounded-xl border px-4 py-4 transition-colors",
        "has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ice",
        checked
          ? "border-ice bg-ice/[0.07]"
          : "border-white/10 bg-white/[0.02] hover:border-white/25",
      )}
    >
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="h-4 w-4 flex-none accent-[#99dffb]"
      />
      {imageUrl ? (
        // Betalsättens logotyper kommer från betalleverantörens CDN — vanlig
        // <img> så att ingen bildoptimering eller domänlista behövs.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt=""
          width={36}
          height={24}
          loading="lazy"
          className="h-6 w-9 flex-none rounded-sm bg-white object-contain p-0.5"
        />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block font-display text-base uppercase tracking-[0.12em] text-ice-50">
          {title}
        </span>
        {description ? (
          <span className="mt-0.5 block text-xs leading-relaxed text-ice-50/55">
            {description}
          </span>
        ) : null}
      </span>
      {trailing ? (
        <span className="flex-none font-mono text-sm text-ice-50">{trailing}</span>
      ) : null}
    </label>
  );
}

export function Banner({
  tone = "info",
  children,
  onDismiss,
}: {
  tone?: "info" | "error";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-sm leading-relaxed",
        tone === "error"
          ? "border-ember/40 bg-ember/10 text-ice-50/90"
          : "border-ice/30 bg-ice/[0.06] text-ice-50/85",
      )}
    >
      <div>{children}</div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className={cx(
            "flex-none rounded-sm text-xs uppercase tracking-[0.2em] text-ice-50/50 hover:text-ice",
            focusRing,
          )}
        >
          Stäng
        </button>
      ) : null}
    </div>
  );
}
