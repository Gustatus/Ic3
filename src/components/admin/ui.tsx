/**
 * Byggstenar för admin. Medvetet lugnt och tätt: det här är ett
 * arbetsverktyg som används varje dag, ofta i mobilen vid packbordet —
 * inte en marknadsföringssida. Samma färger som butiken, annan ton.
 *
 * Inga hooks här, så filen fungerar i både server- och klientkomponenter.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import type { Tone } from "./labels";

export const cls = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ");

/* ---- Formulärklasser (delas med klientkomponenterna) ---- */

export const inputCls =
  "w-full rounded-md border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-ice-50 placeholder:text-ice-50/30 focus:border-ice focus:outline-none disabled:opacity-50";
export const labelCls = "mb-1 block text-xs font-medium text-ice-50/60";
export const btnBase =
  "inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
export const btnPrimary = `${btnBase} bg-ice text-ink hover:bg-ice-200`;
export const btnGhost = `${btnBase} border border-white/15 text-ice-50/90 hover:border-ice hover:text-ice`;
export const btnDanger = `${btnBase} border border-ember/50 text-ember hover:bg-ember/10`;
export const linkCls = "text-ice underline-offset-2 hover:underline";

/* ---- Sidstruktur ---- */

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
      <div className="min-w-0">
        {back ? (
          <Link
            href={back.href}
            className="mb-2 inline-block text-xs text-ice-50/50 hover:text-ice"
          >
            ← {back.label}
          </Link>
        ) : null}
        <h1 className="text-2xl font-semibold tracking-tight text-ice-50">{title}</h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ice-50/55">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  tone,
  className,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  tone?: "danger" | "accent";
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cls(
        "rounded-xl border p-4 sm:p-5",
        tone === "danger"
          ? "border-ember/40 bg-ember/[0.06]"
          : tone === "accent"
            ? "border-ice/30 bg-ice/[0.05]"
            : "border-white/10 bg-white/[0.025]",
        className,
      )}
    >
      {title || actions ? (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? (
              <h2
                className={cls(
                  "text-sm font-semibold",
                  tone === "danger" ? "text-ember" : "text-ice-50",
                )}
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-xs leading-relaxed text-ice-50/50">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const TONES: Record<Tone, string> = {
  ok: "bg-ice/15 text-ice",
  info: "bg-sky-400/15 text-sky-300",
  warn: "bg-amber-400/15 text-amber-300",
  danger: "bg-ember/15 text-ember",
  muted: "bg-white/10 text-ice-50/60",
};

export function Badge({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cls(
        "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[0.7rem] font-medium",
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function StatusBadge({
  map,
  value,
}: {
  map: Record<string, { label: string; tone: Tone }>;
  value: string;
}) {
  const entry = map[value];
  return <Badge tone={entry?.tone ?? "muted"}>{entry?.label ?? value}</Badge>;
}

export function Stat({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div
      className={cls(
        "rounded-xl border p-4",
        accent ? "border-ice/30 bg-ice/[0.05]" : "border-white/10 bg-white/[0.025]",
      )}
    >
      <div className="text-xs text-ice-50/50">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-ice-50">{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-ice-50/45">{hint}</div> : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-white/10 px-4 py-6 text-center text-sm leading-relaxed text-ice-50/50">
      {children}
    </p>
  );
}

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warn" | "danger";
  title?: string;
  children: ReactNode;
}) {
  const style =
    tone === "danger"
      ? "border-ember/40 bg-ember/[0.07] text-ice-50/85"
      : tone === "warn"
        ? "border-amber-400/30 bg-amber-400/[0.06] text-ice-50/85"
        : "border-ice/25 bg-ice/[0.05] text-ice-50/80";
  return (
    <div className={cls("rounded-lg border px-4 py-3 text-sm leading-relaxed", style)}>
      {title ? (
        <strong
          className={cls(
            "mb-0.5 block font-semibold",
            tone === "danger" ? "text-ember" : tone === "warn" ? "text-amber-300" : "text-ice",
          )}
        >
          {title}
        </strong>
      ) : null}
      {children}
    </div>
  );
}

/* ---- Tabeller ---- */

export function TableWrap({ children, minWidth = "36rem" }: { children: ReactNode; minWidth?: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-white/10">
      <table className="w-full text-left text-sm" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

export function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return (
    <th
      className={cls(
        "bg-white/[0.04] px-3 py-2.5 text-xs font-medium text-ice-50/50",
        right && "text-right",
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  right,
  mono,
  muted,
  className,
}: {
  children?: ReactNode;
  right?: boolean;
  mono?: boolean;
  muted?: boolean;
  className?: string;
}) {
  return (
    <td
      className={cls(
        "border-t border-white/5 px-3 py-2.5 align-top",
        right && "text-right tabular-nums",
        mono && "font-mono text-[0.8rem]",
        muted ? "text-ice-50/55" : "text-ice-50/90",
        className,
      )}
    >
      {children}
    </td>
  );
}

/* ---- Smått ---- */

export function LinkButton({
  href,
  children,
  variant = "ghost",
  external,
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "ghost";
  external?: boolean;
}) {
  const className = variant === "primary" ? btnPrimary : btnGhost;
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cls("block", className)}>
      <span className={labelCls}>{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs leading-relaxed text-ice-50/40">{hint}</span> : null}
    </label>
  );
}

export function DefList({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-ice-50/50">{label}</dt>
          <dd className="min-w-0 break-words text-ice-50/90">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Pagination({
  page,
  pages,
  hrefFor,
}: {
  page: number;
  pages: number;
  hrefFor: (page: number) => string;
}) {
  if (pages <= 1) return null;
  return (
    <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Sidor">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className={btnGhost}>
          ← Nyare
        </Link>
      ) : (
        <span />
      )}
      <span className="text-ice-50/50">
        Sida {page} av {pages}
      </span>
      {page < pages ? (
        <Link href={hrefFor(page + 1)} className={btnGhost}>
          Äldre →
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** Sandlådad förhandsvisning av ett mejl — inga skript, inga länkar ut. */
export function HtmlPreview({ html, title, height = 640 }: { html: string; title: string; height?: number }) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html}
      className="w-full rounded-lg border border-white/10 bg-[#050b14]"
      style={{ height }}
    />
  );
}
