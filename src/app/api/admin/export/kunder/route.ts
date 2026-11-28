import { requestIp, requireAdmin } from "@/server/admin/auth";
import { csvDate, csvMoney, csvResponse, toCsv, todayStockholm } from "@/server/admin/csv";
import { exportCustomers } from "@/server/admin/queries";
import { audit } from "@/server/audit";
import { isDbConfigured } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Alla kunder och prenumeranter som CSV. Innehåller personuppgifter — hantera filen därefter. */
export async function GET() {
  const denied = await requireAdmin("route");
  if (denied) return denied;
  if (!isDbConfigured) return new Response("Databasen är inte kopplad.", { status: 503 });

  const rows = await exportCustomers();
  const csv = toCsv(
    [
      "E-post",
      "Förnamn",
      "Efternamn",
      "Telefon",
      "Får utskick",
      "Klubbmedlem",
      "Samtycke datum",
      "Samtycke via",
      "Avregistrerad",
      "Antal ordrar",
      "Handlat för",
      "Kund sedan",
    ],
    rows.map(({ customer: c, orderCount, spentOre }) => [
      c.email,
      c.firstName ?? "",
      c.lastName ?? "",
      c.phone ?? "",
      c.marketingConsent && !c.unsubscribedAt ? "Ja" : "Nej",
      c.clubMember ? "Ja" : "Nej",
      csvDate(c.consentAt),
      c.consentSource ?? "",
      csvDate(c.unsubscribedAt),
      orderCount,
      csvMoney(spentOre),
      csvDate(c.createdAt),
    ]),
  );

  await audit({
    actor: "admin",
    action: "export.customers",
    data: { rows: rows.length },
    ip: requestIp(),
  });
  return csvResponse(`ic3-kunder-${todayStockholm()}.csv`, csv);
}
