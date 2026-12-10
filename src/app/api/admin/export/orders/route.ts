import { requestIp, requireAdmin } from "@/server/admin/auth";
import { csvDateTime, csvMoney, csvResponse, toCsv, todayStockholm } from "@/server/admin/csv";
import { exportOrders } from "@/server/admin/queries";
import { audit } from "@/server/audit";
import { isDbConfigured } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  paid: "Betald",
  partially_refunded: "Delvis återbetald",
  refunded: "Återbetald",
};
const FULFILLMENT: Record<string, string> = {
  unfulfilled: "Ej packad",
  label_created: "Fraktsedel klar",
  shipped: "Skickad",
  delivered: "Levererad",
  returned: "Returnerad",
};

const isDate = (s: string | null): s is string => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s));

/**
 * Betalda ordrar som CSV till bokföringen. En rad per order, datum efter
 * betalning (svensk tid). Utan datum: från årets början till idag.
 *
 *   /api/admin/export/orders?from=2026-11-01&to=2026-11-30
 */
export async function GET(req: Request) {
  const denied = await requireAdmin("route");
  if (denied) return denied;
  if (!isDbConfigured) return new Response("Databasen är inte kopplad.", { status: 503 });

  const params = new URL(req.url).searchParams;
  const today = todayStockholm();
  const from = isDate(params.get("from")) ? params.get("from")! : `${today.slice(0, 4)}-01-01`;
  const to = isDate(params.get("to")) ? params.get("to")! : today;

  const rows = await exportOrders(from, to);
  const csv = toCsv(
    [
      "Betald",
      "Ordernummer",
      "Status",
      "Leverans",
      "Kund",
      "E-post",
      "Ort",
      "Varor inkl. moms",
      "Rabatt inkl. moms",
      "Rabattkod",
      "Frakt inkl. moms",
      "Totalt inkl. moms",
      "Varav moms",
      "Netto exkl. moms",
      "Återbetalt",
      "Kvar efter återbetalning",
      "Betalsätt",
      "Betalreferens",
      "Spårningsnummer",
      "Källa",
    ],
    rows.map(({ order: o, tracking }) => [
      csvDateTime(o.paidAt),
      o.number,
      STATUS[o.status] ?? o.status,
      FULFILLMENT[o.fulfillmentStatus] ?? o.fulfillmentStatus,
      `${o.shipFirstName} ${o.shipLastName}`,
      o.email,
      o.shipCity,
      csvMoney(o.subtotalOre),
      csvMoney(o.discountOre),
      o.discountCode ?? "",
      csvMoney(o.shippingOre),
      csvMoney(o.totalOre),
      csvMoney(o.vatOre),
      csvMoney(o.totalOre - o.vatOre),
      csvMoney(o.refundedOre),
      csvMoney(o.totalOre - o.refundedOre),
      o.paymentMethod ?? "",
      o.paymentRef ?? "",
      tracking ?? "",
      o.source === "import" ? `Shopify ${o.externalRef ?? ""}`.trim() : "Egen butik",
    ]),
  );

  await audit({
    actor: "admin",
    action: "export.orders",
    data: { from, to, rows: rows.length },
    ip: requestIp(),
  });
  return csvResponse(`ic3-ordrar-${from}--${to}.csv`, csv);
}
