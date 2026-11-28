"use client";

/**
 * Flytten från Shopify: först en förhandsgranskning som inte ändrar något,
 * sedan själva importen. Rapporten visas direkt under knapparna.
 */
import { useState } from "react";

import type { ActionState } from "@/server/admin/action-types";
import { importShopifyAction } from "@/server/admin/actions";

import { ActionForm, SubmitButton } from "./action-form";
import { Notice } from "./ui";

/** Samma form som ImportReport i @/server/import/shopify. */
type Report = {
  dryRun: boolean;
  customers: { created: number; updated: number; skipped: number };
  orders: { created: number; skipped: number };
  stock: { sku: string; shopify: number | null; local: number | null }[];
  warnings: string[];
  errors: string[];
};

function isReport(value: unknown): value is Report {
  return Boolean(
    value &&
      typeof value === "object" &&
      "customers" in value &&
      "orders" in value &&
      "warnings" in value,
  );
}

function ReportView({ report }: { report: Report }) {
  return (
    <div className="mt-4 rounded-lg border border-white/10 p-4 text-sm">
      <p className="font-semibold text-ice-50">
        {report.dryRun ? "Förhandsgranskning — inget har ändrats" : "Importen är genomförd"}
      </p>
      <dl className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        <div className="flex justify-between gap-4">
          <dt className="text-ice-50/55">Kunder {report.dryRun ? "som skapas" : "skapade"}</dt>
          <dd className="tabular-nums text-ice-50">{report.customers.created}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ice-50/55">Kunder {report.dryRun ? "som uppdateras" : "uppdaterade"}</dt>
          <dd className="tabular-nums text-ice-50">{report.customers.updated}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ice-50/55">Kunder överhoppade</dt>
          <dd className="tabular-nums text-ice-50">{report.customers.skipped}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ice-50/55">Ordrar {report.dryRun ? "som läggs in" : "inlagda"}</dt>
          <dd className="tabular-nums text-ice-50">{report.orders.created}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ice-50/55">Ordrar överhoppade (fanns redan)</dt>
          <dd className="tabular-nums text-ice-50">{report.orders.skipped}</dd>
        </div>
      </dl>

      {report.stock.length ? (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-ice-50/60">Lager — Shopify jämfört med här</p>
          <ul className="space-y-1">
            {report.stock.map((s) => {
              const differs = s.shopify !== null && s.local !== null && s.shopify !== s.local;
              return (
                <li key={s.sku} className="flex flex-wrap justify-between gap-3">
                  <span className="font-mono text-xs text-ice-50/75">{s.sku}</span>
                  <span className={differs ? "text-amber-300" : "text-ice-50/75"}>
                    Shopify {s.shopify ?? "okänt"} st · här {s.local ?? "saknas"} st
                    {differs ? " — skiljer sig" : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-xs text-ice-50/45">
            Lagersaldot skrivs aldrig över av importen. Skiljer det sig: räkna hyllan och justera
            under Lager.
          </p>
        </div>
      ) : null}

      {report.warnings.length ? (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-amber-300">Att känna till</p>
          <ul className="list-disc space-y-1 pl-5 text-ice-50/75">
            {report.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {report.errors.length ? (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-ember">Fel</p>
          <ul className="list-disc space-y-1 pl-5 text-ember">
            {report.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function ShopifyImportCard({ configured }: { configured: boolean }) {
  const [report, setReport] = useState<Report | null>(null);
  const onDone = (state: ActionState) => {
    if (isReport(state.data)) setReport(state.data);
  };

  if (!configured) {
    return (
      <Notice tone="warn">
        Shopify-kopplingen finns inte i den här miljön (SHOPIFY_STORE_DOMAIN,
        SHOPIFY_ADMIN_CLIENT_ID och SHOPIFY_ADMIN_CLIENT_SECRET). Importen körs där de är satta —
        normalt på den skarpa sajten i Vercel.
      </Notice>
    );
  }

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-2">
        <ActionForm action={importShopifyAction} hidden={{ mode: "preview" }} onDone={onDone}>
          <p className="mb-2 text-sm leading-relaxed text-ice-50/70">
            <strong className="text-ice-50">Steg 1.</strong> Läser kunder, ordrar och lager från
            Shopify och visar vad som skulle hända. Ändrar ingenting.
          </p>
          <SubmitButton variant="ghost" pendingLabel="Läser från Shopify…">
            Förhandsgranska
          </SubmitButton>
        </ActionForm>

        <ActionForm
          action={importShopifyAction}
          hidden={{ mode: "import" }}
          onDone={onDone}
          confirm="Importera kunder och orderhistorik från Shopify till butikens databas?"
        >
          <p className="mb-2 text-sm leading-relaxed text-ice-50/70">
            <strong className="text-ice-50">Steg 2.</strong> Lägger in dem här. Går att köra flera
            gånger — det som redan finns hoppas över.
          </p>
          <label className="mb-2 flex items-start gap-2 text-sm text-ice-50/80">
            <input type="checkbox" name="confirm" required className="mt-0.5 accent-[#99dffb]" />
            <span>Jag har läst förhandsgranskningen.</span>
          </label>
          <SubmitButton pendingLabel="Importerar…">Importera</SubmitButton>
        </ActionForm>
      </div>
      {report ? <ReportView report={report} /> : null}
    </div>
  );
}
