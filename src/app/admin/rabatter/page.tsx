import type { Metadata } from "next";
import { desc, isNotNull, ne, sql, and } from "drizzle-orm";

import { ActionButton, ActionForm, SubmitButton } from "@/components/admin/action-form";
import { fmtDateTime } from "@/components/admin/labels";
import {
  Badge,
  Card,
  Empty,
  Field,
  inputCls,
  Notice,
  PageHeader,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { createDiscountAction, setDiscountActiveAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getDb } from "@/server/db/client";
import { discountCodes, orders } from "@/server/db/schema";
import { ruleOf } from "@/server/discounts";
import { formatOre } from "@/server/money";
import { discountLabel } from "@/server/orders/discount-math";

export const metadata: Metadata = { title: "Rabattkoder" };
export const dynamic = "force-dynamic";

function state(row: typeof discountCodes.$inferSelect, uses: number, now: Date) {
  if (!row.active) return { tone: "muted" as const, label: "Avstängd" };
  if (row.endsAt && row.endsAt <= now) return { tone: "muted" as const, label: "Har gått ut" };
  if (row.maxUses !== null && uses >= row.maxUses) return { tone: "warn" as const, label: "Slut" };
  if (row.startsAt && row.startsAt > now) return { tone: "warn" as const, label: "Inte startad" };
  return { tone: "ok" as const, label: "Gäller" };
}

export default async function AdminDiscountsPage() {
  await requireAdmin();
  const db = getDb();
  const [rows, usage] = await Promise.all([
    db.select().from(discountCodes).orderBy(desc(discountCodes.createdAt)),
    // A use is any order with the code that was not cancelled — the same
    // rule the checkout applies.
    db
      .select({
        code: orders.discountCode,
        uses: sql<number>`count(*)::int`,
        discountOre: sql<number>`coalesce(sum(${orders.discountOre}), 0)::int`,
        salesOre: sql<number>`coalesce(sum(${orders.totalOre}), 0)::int`,
      })
      .from(orders)
      .where(and(isNotNull(orders.discountCode), ne(orders.status, "cancelled")))
      .groupBy(orders.discountCode),
  ]);
  const byCode = new Map(usage.map((u) => [u.code, u]));
  const now = new Date();

  return (
    <>
      <PageHeader
        title="Rabattkoder"
        description="Koder som kunden skriver in i kassan. Rabatten dras från varorna, aldrig från frakten."
      />

      <div className="mb-5">
        <Notice>
          En kod räknas som använd så fort en order med den finns — även en som väntar på
          betalning. Betalas ordern aldrig blir användningen ledig igen. En kod kan stängas av men
          inte ändras: gör en ny kod om villkoren ska vara andra, så stämmer historiken.
        </Notice>
      </div>

      <Card title="Ny kod" className="mb-6">
        <ActionForm action={createDiscountAction} resetOnSuccess className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Kod" hint="3–32 tecken. A–Z, siffror, - och _.">
              <input
                name="code"
                required
                maxLength={32}
                autoComplete="off"
                spellCheck={false}
                placeholder="VINTER20"
                className={`${inputCls} font-mono uppercase`}
              />
            </Field>
            <Field label="Ger">
              <select name="kind" defaultValue="percent" className={inputCls}>
                <option value="percent">Procent på varorna</option>
                <option value="fixed">Kronor på varorna</option>
                <option value="free_shipping">Fri frakt</option>
              </select>
            </Field>
            <Field label="Värde" hint="Procent (1–100) eller kronor. Tomt för fri frakt.">
              <input name="value" inputMode="decimal" placeholder="20" className={inputCls} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Minsta köp (kr)" hint="Varuvärde före rabatt. Tomt = inget krav.">
              <input name="minSubtotal" inputMode="decimal" className={inputCls} />
            </Field>
            <Field label="Max antal användningar" hint="Tomt = obegränsat.">
              <input name="maxUses" inputMode="numeric" className={inputCls} />
            </Field>
            <Field label="Gäller från">
              <input name="startsAt" type="datetime-local" className={inputCls} />
            </Field>
            <Field label="Gäller till">
              <input name="endsAt" type="datetime-local" className={inputCls} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm text-ice-50/80">
            <input type="checkbox" name="oncePerCustomer" className="h-4 w-4" />
            En gång per kund (per e-postadress)
          </label>
          <Field label="Anteckning" hint="Syns bara här, t.ex. vilken kampanj koden hör till.">
            <input name="note" maxLength={300} className={inputCls} />
          </Field>
          <div>
            <SubmitButton pendingLabel="Skapar…">Skapa kod</SubmitButton>
          </div>
        </ActionForm>
      </Card>

      {rows.length === 0 ? (
        <Empty>Inga rabattkoder ännu.</Empty>
      ) : (
        <TableWrap minWidth="56rem">
          <thead>
            <tr>
              <Th>Kod</Th>
              <Th>Ger</Th>
              <Th>Villkor</Th>
              <Th right>Använd</Th>
              <Th right>Rabatt given</Th>
              <Th right>Sålt med koden</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const u = byCode.get(row.code);
              const uses = u?.uses ?? 0;
              const s = state(row, uses, now);
              const terms = [
                row.minSubtotalOre > 0 ? `minst ${formatOre(row.minSubtotalOre)}` : null,
                row.oncePerCustomer ? "en gång per kund" : null,
                row.startsAt ? `från ${fmtDateTime(row.startsAt)}` : null,
                row.endsAt ? `till ${fmtDateTime(row.endsAt)}` : null,
              ].filter(Boolean);
              return (
                <tr key={row.id} className="border-t border-white/10 align-top">
                  <Td>
                    <span className="font-mono tracking-wider text-ice-50">{row.code}</span>
                    {row.note ? (
                      <span className="mt-0.5 block text-xs text-ice-50/45">{row.note}</span>
                    ) : null}
                  </Td>
                  <Td>{discountLabel(ruleOf(row))}</Td>
                  <Td>
                    <span className="text-ice-50/65">
                      {terms.length ? terms.join(" · ") : "inga"}
                    </span>
                  </Td>
                  <Td right>
                    {uses}
                    {row.maxUses !== null ? ` / ${row.maxUses}` : ""}
                  </Td>
                  <Td right>{formatOre(u?.discountOre ?? 0)}</Td>
                  <Td right>{formatOre(u?.salesOre ?? 0)}</Td>
                  <Td>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </Td>
                  <Td>
                    <ActionButton
                      action={setDiscountActiveAction}
                      hidden={{ discountId: row.id, active: row.active ? "false" : "true" }}
                      variant={row.active ? "danger" : "ghost"}
                      confirm={
                        row.active
                          ? `Stänga av ${row.code}? Kunder som skriver in den får veta att den inte gäller.`
                          : undefined
                      }
                    >
                      {row.active ? "Stäng av" : "Slå på"}
                    </ActionButton>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
    </>
  );
}
