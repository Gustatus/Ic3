import type { Metadata } from "next";
import Link from "next/link";

import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { fmtDateTime, STOCK_REASON } from "@/components/admin/labels";
import {
  Badge,
  Card,
  Empty,
  Field,
  inputCls,
  linkCls,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { adjustStockAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getInventory } from "@/server/admin/queries";
import { formatOre } from "@/server/money";

export const metadata: Metadata = { title: "Lager" };

export default async function AdminInventoryPage() {
  await requireAdmin();
  const { rows, movements } = await getInventory();

  const units = rows.reduce((s, r) => s + r.variant.stockOnHand, 0);
  const reserved = rows.reduce((s, r) => s + r.variant.stockReserved, 0);
  const valueOre = rows.reduce((s, r) => s + r.variant.stockOnHand * r.variant.priceOre, 0);

  return (
    <>
      <PageHeader
        title="Lager"
        description="Det som står här är det butiken säljer av. Varje ändring loggas med orsak — rätta aldrig saldot utan att skriva varför."
      />

      <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="I lager" value={`${units} st`} accent />
        <Stat label="Reserverat i pågående köp" value={`${reserved} st`} />
        <Stat label="Går att sälja nu" value={`${units - reserved} st`} />
        <Stat label="Lagervärde" value={formatOre(valueOre)} hint="till försäljningspris inkl. moms" />
      </section>

      {rows.length === 0 ? (
        <Empty>
          Inga produkter i databasen. Kör <code>npm run db:seed</code> för att lägga in sortimentet.
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {rows.map(({ variant, product }) => {
            const available = variant.stockOnHand - variant.stockReserved;
            const low = available <= variant.lowStockThreshold;
            return (
              <Card
                key={variant.id}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {product.title}
                    <span className="font-normal text-ice-50/50">· {variant.title}</span>
                    {product.status !== "active" ? (
                      <Badge tone="muted">{product.status === "draft" ? "Utkast" : "Arkiverad"}</Badge>
                    ) : null}
                    {!variant.active ? <Badge tone="muted">Säljs inte</Badge> : null}
                    {available <= 0 ? (
                      <Badge tone="danger">Slut</Badge>
                    ) : low ? (
                      <Badge tone="warn">Lågt lager</Badge>
                    ) : null}
                  </span>
                }
                description={`${variant.sku} · ${formatOre(variant.priceOre)} · ${variant.weightGrams} g`}
                actions={
                  <Link href={`/admin/lager/${product.id}`} className={`${linkCls} text-sm`}>
                    Redigera produkt
                  </Link>
                }
              >
                <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
                  <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-2">
                    <div>
                      <dt className="text-xs text-ice-50/50">I lager</dt>
                      <dd className="text-xl font-semibold tabular-nums text-ice-50">
                        {variant.stockOnHand}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ice-50/50">Reserverat</dt>
                      <dd className="text-xl font-semibold tabular-nums text-ice-50/70">
                        {variant.stockReserved}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ice-50/50">Går att sälja</dt>
                      <dd
                        className={`text-xl font-semibold tabular-nums ${available <= 0 ? "text-ember" : low ? "text-amber-300" : "text-ice"}`}
                      >
                        {available}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ice-50/50">Varningsgräns</dt>
                      <dd className="text-xl font-semibold tabular-nums text-ice-50/70">
                        {variant.lowStockThreshold}
                      </dd>
                    </div>
                  </dl>

                  <ActionForm
                    action={adjustStockAction}
                    hidden={{ variantId: variant.id }}
                    resetOnSuccess
                    className="rounded-lg border border-white/10 p-3"
                  >
                    <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
                      <Field label="Ändring">
                        <select name="kind" defaultValue="restock" className={inputCls}>
                          <option value="restock">Inleverans (+)</option>
                          <option value="adjust_up">Justering upp (+)</option>
                          <option value="adjust_down">Justering ned (−)</option>
                        </select>
                      </Field>
                      <Field label="Antal">
                        <input
                          name="quantity"
                          type="number"
                          min={1}
                          step={1}
                          required
                          inputMode="numeric"
                          className={inputCls}
                        />
                      </Field>
                    </div>
                    <Field
                      label="Anledning"
                      hint="Krävs vid justering, t.ex. ”inventering 3 dec” eller ”skadad i lager”."
                      className="mt-2"
                    >
                      <input name="note" maxLength={300} className={inputCls} />
                    </Field>
                    <div className="mt-3">
                      <SubmitButton pendingLabel="Sparar…">Spara ändring</SubmitButton>
                    </div>
                  </ActionForm>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-6">
        <Card title="Lagerhistorik" description="De senaste 60 ändringarna, nyast överst.">
          {movements.length === 0 ? (
            <Empty>Inga lagerändringar ännu.</Empty>
          ) : (
            <TableWrap minWidth="40rem">
              <thead>
                <tr>
                  <Th>När</Th>
                  <Th>Artikel</Th>
                  <Th right>Ändring</Th>
                  <Th right>Saldo efter</Th>
                  <Th>Orsak</Th>
                  <Th>Av</Th>
                </tr>
              </thead>
              <tbody>
                {movements.map(({ movement, sku, orderNumber }) => (
                  <tr key={movement.id}>
                    <Td muted>{fmtDateTime(movement.createdAt)}</Td>
                    <Td mono>{sku}</Td>
                    <Td right className={movement.delta < 0 ? "text-ice-50/80" : "text-ice"}>
                      {movement.delta > 0 ? "+" : ""}
                      {movement.delta}
                    </Td>
                    <Td right>{movement.balanceAfter}</Td>
                    <Td>
                      {STOCK_REASON[movement.reason] ?? movement.reason}
                      {orderNumber && movement.orderId ? (
                        <>
                          {" "}
                          <Link href={`/admin/ordrar/${movement.orderId}`} className={linkCls}>
                            #{orderNumber}
                          </Link>
                        </>
                      ) : null}
                      {movement.note ? (
                        <span className="block text-xs text-ice-50/45">{movement.note}</span>
                      ) : null}
                    </Td>
                    <Td muted>{movement.actor}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>
      </div>
    </>
  );
}
