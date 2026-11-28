import type { Metadata } from "next";
import Link from "next/link";

import { fmtDate } from "@/components/admin/labels";
import {
  Badge,
  btnGhost,
  btnPrimary,
  Empty,
  inputCls,
  PageHeader,
  Pagination,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { listCustomers } from "@/server/admin/queries";
import { formatOre } from "@/server/money";

export const metadata: Metadata = { title: "Kunder" };

type Props = { searchParams: { q?: string; sida?: string } };

function href(q: string, page = 1): string {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (page > 1) p.set("sida", String(page));
  const qs = p.toString();
  return qs ? `/admin/kunder?${qs}` : "/admin/kunder";
}

export default async function AdminCustomersPage({ searchParams }: Props) {
  await requireAdmin();
  const q = (searchParams.q ?? "").slice(0, 100);
  const page = Math.max(1, Number(searchParams.sida) || 1);
  const { rows, total, pages } = await listCustomers({ q, page });

  return (
    <>
      <PageHeader
        title="Kunder"
        description={`${total} personer — alla som handlat, gått med i klubben eller skrivit till er. En rad per e-postadress.`}
        actions={
          <a href="/api/admin/export/kunder" className={btnGhost}>
            Exportera CSV
          </a>
        }
      />

      <form method="get" action="/admin/kunder" className="mb-5 flex max-w-md gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Namn, e-post eller telefon"
          aria-label="Sök kund"
          className={inputCls}
        />
        <button type="submit" className={btnPrimary}>
          Sök
        </button>
      </form>

      {rows.length === 0 ? (
        <Empty>{q ? `Ingen kund matchar "${q}".` : "Inga kunder ännu."}</Empty>
      ) : (
        <TableWrap minWidth="44rem">
          <thead>
            <tr>
              <Th>Kund</Th>
              <Th right>Ordrar</Th>
              <Th right>Handlat för</Th>
              <Th>Senaste köp</Th>
              <Th>Utskick</Th>
              <Th>Kund sedan</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ customer, orderCount, spentOre, lastOrderAt }) => {
              const name = [customer.firstName, customer.lastName].filter(Boolean).join(" ");
              return (
                <tr key={customer.id} className="transition hover:bg-white/[0.03]">
                  <Td>
                    <Link
                      href={`/admin/kunder/${customer.id}`}
                      className="font-medium text-ice hover:underline"
                    >
                      {name || customer.email}
                    </Link>
                    {name ? (
                      <span className="block text-xs text-ice-50/45">{customer.email}</span>
                    ) : null}
                  </Td>
                  <Td right>{orderCount}</Td>
                  <Td right>{orderCount ? formatOre(spentOre) : "—"}</Td>
                  <Td muted>{fmtDate(lastOrderAt)}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {customer.unsubscribedAt ? (
                        <Badge tone="muted">Avregistrerad</Badge>
                      ) : customer.clubMember && customer.marketingConsent ? (
                        <Badge tone="ok">Klubb</Badge>
                      ) : customer.marketingConsent ? (
                        <Badge tone="info">Prenumerant</Badge>
                      ) : (
                        <span className="text-ice-50/35">—</span>
                      )}
                    </span>
                  </Td>
                  <Td muted>{fmtDate(customer.createdAt)}</Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}

      <Pagination page={page} pages={pages} hrefFor={(p) => href(q, p)} />
    </>
  );
}
