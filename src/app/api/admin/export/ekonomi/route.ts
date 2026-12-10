import { requireAdmin } from "@/server/admin/auth";
import { csvMoney, csvResponse, toCsv } from "@/server/admin/csv";
import { isDbConfigured } from "@/server/db/client";
import { computeEconomics, loadEconomicsOrders, marginPct, monthKey, monthsOfYear } from "@/server/economics";
import { getSettings } from "@/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ekonomi per månad som CSV till bokslutet.
 *
 *   /api/admin/export/ekonomi?ar=2026
 */
export async function GET(req: Request) {
  const denied = await requireAdmin("route");
  if (denied) return denied;
  if (!isDbConfigured) return new Response("Databasen är inte kopplad.", { status: 503 });

  const nowMonth = monthKey(new Date());
  const thisYear = Number(nowMonth.slice(0, 4));
  const raw = Number(new URL(req.url).searchParams.get("ar"));
  const year = Number.isInteger(raw) && raw >= 2000 && raw <= thisYear ? raw : thisYear;

  const [settings, list] = await Promise.all([getSettings(), loadEconomicsOrders(year)]);
  const report = computeEconomics(list, settings.economics, {
    vatRegistered: settings.vatRegistered,
    months: monthsOfYear(year, year === thisYear ? nowMonth : undefined),
  });

  const csv = toCsv(
    [
      "Månad",
      "Ordrar",
      "Sålda st",
      "Försäljning inkl. moms",
      "Moms",
      "Netto exkl. moms",
      "Varukostnad",
      "Frakt och emballage",
      "Betalavgifter",
      "Täckningsbidrag",
      "TB %",
      "Fasta kostnader",
      "EBITDA",
    ],
    [...report.rows, report.total].map((r) => {
      const pct = marginPct(r);
      return [
        r.month,
        r.orders,
        r.units,
        csvMoney(r.grossOre),
        csvMoney(r.vatOre),
        csvMoney(r.netOre),
        csvMoney(r.cogsOre),
        csvMoney(r.shippingCostOre),
        csvMoney(r.feesOre),
        csvMoney(r.contributionOre),
        pct === null ? "" : pct.toFixed(1).replace(".", ","),
        csvMoney(r.fixedOre),
        csvMoney(r.ebitdaOre),
      ];
    }),
  );
  return csvResponse(`ic3-ekonomi-${year}.csv`, csv);
}
