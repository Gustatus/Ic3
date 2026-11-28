import { waitUntil } from "@vercel/functions";
import type { Metadata } from "next";
import Link from "next/link";

import { fmtAgo, fmtDate, fmtDateTime, JOB_LABEL, SHIPMENT_STATUS } from "@/components/admin/labels";
import {
  Badge,
  Card,
  DefList,
  Empty,
  linkCls,
  LinkButton,
  PageHeader,
  Stat,
} from "@/components/admin/ui";
import { isOwnBackend } from "@/lib/backend";
import { hasDedicatedSessionSecret } from "@/lib/admin-session";
import { requireAdmin } from "@/server/admin/auth";
import { getDashboard } from "@/server/admin/queries";
import { isEmailConfigured } from "@/server/email/send";
import { formatOre } from "@/server/money";
import { paymentProviderId } from "@/server/payments";
import { isMollieTestMode } from "@/server/payments/mollie";
import { shippingMode } from "@/server/shipping";
import { maybeTick } from "@/server/tick";
import { isPostnordProduction } from "@/server/shipping/postnord";

export const metadata: Metadata = { title: "Översikt" };

const HOUR_MS = 3_600_000;

function Row({
  href,
  label,
  detail,
  tone = "warn",
}: {
  href: string;
  label: React.ReactNode;
  detail?: React.ReactNode;
  tone?: "warn" | "danger";
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 rounded-md px-2 py-2 text-sm transition hover:bg-white/5"
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            aria-hidden
            className={
              tone === "danger"
                ? "h-1.5 w-1.5 flex-none translate-y-[-1px] rounded-full bg-ember"
                : "h-1.5 w-1.5 flex-none translate-y-[-1px] rounded-full bg-amber-300"
            }
          />
          <span className="text-ice-50/90">{label}</span>
        </span>
        {detail ? <span className="text-xs text-ice-50/50">{detail}</span> : null}
      </Link>
    </li>
  );
}

export default async function AdminOverviewPage() {
  await requireAdmin();
  // Opening the dashboard also nudges the background run (abandoned
  // checkouts, tracking, queued labels and mails) if it has not run for ten
  // minutes — so the shop does not depend on the daily schedule alone.
  waitUntil(maybeTick("admin"));
  const d = await getDashboard();

  const provider = paymentProviderId();
  const shipping = shippingMode();
  const emailOn = isEmailConfigured();
  const tickAt = d.tick?.at ? new Date(d.tick.at) : null;
  const tickStale = !tickAt || Date.now() - tickAt.getTime() > 26 * HOUR_MS;

  const todo =
    d.attentionOrders.length +
    d.lateOrders.length +
    d.shipmentIssues.length +
    d.deadJobs.length +
    (d.newMessages ? 1 : 0) +
    (d.pendingReviews ? 1 : 0) +
    d.lowStock.length +
    d.gaps.length;

  const repeatShare = d.kpi.buyers ? Math.round((d.kpi.repeatBuyers / d.kpi.buyers) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Översikt"
        description={`Läget just nu — ${fmtDateTime(new Date())}.`}
        actions={
          <>
            <LinkButton href="/admin/packa" variant="primary">
              Packa &amp; skicka
            </LinkButton>
            <LinkButton href="/admin/ordrar">Alla ordrar</LinkButton>
          </>
        }
      />

      <Card
        title={todo ? `Kräver åtgärd (${todo})` : "Kräver åtgärd"}
        tone={todo ? "danger" : undefined}
        description={
          todo ? "Det här löser sig inte av sig självt. Klicka på en rad för att komma rätt." : undefined
        }
      >
        {todo === 0 ? (
          <Empty>Inget väntar på dig. Alla betalda ordrar har fraktsedel och inget har fastnat.</Empty>
        ) : (
          <ul className="flex flex-col">
            {d.attentionOrders.map((o) => (
              <Row
                key={`a-${o.id}`}
                href={`/admin/ordrar/${o.id}`}
                tone="danger"
                label={
                  <>
                    <strong className="font-semibold">#{o.number}</strong> — {o.attention}
                  </>
                }
                detail={`${o.shipFirstName} ${o.shipLastName}`}
              />
            ))}
            {d.shipmentIssues.map((s) => (
              <Row
                key={`s-${s.shipment.id}`}
                href={`/admin/ordrar/${s.shipment.orderId}`}
                tone={s.shipment.status === "awaiting_manual" ? "warn" : "danger"}
                label={
                  <>
                    <strong className="font-semibold">#{s.orderNumber}</strong> —{" "}
                    {SHIPMENT_STATUS[s.shipment.status]?.label ?? s.shipment.status}
                  </>
                }
                detail={`${s.firstName} ${s.lastName}`}
              />
            ))}
            {d.lateOrders.map((o) => (
              <Row
                key={`l-${o.id}`}
                href={`/admin/ordrar/${o.id}`}
                label={
                  <>
                    <strong className="font-semibold">#{o.number}</strong> — betald {fmtAgo(o.paidAt)}{" "}
                    och inte skickad
                  </>
                }
                detail={`${o.shipFirstName} ${o.shipLastName}, ${o.shipCity}`}
              />
            ))}
            {d.deadJobs.map((j) => (
              <Row
                key={`j-${j.id}`}
                href="/admin/handelser"
                tone="danger"
                label={
                  <>
                    Ett automatiskt steg gav upp: {JOB_LABEL[j.type] ?? j.type}
                  </>
                }
                detail={j.lastError?.slice(0, 80)}
              />
            ))}
            {d.newMessages ? (
              <Row
                href="/admin/meddelanden"
                label={`${d.newMessages} ${d.newMessages === 1 ? "nytt meddelande" : "nya meddelanden"} från kontaktformuläret`}
              />
            ) : null}
            {d.pendingReviews ? (
              <Row
                href="/admin/recensioner"
                label={`${d.pendingReviews} ${d.pendingReviews === 1 ? "omdöme väntar" : "omdömen väntar"} på granskning`}
              />
            ) : null}
            {d.lowStock.map((v) => (
              <Row
                key={`v-${v.variantId}`}
                href="/admin/lager"
                tone={v.available <= 0 ? "danger" : "warn"}
                label={
                  v.available <= 0
                    ? `Slut i lager: ${v.title} (${v.sku})`
                    : `Lågt lager: ${v.title} (${v.sku}) — ${v.available} st kvar`
                }
                detail={`varningsgräns ${v.threshold} st`}
              />
            ))}
            {d.gaps.map((gap) => (
              <Row key={gap} href="/admin/installningar" label={gap} detail="Inställningar" />
            ))}
          </ul>
        )}
      </Card>

      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Idag"
          value={formatOre(d.kpi.today.revenueOre)}
          hint={`${d.kpi.today.orders} ${d.kpi.today.orders === 1 ? "order" : "ordrar"}`}
          accent
        />
        <Stat
          label="Senaste 7 dagarna"
          value={formatOre(d.kpi.week.revenueOre)}
          hint={`${d.kpi.week.orders} ordrar`}
        />
        <Stat
          label="Senaste 30 dagarna"
          value={formatOre(d.kpi.month.revenueOre)}
          hint={`${d.kpi.month.orders} ordrar`}
        />
        <Stat
          label="Snittorder (30 d)"
          value={d.kpi.month.orders ? formatOre(d.kpi.averageOre) : "—"}
          hint="inkl. frakt, efter återbetalningar"
        />
        <Stat label="Klubbmedlemmar" value={d.kpi.club} hint="med aktivt samtycke" />
        <Stat label="Prenumeranter" value={d.kpi.subscribers} hint="får utskick" />
        <Stat label="Kunder som handlat" value={d.kpi.buyers} />
        <Stat
          label="Återkommande kunder"
          value={d.kpi.buyers ? `${repeatShare} %` : "—"}
          hint={`${d.kpi.repeatBuyers} av ${d.kpi.buyers} har handlat mer än en gång`}
        />
      </section>
      <p className="mt-2 text-xs text-ice-50/40">
        Omsättning = betalda ordrar inkl. moms och frakt, minus återbetalningar. Källa: butikens
        egen databas.
      </p>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="Systemstatus">
          <DefList
            rows={[
              [
                "Butiken körs på",
                isOwnBackend ? (
                  <Badge tone="ok">Egen butik</Badge>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone="warn">Shopify</Badge>
                    <span className="text-xs text-ice-50/50">
                      egna kassan är inte påslagen ännu
                    </span>
                  </span>
                ),
              ],
              [
                "Betalningar",
                provider === "mollie" ? (
                  isMollieTestMode() ? (
                    <Badge tone="warn">Mollie — testnyckel</Badge>
                  ) : (
                    <Badge tone="ok">Mollie — skarpt läge</Badge>
                  )
                ) : provider === "dev" ? (
                  <Badge tone="warn">Simulerade (lokal test)</Badge>
                ) : (
                  <Badge tone="danger">Inte kopplat — kassan är stängd</Badge>
                ),
              ],
              [
                "Fraktsedlar",
                shipping === "postnord" ? (
                  isPostnordProduction() ? (
                    <Badge tone="ok">PostNord — automatiskt</Badge>
                  ) : (
                    <Badge tone="warn">PostNord — testmiljö</Badge>
                  )
                ) : shipping === "simulated" ? (
                  <Badge tone="warn">Simulerade (lokal test)</Badge>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone="info">Manuellt</Badge>
                    <span className="text-xs text-ice-50/50">bokas i PostNord Portal</span>
                  </span>
                ),
              ],
              [
                "E-post",
                emailOn ? (
                  <Badge tone="ok">Skickas</Badge>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone="danger">Skickas inte</Badge>
                    <span className="text-xs text-ice-50/50">sparas bara i mejlloggen</span>
                  </span>
                ),
              ],
              [
                "Schemalagd körning",
                tickAt ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={tickStale ? "danger" : "ok"}>{fmtAgo(tickAt)}</Badge>
                    <span className="text-xs text-ice-50/50">{fmtDateTime(tickAt)}</span>
                  </span>
                ) : (
                  <Badge tone="danger">aldrig</Badge>
                ),
              ],
              [
                "Inloggning",
                hasDedicatedSessionSecret ? (
                  <Badge tone="ok">Egen sessionsnyckel</Badge>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone="warn">Nyckel härledd ur lösenordet</Badge>
                    <span className="text-xs text-ice-50/50">sätt ADMIN_SESSION_SECRET</span>
                  </span>
                ),
              ],
            ]}
          />
          {tickStale ? (
            <p className="mt-3 text-xs leading-relaxed text-ember">
              Den schemalagda körningen har inte gått på över ett dygn. Det är den som släpper
              reserverat lager, hämtar spårning från PostNord och försöker om misslyckade steg.
              Kontrollera Cron Jobs i Vercel och att <code>CRON_SECRET</code> är satt.
            </p>
          ) : null}
          <p className="mt-3 text-xs text-ice-50/40">
            Vad som saknas och hur det sätts upp står under{" "}
            <Link href="/admin/installningar" className={linkCls}>
              Inställningar
            </Link>
            .
          </p>
        </Card>

        <Card title="Genvägar">
          <ul className="grid gap-2 text-sm sm:grid-cols-2">
            {[
              ["/admin/packa", "Packa dagens ordrar", "Skriv ut fraktsedlar och markera skickat"],
              ["/admin/lager", "Fyll på lager", "Inleverans, justering och historik"],
              ["/admin/utskick", "Skicka ett drop-mejl", "Till klubben 24 timmar före alla andra"],
              ["/admin/recensioner", "Granska omdömen", "Inget publiceras innan du godkänt"],
              ["/api/admin/export/orders", "Exportera ordrar (CSV)", "Underlag till bokföringen, i år"],
              ["/admin/handelser", "Se vad systemet gjort", "Steg, mejl och ändringar"],
            ].map(([href, label, hint]) => (
              <li key={href}>
                <a
                  href={href}
                  className="block h-full rounded-lg border border-white/10 px-3 py-2.5 transition hover:border-ice/50"
                >
                  <span className="block font-medium text-ice">{label}</span>
                  <span className="mt-0.5 block text-xs text-ice-50/50">{hint}</span>
                </a>
              </li>
            ))}
          </ul>
          {d.tick ? (
            <p className="mt-3 text-xs text-ice-50/40">Senaste körning: {fmtDate(d.tick.at)}.</p>
          ) : null}
        </Card>
      </div>
    </>
  );
}
