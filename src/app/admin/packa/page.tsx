import type { Metadata } from "next";

import { PackQueue, type PackRowView } from "@/components/admin/pack-queue";
import { Empty, Notice, PageHeader } from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { getPackQueue } from "@/server/admin/queries";
import { shippingMode } from "@/server/shipping";
import { isPostnordProduction } from "@/server/shipping/postnord";

export const metadata: Metadata = { title: "Packa & skicka" };

const TWO_DAYS_MS = 2 * 86_400_000;

export default async function AdminPackPage() {
  await requireAdmin();
  const queue = await getPackQueue();
  const mode = shippingMode();
  const now = Date.now();

  const rows: PackRowView[] = queue.map(({ order, items, shipment }) => ({
    orderId: order.id,
    number: order.number,
    name: `${order.shipFirstName} ${order.shipLastName}`,
    city: order.shipCity,
    postalCode: order.shipPostalCode,
    paidAt: order.paidAt?.toISOString() ?? null,
    late: Boolean(order.paidAt && now - order.paidAt.getTime() > TWO_DAYS_MS),
    attention: order.attention,
    customerNote: order.customerNote,
    items,
    shipment: shipment
      ? {
          id: shipment.id,
          status: shipment.status,
          trackingNumber: shipment.trackingNumber,
          error: shipment.error,
          printed: Boolean(shipment.printedAt),
          hasLabel: shipment.hasLabel,
        }
      : null,
  }));

  return (
    <>
      <PageHeader
        title="Packa & skicka"
        description={
          rows.length
            ? `${rows.length} ${rows.length === 1 ? "betald order väntar" : "betalda ordrar väntar"} på att skickas. Äldst överst.`
            : "Betalda ordrar som ska skickas hamnar här."
        }
      />

      <div className="mb-5">
        {mode === "postnord" ? (
          <Notice title={isPostnordProduction() ? "Automatiska fraktsedlar" : "PostNords testmiljö"}>
            {isPostnordProduction()
              ? "Fraktsedeln bokas hos PostNord så fort en order är betald. Skriv ut, klistra på, lämna in — och markera skickad. Kunden får då sitt mejl. Lämnar du det får kunden mejlet ändå när PostNord skannar paketet."
              : "Fraktsedlarna bokas i PostNords TESTMILJÖ och är inte giltiga. Sätt POSTNORD_ENV=production när PostNord godkänt uppsättningen."}
          </Notice>
        ) : mode === "simulated" ? (
          <Notice tone="warn" title="Simulerade fraktsedlar">
            Det här är en testmiljö. Fraktsedlarna är påhittade och får inte postas.
          </Notice>
        ) : (
          <Notice tone="warn" title="Manuellt läge">
            PostNord-kopplingen är inte påslagen. Boka varje fraktsedel i{" "}
            <a
              href="https://portal.postnord.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-ice underline-offset-2 hover:underline"
            >
              PostNord Portal ↗
            </a>
            , skriv in spårningsnumret på raden här och spara — då markeras ordern som skickad och
            kunden får sitt spårningsmejl.
          </Notice>
        )}
      </div>

      {rows.length === 0 ? (
        <Empty>Allt är skickat. Inget att packa just nu.</Empty>
      ) : (
        <PackQueue rows={rows} />
      )}
    </>
  );
}
