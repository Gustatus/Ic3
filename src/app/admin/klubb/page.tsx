import type { Metadata } from "next";
import Link from "next/link";

import { ActionButton } from "@/components/admin/action-form";
import { fmtDate } from "@/components/admin/labels";
import {
  btnGhost,
  Card,
  Empty,
  LinkButton,
  Notice,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { unsubscribeCustomerAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getClub, type CustomerRow } from "@/server/admin/queries";

export const metadata: Metadata = { title: "Klubb & prenumeranter" };

const SOURCE_LABEL: Record<string, string> = {
  checkout: "Kassan",
  klubb: "Klubbsidan",
  nyhetsbrev: "Nyhetsbrevsrutan",
  "shopify-import": "Shopify (import)",
  import: "Shopify (import)",
};

function People({ rows, dateOf }: { rows: CustomerRow[]; dateOf: (c: CustomerRow) => Date | null }) {
  return (
    <TableWrap minWidth="34rem">
      <thead>
        <tr>
          <Th>Person</Th>
          <Th>Datum</Th>
          <Th>Samtycke via</Th>
          <Th />
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => {
          const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
          return (
            <tr key={c.id}>
              <Td>
                <Link href={`/admin/kunder/${c.id}`} className="font-medium text-ice hover:underline">
                  {name || c.email}
                </Link>
                {name ? <span className="block text-xs text-ice-50/45">{c.email}</span> : null}
              </Td>
              <Td muted>{fmtDate(dateOf(c))}</Td>
              <Td muted>{SOURCE_LABEL[c.consentSource ?? ""] ?? c.consentSource ?? "—"}</Td>
              <Td right>
                <ActionButton
                  action={unsubscribeCustomerAction}
                  hidden={{ customerId: c.id }}
                  confirm={`Avregistrera ${c.email} från alla utskick?`}
                  pendingLabel="…"
                >
                  Avregistrera
                </ActionButton>
              </Td>
            </tr>
          );
        })}
      </tbody>
    </TableWrap>
  );
}

export default async function AdminClubPage() {
  await requireAdmin();
  const { members, subscribersOnly, optedOut } = await getClub();

  return (
    <>
      <PageHeader
        title="Klubb & prenumeranter"
        description="Alla som sagt ja till utskick. Klubbmedlemmar får drop-mejlet 24 timmar före alla andra — det är hela löftet."
        actions={
          <>
            <LinkButton href="/admin/utskick" variant="primary">
              Skriv ett utskick
            </LinkButton>
            <a href="/api/admin/export/kunder" className={btnGhost}>
              Exportera CSV
            </a>
          </>
        }
      />

      <section className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Klubbmedlemmar" value={members.length} accent />
        <Stat label="Övriga prenumeranter" value={subscribersOnly.length} />
        <Stat label="Avregistrerade" value={optedOut.length} />
      </section>

      <div className="mb-5">
        <Notice>
          Ingen kan läggas till härifrån. Samtycke till utskick måste komma från personen själv — på
          klubbsidan, i sidfoten eller i kassan — annars är utskicket olagligt. Den som avregistrerat
          sig kommer aldrig tillbaka på listan förrän den själv anmäler sig igen.
        </Notice>
      </div>

      <div className="flex flex-col gap-4">
        <Card title={`Klubbmedlemmar (${members.length})`}>
          {members.length === 0 ? (
            <Empty>Ingen har gått med ännu. Klubbsidan ligger på /klubb.</Empty>
          ) : (
            <People rows={members} dateOf={(c) => c.clubJoinedAt ?? c.consentAt} />
          )}
        </Card>

        {subscribersOnly.length ? (
          <Card
            title={`Prenumeranter utan klubbmedlemskap (${subscribersOnly.length})`}
            description="Får utskick som går till ”alla prenumeranter”, men inte klubbens förtur."
          >
            <People rows={subscribersOnly} dateOf={(c) => c.consentAt} />
          </Card>
        ) : null}

        <Card
          title={`Avregistrerade (${optedOut.length})`}
          description="Sparas för att de aldrig ska få utskick igen av misstag."
        >
          {optedOut.length === 0 ? (
            <Empty>Ingen har avregistrerat sig.</Empty>
          ) : (
            <ul className="divide-y divide-white/5 text-sm">
              {optedOut.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <Link href={`/admin/kunder/${c.id}`} className="text-ice-50/75 hover:text-ice">
                    {c.email}
                  </Link>
                  <span className="text-xs text-ice-50/45">{fmtDate(c.unsubscribedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
