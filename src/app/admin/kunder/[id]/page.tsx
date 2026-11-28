import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionButton, ActionForm, SubmitButton } from "@/components/admin/action-form";
import {
  fmtDate,
  fmtDateTime,
  FULFILLMENT_STATUS,
  ORDER_STATUS,
} from "@/components/admin/labels";
import {
  Badge,
  Card,
  DefList,
  Empty,
  Field,
  inputCls,
  linkCls,
  PageHeader,
  StatusBadge,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import {
  anonymizeCustomerAction,
  saveCustomerNoteAction,
  unsubscribeCustomerAction,
} from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getCustomerDetail } from "@/server/admin/queries";
import { formatOre } from "@/server/money";

export const metadata: Metadata = { title: "Kund" };

const SOURCE_LABEL: Record<string, string> = {
  checkout: "Kassan",
  signup: "Anmälan på sajten",
  klubb: "Klubbsidan",
  nyhetsbrev: "Nyhetsbrevsrutan",
  contact: "Kontaktformuläret",
  "shopify-import": "Importerad från Shopify",
  import: "Importerad från Shopify",
};

export default async function AdminCustomerPage({ params }: { params: { id: string } }) {
  await requireAdmin();
  const data = await getCustomerDetail(params.id);
  if (!data) notFound();
  const { customer, orders, messages } = data;

  const name = [customer.firstName, customer.lastName].filter(Boolean).join(" ");
  const paidOrders = orders.filter((o) =>
    ["paid", "partially_refunded", "refunded"].includes(o.status),
  );
  const spentOre = paidOrders.reduce((s, o) => s + o.totalOre - o.refundedOre, 0);
  const hidden = { customerId: customer.id };
  const erased = customer.email.endsWith("@anonym.invalid");
  const subscribed = customer.marketingConsent && !customer.unsubscribedAt;

  return (
    <>
      <PageHeader
        back={{ href: "/admin/kunder", label: "Alla kunder" }}
        title={erased ? "Raderad kund" : name || customer.email}
        description={`Kund sedan ${fmtDate(customer.createdAt)} · ${paidOrders.length} ${paidOrders.length === 1 ? "betald order" : "betalda ordrar"} · ${formatOre(spentOre)} totalt`}
        actions={
          erased ? (
            <Badge tone="muted">Personuppgifter raderade</Badge>
          ) : subscribed ? (
            <Badge tone={customer.clubMember ? "ok" : "info"}>
              {customer.clubMember ? "Klubbmedlem" : "Prenumerant"}
            </Badge>
          ) : null
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Ordrar">
            {orders.length === 0 ? (
              <Empty>Den här personen har inte lagt någon order.</Empty>
            ) : (
              <TableWrap minWidth="32rem">
                <thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Datum</Th>
                    <Th right>Summa</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <Td>
                        <Link href={`/admin/ordrar/${o.id}`} className="font-semibold text-ice hover:underline">
                          #{o.number}
                        </Link>
                      </Td>
                      <Td muted>{fmtDateTime(o.paidAt ?? o.createdAt)}</Td>
                      <Td right>{formatOre(o.totalOre)}</Td>
                      <Td>
                        <span className="flex flex-wrap gap-1">
                          <StatusBadge map={ORDER_STATUS} value={o.status} />
                          {["paid", "partially_refunded"].includes(o.status) ? (
                            <StatusBadge map={FULFILLMENT_STATUS} value={o.fulfillmentStatus} />
                          ) : null}
                        </span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>

          {messages.length ? (
            <Card title="Meddelanden från kontaktformuläret">
              <ul className="flex flex-col gap-3">
                {messages.map((m) => (
                  <li key={m.id} className="rounded-lg border border-white/10 p-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium text-ice-50">{m.topic}</span>
                      <span className="text-xs text-ice-50/45">{fmtDateTime(m.createdAt)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-line leading-relaxed text-ice-50/75">{m.body}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Uppgifter">
            <DefList
              rows={[
                [
                  "E-post",
                  erased ? (
                    "—"
                  ) : (
                    <a href={`mailto:${customer.email}`} className={linkCls}>
                      {customer.email}
                    </a>
                  ),
                ],
                ["Telefon", customer.phone ?? "—"],
                ["Kom in via", SOURCE_LABEL[customer.source] ?? customer.source],
              ]}
            />
          </Card>

          <Card title="Utskick och samtycke">
            <DefList
              rows={[
                [
                  "Får utskick",
                  subscribed ? <Badge tone="ok">Ja</Badge> : <Badge tone="muted">Nej</Badge>,
                ],
                ["Klubbmedlem", customer.clubMember ? `Ja, sedan ${fmtDate(customer.clubJoinedAt)}` : "Nej"],
                [
                  "Samtycke",
                  customer.consentAt
                    ? `${fmtDate(customer.consentAt)} via ${SOURCE_LABEL[customer.consentSource ?? ""] ?? customer.consentSource ?? "okänt"}`
                    : "Inget registrerat",
                ],
                ["Avregistrerad", customer.unsubscribedAt ? fmtDate(customer.unsubscribedAt) : "—"],
              ]}
            />
            {subscribed ? (
              <div className="mt-3">
                <ActionButton
                  action={unsubscribeCustomerAction}
                  hidden={hidden}
                  confirm="Avregistrera personen från alla utskick? Ordermejl (kvitto, spårning) påverkas inte."
                >
                  Avregistrera från utskick
                </ActionButton>
              </div>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-ice-50/45">
                Det går inte att lägga till någon på utskickslistan härifrån — samtycket måste komma
                från personen själv, via sajten eller kassan.
              </p>
            )}
          </Card>

          {!erased ? (
            <Card title="Anteckning" description="Syns bara här.">
              <ActionForm action={saveCustomerNoteAction} hidden={hidden}>
                <textarea
                  name="notes"
                  rows={3}
                  maxLength={2000}
                  defaultValue={customer.notes ?? ""}
                  className={inputCls}
                />
                <div className="mt-2">
                  <SubmitButton variant="ghost" pendingLabel="Sparar…">
                    Spara
                  </SubmitButton>
                </div>
              </ActionForm>
            </Card>
          ) : null}

          {!erased ? (
            <Card
              tone="danger"
              title="Radera personuppgifter (GDPR)"
              description="Används när en person begär att bli raderad."
            >
              <p className="text-sm leading-relaxed text-ice-50/75">
                Namn, e-post, telefon och adress tas bort från kundkortet och från personens ordrar.
                Orderbelopp, datum och varor sparas utan namn — bokföringslagen kräver det i sju år.
                Det går inte att ångra.
              </p>
              <ActionForm action={anonymizeCustomerAction} hidden={hidden} className="mt-3">
                <Field label="Skriv RADERA för att bekräfta">
                  <input name="confirm" autoComplete="off" required className={inputCls} />
                </Field>
                <div className="mt-2">
                  <SubmitButton variant="danger" pendingLabel="Raderar…">
                    Radera personuppgifterna
                  </SubmitButton>
                </div>
              </ActionForm>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
