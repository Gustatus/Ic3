"use client";

/**
 * Packkön: bocka i ordrar, skriv ut deras fraktsedlar som EN pdf, packa,
 * markera skickat. Byggd för att användas stående vid packbordet, i mobilen.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { markShippedAction, setTrackingAction } from "@/server/admin/actions";

import { ActionButton, ActionForm, SubmitButton } from "./action-form";
import { fmtAgo, SHIPMENT_STATUS } from "./labels";
import { Badge, btnGhost, btnPrimary, cls, inputCls, StatusBadge } from "./ui";

export type PackRowView = {
  orderId: string;
  number: number;
  name: string;
  city: string;
  postalCode: string;
  paidAt: string | null;
  late: boolean;
  attention: string | null;
  customerNote: string | null;
  items: { title: string; variantTitle: string | null; sku: string | null; quantity: number }[];
  shipment: {
    id: string;
    status: string;
    trackingNumber: string | null;
    error: string | null;
    printed: boolean;
    hasLabel: boolean;
  } | null;
};

export function PackQueue({ rows }: { rows: PackRowView[] }) {
  const router = useRouter();
  const printable = useMemo(
    () => rows.filter((r) => r.shipment?.hasLabel).map((r) => r.shipment!.id),
    [rows],
  );
  // Förvalt: alla fraktsedlar som inte skrivits ut ännu.
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        rows.filter((r) => r.shipment?.hasLabel && !r.shipment.printed).map((r) => r.shipment!.id),
      ),
  );
  const chosen = printable.filter((id) => selected.has(id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function print() {
    if (!chosen.length) return;
    window.open(`/api/admin/labels/batch?ids=${chosen.join(",")}`, "_blank", "noopener");
    // Routen markerar dem som utskrivna — hämta om listan så att det syns.
    window.setTimeout(() => router.refresh(), 1500);
  }

  return (
    <div>
      {printable.length ? (
        <div className="sticky top-[53px] z-20 -mx-4 mb-4 flex flex-wrap items-center justify-between gap-3 border-y border-white/10 bg-ink/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border lg:top-0">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                setSelected(chosen.length === printable.length ? new Set() : new Set(printable))
              }
            >
              {chosen.length === printable.length ? "Avmarkera alla" : "Markera alla"}
            </button>
            <span className="text-ice-50/55">
              {chosen.length} av {printable.length} fraktsedlar valda
            </span>
          </div>
          <button type="button" onClick={print} disabled={!chosen.length} className={btnPrimary}>
            Skriv ut {chosen.length || ""} {chosen.length === 1 ? "fraktsedel" : "fraktsedlar"}
          </button>
        </div>
      ) : null}

      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const s = row.shipment;
          const needsTracking = !s || s.status !== "booked";
          return (
            <li
              key={row.orderId}
              className={cls(
                "rounded-xl border p-4",
                row.attention
                  ? "border-ember/40 bg-ember/[0.05]"
                  : "border-white/10 bg-white/[0.025]",
              )}
            >
              <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                {s?.hasLabel ? (
                  <input
                    type="checkbox"
                    checked={selected.has(s.id)}
                    onChange={() => toggle(s.id)}
                    aria-label={`Välj fraktsedel för order ${row.number}`}
                    className="mt-1 h-5 w-5 flex-none accent-[#99dffb]"
                  />
                ) : (
                  <span className="mt-1 h-5 w-5 flex-none" aria-hidden />
                )}

                <div className="min-w-[12rem] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/ordrar/${row.orderId}`}
                      className="text-base font-semibold text-ice hover:underline"
                    >
                      #{row.number}
                    </Link>
                    {s ? (
                      <StatusBadge map={SHIPMENT_STATUS} value={s.status} />
                    ) : (
                      <Badge tone="warn">Ingen fraktsedel</Badge>
                    )}
                    {s?.printed ? <Badge tone="muted">Utskriven</Badge> : null}
                    {row.late ? <Badge tone="danger">Betald {fmtAgo(row.paidAt)}</Badge> : null}
                  </div>
                  <p className="mt-1 text-sm text-ice-50/90">
                    {row.name}
                    <span className="text-ice-50/50">
                      {" "}
                      · {row.postalCode} {row.city}
                    </span>
                  </p>
                  <ul className="mt-2 space-y-0.5 text-sm text-ice-50/80">
                    {row.items.map((item, i) => (
                      <li key={i}>
                        <span className="font-semibold tabular-nums text-ice-50">
                          {item.quantity} ×
                        </span>{" "}
                        {item.title}
                        <span className="text-xs text-ice-50/45">
                          {" "}
                          {[item.variantTitle, item.sku].filter(Boolean).join(" · ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {s?.trackingNumber ? (
                    <p className="mt-2 font-mono text-xs text-ice-50/50">{s.trackingNumber}</p>
                  ) : null}
                  {row.customerNote ? (
                    <p className="mt-2 text-xs text-ice-50/70">Kunden skriver: {row.customerNote}</p>
                  ) : null}
                  {row.attention ? (
                    <p className="mt-2 text-xs leading-relaxed text-ember">{row.attention}</p>
                  ) : s?.error && s.status !== "booked" ? (
                    <p className="mt-2 text-xs leading-relaxed text-ember">{s.error}</p>
                  ) : null}
                </div>

                <div className="flex w-full flex-col gap-2 sm:w-64">
                  {needsTracking ? (
                    <ActionForm
                      action={setTrackingAction}
                      hidden={{ orderId: row.orderId, alsoShip: "1" }}
                    >
                      <label className="mb-1 block text-xs text-ice-50/55">
                        Spårningsnummer från PostNord Portal
                      </label>
                      <input
                        name="trackingNumber"
                        required
                        autoComplete="off"
                        placeholder="UO123456789SE"
                        className={`${inputCls} font-mono`}
                      />
                      <div className="mt-2">
                        <SubmitButton pendingLabel="Sparar…" className="w-full">
                          Spara och markera skickad
                        </SubmitButton>
                      </div>
                    </ActionForm>
                  ) : (
                    <ActionButton
                      action={markShippedAction}
                      hidden={{ orderId: row.orderId }}
                      variant="primary"
                      pendingLabel="Markerar…"
                      className="[&_button]:w-full"
                    >
                      Markera skickad
                    </ActionButton>
                  )}
                  {s?.hasLabel ? (
                    <a
                      href={`/api/admin/labels/${s.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={btnGhost}
                    >
                      Öppna fraktsedel
                    </a>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
