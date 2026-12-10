import type { Metadata } from "next";
import Link from "next/link";

import {
  fmtDateTime,
  FULFILLMENT_STATUS,
  ORDER_STATUS,
  paymentLabel,
} from "@/components/admin/labels";
import {
  btnGhost,
  btnPrimary,
  cls,
  Empty,
  inputCls,
  PageHeader,
  Pagination,
  StatusBadge,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { listOrders, ORDER_FILTERS, type OrderFilter } from "@/server/admin/queries";
import { formatOre } from "@/server/money";

export const metadata: Metadata = { title: "Ordrar" };

type Props = { searchParams: { filter?: string; q?: string; sida?: string } };

function href(filter: OrderFilter, q: string, page = 1): string {
  const p = new URLSearchParams();
  if (filter !== "alla") p.set("filter", filter);
  if (q) p.set("q", q);
  if (page > 1) p.set("sida", String(page));
  const qs = p.toString();
  return qs ? `/admin/ordrar?${qs}` : "/admin/ordrar";
}

export default async function AdminOrdersPage({ searchParams }: Props) {
  await requireAdmin();
  const filter = (ORDER_FILTERS.find((f) => f.key === searchParams.filter)?.key ??
    "alla") as OrderFilter;
  const q = (searchParams.q ?? "").slice(0, 100);
  const page = Math.max(1, Number(searchParams.sida) || 1);
  const { rows, total, pages } = await listOrders({ filter, q, page });

  return (
    <>
      <PageHeader
        title="Ordrar"
        description={`${total} ${total === 1 ? "order" : "ordrar"} i det här urvalet. Nyaste först.`}
        actions={
          <a href="/api/admin/export/orders" className={btnGhost}>
            Exportera CSV
          </a>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {ORDER_FILTERS.map((f) => (
          <Link
            key={f.key}
            href={href(f.key, q)}
            aria-current={f.key === filter ? "page" : undefined}
            className={cls(
              "rounded-full border px-3 py-1.5 text-sm transition",
              f.key === filter
                ? "border-ice bg-ice/10 font-medium text-ice"
                : "border-white/10 text-ice-50/65 hover:border-white/30 hover:text-ice-50",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <form method="get" action="/admin/ordrar" className="mb-5 flex max-w-md gap-2">
        {filter !== "alla" ? <input type="hidden" name="filter" value={filter} /> : null}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Ordernummer, namn eller e-post"
          aria-label="Sök order"
          className={inputCls}
        />
        <button type="submit" className={btnPrimary}>
          Sök
        </button>
      </form>

      {rows.length === 0 ? (
        <Empty>
          {q ? `Inga ordrar matchar "${q}".` : "Inga ordrar här ännu."}
        </Empty>
      ) : (
        <TableWrap minWidth="46rem">
          <thead>
            <tr>
              <Th>Order</Th>
              <Th>Kund</Th>
              <Th>Datum</Th>
              <Th right>Summa</Th>
              <Th>Betalning</Th>
              <Th>Leverans</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ order, tracking, itemCount }) => (
              // Hela raden öppnar ordern: länken på numret sträcks över raden.
              <tr key={order.id} className="relative cursor-pointer transition hover:bg-white/[0.03]">
                <Td>
                  <Link
                    href={`/admin/ordrar/${order.id}`}
                    className="font-semibold text-ice after:absolute after:inset-0 hover:underline"
                  >
                    #{order.number}
                  </Link>
                  {order.externalRef ? (
                    <span className="ml-1.5 text-xs text-ice-50/40">Shopify {order.externalRef}</span>
                  ) : null}
                  {order.attention ? (
                    <span className="mt-1 block max-w-[16rem] text-xs leading-snug text-ember">
                      {order.attention.slice(0, 90)}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <span className="block">
                    {order.shipFirstName} {order.shipLastName}
                  </span>
                  <span className="text-xs text-ice-50/45">
                    {order.shipCity} · {itemCount} st
                  </span>
                </Td>
                <Td muted>{fmtDateTime(order.paidAt ?? order.createdAt)}</Td>
                <Td right>
                  {formatOre(order.totalOre)}
                  {order.refundedOre ? (
                    <span className="block text-xs text-ice-50/45">
                      −{formatOre(order.refundedOre)}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  <StatusBadge map={ORDER_STATUS} value={order.status} />
                  {order.paymentMethod ? (
                    <span className="mt-1 block text-xs text-ice-50/45">
                      {paymentLabel(order.paymentMethod)}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  {order.status === "pending" || order.status === "cancelled" ? (
                    <span className="text-ice-50/35">—</span>
                  ) : (
                    <StatusBadge map={FULFILLMENT_STATUS} value={order.fulfillmentStatus} />
                  )}
                  {tracking ? (
                    <span className="mt-1 block font-mono text-[0.7rem] text-ice-50/45">
                      {tracking}
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}

      <Pagination page={page} pages={pages} hrefFor={(p) => href(filter, q, p)} />
    </>
  );
}
