import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Card, Field, inputCls, Notice, PageHeader } from "@/components/admin/ui";
import { saveProductAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getProductForEdit } from "@/server/admin/queries";

export const metadata: Metadata = { title: "Redigera produkt" };

const kr = (ore: number) => (ore / 100).toFixed(2).replace(".", ",").replace(/,00$/, "");

export default async function AdminProductPage({ params }: { params: { productId: string } }) {
  await requireAdmin();
  const data = await getProductForEdit(params.productId);
  if (!data) notFound();
  const { product, variants } = data;

  return (
    <>
      <PageHeader
        back={{ href: "/admin/lager", label: "Lager" }}
        title={product.title}
        description={`Adress i butiken: /products/${product.handle}. Ändringar syns på sajten direkt när du sparar.`}
      />

      <ActionForm action={saveProductAction} hidden={{ productId: product.id }}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <Card title="Text">
              <div className="flex flex-col gap-3">
                <Field label="Produktnamn">
                  <input name="title" required maxLength={160} defaultValue={product.title} className={inputCls} />
                </Field>
                <Field label="Beskrivning" hint="Visas på produktsidan och i sökmotorer.">
                  <textarea
                    name="description"
                    rows={5}
                    maxLength={5000}
                    defaultValue={product.description}
                    className={inputCls}
                  />
                </Field>
                <Field label="Berättelsen bakom (valfritt)">
                  <textarea
                    name="story"
                    rows={4}
                    maxLength={5000}
                    defaultValue={product.story ?? ""}
                    className={inputCls}
                  />
                </Field>
              </div>
            </Card>

            <Card
              title="Pris, vikt och lagergräns"
              description="Priset är det kunden betalar, inklusive moms. Vikten styr vad PostNord bokar."
            >
              <div className="flex flex-col gap-4">
                {variants.map((v) => (
                  <div key={v.id} className="rounded-lg border border-white/10 p-3">
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium text-ice-50">{v.title}</span>
                      <span className="font-mono text-xs text-ice-50/45">{v.sku}</span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Pris (kr, inkl. moms)">
                        <input
                          name={`v_${v.id}_price`}
                          required
                          inputMode="decimal"
                          defaultValue={kr(v.priceOre)}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Fraktvikt (gram)">
                        <input
                          name={`v_${v.id}_weight`}
                          type="number"
                          min={0}
                          step={1}
                          required
                          defaultValue={v.weightGrams}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Varna när färre än">
                        <input
                          name={`v_${v.id}_threshold`}
                          type="number"
                          min={0}
                          step={1}
                          required
                          defaultValue={v.lowStockThreshold}
                          className={inputCls}
                        />
                      </Field>
                    </div>
                    <label className="mt-3 flex items-center gap-2 text-sm text-ice-50/80">
                      <input
                        type="checkbox"
                        name={`v_${v.id}_active`}
                        defaultChecked={v.active}
                        className="accent-[#99dffb]"
                      />
                      Går att köpa
                    </label>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-ice-50/45">
                Lagersaldot ändras inte här utan under Lager, där varje ändring får en orsak.
              </p>
            </Card>
          </div>

          <div className="flex flex-col gap-4">
            <Card title="Synlighet">
              <Field label="Status">
                <select name="status" defaultValue={product.status} className={inputCls}>
                  <option value="active">Aktiv — syns och säljs</option>
                  <option value="draft">Utkast — dold</option>
                  <option value="archived">Arkiverad — dold, sparad för historiken</option>
                </select>
              </Field>
              <div className="mt-4">
                <SubmitButton pendingLabel="Sparar…" className="w-full">
                  Spara produkten
                </SubmitButton>
              </div>
            </Card>
            <Notice tone="warn" title="Prisändring">
              Ett nytt pris gäller alla köp från och med nu. Ordrar som redan är lagda behåller sitt
              pris. Kom ihåg att ändra priset i annonser och texter som nämner det.
            </Notice>
            <Card title="Bilder">
              <p className="text-sm leading-relaxed text-ice-50/60">
                {product.images.length} bilder ligger i sajtens bildmapp. Att byta eller lägga till
                bilder görs i koden (public/images) — det går inte att ladda upp här ännu.
              </p>
            </Card>
          </div>
        </div>
      </ActionForm>
    </>
  );
}
