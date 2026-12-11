import type { Metadata } from "next";
import Link from "next/link";

import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import {
  Card,
  cls,
  Field,
  inputCls,
  linkCls,
  Notice,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { saveEconomicsAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getInventory } from "@/server/admin/queries";
import {
  computeEconomics,
  economicsYears,
  loadEconomicsOrders,
  marginPct,
  monthKey,
  monthsOfYear,
  type EconomicsRow,
} from "@/server/economics";
import { formatOre } from "@/server/money";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Ekonomi" };

type Props = { searchParams: { ar?: string } };

const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const monthLabel = (key: string) => (key.length === 7 ? `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}` : key);

/** Belopp i hela kronor, minus i rött. */
function Money({ ore, strong }: { ore: number; strong?: boolean }) {
  // "|| 0" turns -0 into 0, so an empty month shows "0 kr" and not "-0 kr".
  const kronor = Math.round(ore / 100) * 100 || 0;
  return (
    <span className={cls(ore < 0 && "text-ember", strong && "font-semibold")}>
      {formatOre(kronor)}
    </span>
  );
}

/** Kronor i ett formulärfält: "35,90" eller tomt. */
const krInput = (ore: number | undefined) =>
  ore === undefined ? "" : (ore / 100).toFixed(2).replace(".", ",").replace(/,00$/, "");
const pctInput = (bp: number) => (bp / 100).toString().replace(".", ",");

function Row({ r, total }: { r: EconomicsRow; total?: boolean }) {
  const pct = marginPct(r);
  return (
    <tr className={total ? "bg-white/[0.04]" : undefined}>
      <Td className={total ? "font-semibold" : undefined}>{total ? "Totalt" : monthLabel(r.month)}</Td>
      <Td right muted={!r.orders}>{r.orders}</Td>
      <Td right muted={!r.units}>{r.units}</Td>
      <Td right><Money ore={r.grossOre} /></Td>
      <Td right muted><Money ore={r.vatOre} /></Td>
      <Td right><Money ore={r.netOre} /></Td>
      <Td right muted><Money ore={-r.cogsOre} /></Td>
      <Td right muted><Money ore={-r.shippingCostOre} /></Td>
      <Td right muted><Money ore={-r.feesOre} /></Td>
      <Td right><Money ore={r.contributionOre} strong /></Td>
      <Td right muted>{pct === null ? "—" : `${pct.toFixed(0)} %`}</Td>
      <Td right muted><Money ore={-r.fixedOre} /></Td>
      <Td right><Money ore={r.ebitdaOre} strong /></Td>
    </tr>
  );
}

export default async function AdminEconomicsPage({ searchParams }: Props) {
  await requireAdmin();
  const nowMonth = monthKey(new Date());
  const thisYear = Number(nowMonth.slice(0, 4));
  const years = await economicsYears();
  if (!years.includes(thisYear)) years.unshift(thisYear);
  const requested = Number(searchParams.ar);
  const year = years.includes(requested) ? requested : thisYear;

  const [settings, orderList, inventory] = await Promise.all([
    getSettings(),
    loadEconomicsOrders(year),
    getInventory(),
  ]);
  const econ = settings.economics;
  const report = computeEconomics(orderList, econ, {
    vatRegistered: settings.vatRegistered,
    months: monthsOfYear(year, year === thisYear ? nowMonth : undefined),
  });
  const { total } = report;
  const pct = marginPct(total);
  const fixedByMonthText = Object.entries(econ.fixedCostOreByMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([m, ore]) => `${m} = ${krInput(ore)}`)
    .join("\n");

  return (
    <>
      <PageHeader
        title="Ekonomi"
        description="Försäljning, täckningsbidrag och EBITDA per månad, från butikens egna ordrar och historiken från Shopify. Kostnaderna längst ned styr räkningen — fyll i dem en gång och justera när något ändras."
        actions={
          <div className="flex flex-wrap gap-2 text-sm">
            {years.map((y) => (
              <Link
                key={y}
                href={`/admin/ekonomi?ar=${y}`}
                className={cls(
                  "rounded-md border px-3 py-1.5",
                  y === year ? "border-ice text-ice" : "border-white/15 text-ice-50/70 hover:text-ice",
                )}
              >
                {y}
              </Link>
            ))}
          </div>
        }
      />

      {report.missingCostSkus.length ? (
        <div className="mb-5">
          <Notice tone="warn" title="Inköpspris saknas">
            Sålda artiklar utan inköpspris: {report.missingCostSkus.join(", ")}. Tills det är ifyllt räknas varukostnaden
            som 0 och TB och EBITDA blir för höga. Fyll i det under Kostnader nedan.
          </Notice>
        </div>
      ) : null}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={`Försäljning ${year} inkl. moms`} value={formatOre(Math.round(total.grossOre / 100) * 100)} hint={`${total.orders} ordrar · ${total.units} st`} />
        <Stat label="Netto exkl. moms" value={formatOre(Math.round(total.netOre / 100) * 100)} />
        <Stat label="Täckningsbidrag (TB)" value={formatOre(Math.round(total.contributionOre / 100) * 100)} hint={pct === null ? undefined : `${pct.toFixed(0)} % av nettot`} accent />
        <Stat label="EBITDA" value={formatOre(Math.round(total.ebitdaOre / 100) * 100)} hint="TB minus fasta kostnader" accent />
      </div>

      <Card
        title={`Per månad ${year}`}
        description="Försäljning är betalt minus återbetalt. TB = netto − varukostnad − frakt och emballage − betalavgifter. EBITDA = TB − fasta kostnader."
        actions={
          <div className="flex flex-wrap gap-3 text-sm">
            <a className={linkCls} href={`/api/admin/export/ekonomi?ar=${year}`}>Exportera månader (CSV)</a>
            <a className={linkCls} href={`/api/admin/export/orders?from=${year}-01-01&to=${year}-12-31`}>Exportera ordrar (CSV)</a>
          </div>
        }
      >
        <TableWrap minWidth="72rem">
          <thead>
            <tr>
              <Th>Månad</Th>
              <Th right>Ordrar</Th>
              <Th right>Sålda</Th>
              <Th right>Försäljning inkl. moms</Th>
              <Th right>Moms</Th>
              <Th right>Netto</Th>
              <Th right>Varukostnad</Th>
              <Th right>Frakt</Th>
              <Th right>Avgifter</Th>
              <Th right>TB</Th>
              <Th right>TB %</Th>
              <Th right>Fasta</Th>
              <Th right>EBITDA</Th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <Row key={r.month} r={r} />
            ))}
            <Row r={total} total />
          </tbody>
        </TableWrap>
      </Card>

      <Card
        className="mt-6"
        title="Varje månad, till bokföringen"
        description="Så här blir månadsbokslutet en kvart."
      >
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ice-50/80">
          <li>Kolla att månadens fasta kostnader stämmer nedan (fakturor från Vercel, Mollie, PostNord m.fl.).</li>
          <li>Exportera månadens ordrar (CSV) — underlaget för försäljning och moms. Datum går att välja i länken: <code>?from=2026-12-01&amp;to=2026-12-31</code>.</li>
          <li>Ladda ner Mollies utbetalningsrapport för samma månad (Mollie → Rapporter). Den visar avgifterna exakt.</li>
          <li>Exportera månaderna (CSV) och lägg i bokslutsmappen. Där står TB och EBITDA per månad.</li>
        </ol>
      </Card>

      <ActionForm action={saveEconomicsAction} className="mt-6">
        <Card
          title="Kostnader"
          description="Belopp exkl. moms. Sparas direkt och räknas om för alla månader."
          actions={<SubmitButton>Spara kostnader</SubmitButton>}
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <h3 className="text-sm font-medium text-ice-50/80">Inköpspris per artikel</h3>
              {inventory.rows.map(({ variant, product }) => (
                <Field
                  key={variant.id}
                  label={`${product.title}${variant.title && variant.title !== "Default Title" ? ` — ${variant.title}` : ""} (${variant.sku}), kr/st`}
                >
                  <input
                    name={`cost_${variant.sku}`}
                    defaultValue={krInput(econ.unitCostOre[variant.sku])}
                    inputMode="decimal"
                    placeholder="t.ex. 85"
                    className={inputCls}
                  />
                </Field>
              ))}
              <p className="text-xs text-ice-50/50">Inklusive frakt och tull in till er, per styck.</p>

              <h3 className="pt-2 text-sm font-medium text-ice-50/80">Frakt ut</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Frakt per paket, kr">
                  <input name="shippingCost" defaultValue={krInput(econ.shippingCostOre)} inputMode="decimal" className={inputCls} />
                </Field>
                <Field label="Emballage per order, kr">
                  <input name="packagingCost" defaultValue={krInput(econ.packagingCostOre)} inputMode="decimal" className={inputCls} />
                </Field>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-medium text-ice-50/80">Betalavgifter</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Egna butiken (Mollie), %">
                  <input name="fee_web_pct" defaultValue={pctInput(econ.fees.web.percentBp)} inputMode="decimal" className={inputCls} />
                </Field>
                <Field label="+ kr per betalning">
                  <input name="fee_web_fixed" defaultValue={krInput(econ.fees.web.fixedOre)} inputMode="decimal" className={inputCls} />
                </Field>
                <Field label="Shopify-ordrar, %">
                  <input name="fee_import_pct" defaultValue={pctInput(econ.fees.import.percentBp)} inputMode="decimal" className={inputCls} />
                </Field>
                <Field label="+ kr per betalning">
                  <input name="fee_import_fixed" defaultValue={krInput(econ.fees.import.fixedOre)} inputMode="decimal" className={inputCls} />
                </Field>
              </div>
              <p className="text-xs text-ice-50/50">
                Förifyllt: Mollie kort inom EES 1,8 % + 0,25 € och Shopify Basic 1,6 % + 1,85 kr. Swish och Klarna kostar annat — stäm av mot Mollies rapport.
              </p>

              <h3 className="pt-2 text-sm font-medium text-ice-50/80">Fasta kostnader</h3>
              <Field label="Per månad, kr">
                <input name="fixedPerMonth" defaultValue={krInput(econ.fixedCostOrePerMonth)} inputMode="decimal" className={inputCls} />
              </Field>
              <Field label="Månader som avviker, en per rad (2026-12 = 450)">
                <textarea name="fixedByMonth" rows={4} defaultValue={fixedByMonthText} className={inputCls} />
              </Field>

              <h3 className="pt-2 text-sm font-medium text-ice-50/80">Räkna inte med</h3>
              <Field label="Ordernummer, t.ex. testordrar (1001, 1100)">
                <input name="excluded" defaultValue={econ.excludedOrderNumbers.join(", ")} className={inputCls} />
              </Field>
            </div>
          </div>
        </Card>
      </ActionForm>
    </>
  );
}
