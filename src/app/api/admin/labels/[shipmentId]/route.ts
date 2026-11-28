import { requireAdmin } from "@/server/admin/auth";
import { getLabels } from "@/server/admin/queries";
import { isDbConfigured } from "@/server/db/client";
import { markLabelsPrinted } from "@/server/shipping/book";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** En fraktsedel som PDF, visad i webbläsaren för utskrift. */
export async function GET(_req: Request, { params }: { params: { shipmentId: string } }) {
  const denied = await requireAdmin("route");
  if (denied) return denied;
  if (!isDbConfigured) return new Response("Databasen är inte kopplad.", { status: 503 });

  const [label] = await getLabels([params.shipmentId]);
  if (!label?.labelPdf) {
    return new Response("Den här ordern har ingen sparad fraktsedel.", { status: 404 });
  }
  await markLabelsPrinted([label.id]);

  return new Response(new Uint8Array(label.labelPdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="fraktsedel-${label.orderNumber}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
