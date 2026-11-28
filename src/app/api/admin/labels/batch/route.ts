import { PDFDocument } from "pdf-lib";

import { requestIp, requireAdmin } from "@/server/admin/auth";
import { getLabels } from "@/server/admin/queries";
import { audit } from "@/server/audit";
import { isDbConfigured } from "@/server/db/client";
import { markLabelsPrinted } from "@/server/shipping/book";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Flera fraktsedlar i EN pdf, i ordernummerordning — en sida per fraktsedel,
 * exakt som fraktbolaget levererade den. Sidorna kopieras, de skalas aldrig:
 * en förminskad streckkod slutar gå att skanna.
 */
export async function GET(req: Request) {
  const denied = await requireAdmin("route");
  if (denied) return denied;
  if (!isDbConfigured) return new Response("Databasen är inte kopplad.", { status: 503 });

  const ids = (new URL(req.url).searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) return new Response("Inga fraktsedlar valda.", { status: 400 });
  if (ids.length > 100) {
    return new Response("Högst 100 fraktsedlar åt gången.", { status: 400 });
  }

  const labels = await getLabels(ids);
  if (!labels.length) {
    return new Response("Ingen av de valda ordrarna har en sparad fraktsedel.", { status: 404 });
  }

  const out = await PDFDocument.create();
  const included: string[] = [];
  const skipped: number[] = [];
  for (const label of labels) {
    try {
      const src = await PDFDocument.load(new Uint8Array(label.labelPdf!));
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const page of pages) out.addPage(page);
      included.push(label.id);
    } catch (err) {
      // En trasig pdf får inte stoppa de andra — men den ska synas.
      console.error(`[labels] fraktsedeln för order ${label.orderNumber} gick inte att läsa`, err);
      skipped.push(label.orderNumber);
    }
  }
  if (!included.length) {
    return new Response("Fraktsedlarna gick inte att läsa som PDF.", { status: 500 });
  }
  out.setTitle(`Fraktsedlar IC3 (${included.length} st)`);
  const bytes = await out.save();

  await markLabelsPrinted(included);
  await audit({
    actor: "admin",
    action: "labels.print",
    entity: "shipment",
    data: { count: included.length, skippedOrders: skipped },
    ip: requestIp(),
  });

  // Kopian ger en vanlig ArrayBuffer, vilket är vad Response vill ha.
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="fraktsedlar-${included.length}-st.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      ...(skipped.length ? { "X-Skipped-Orders": skipped.join(",") } : {}),
    },
  });
}
