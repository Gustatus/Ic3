import type { Metadata } from "next";
import Link from "next/link";

import { ActionButton } from "@/components/admin/action-form";
import {
  EMAIL_STATUS,
  fmtDateTime,
  JOB_LABEL,
  JOB_STATUS,
  TEMPLATE_LABEL,
} from "@/components/admin/labels";
import {
  Card,
  Empty,
  linkCls,
  Notice,
  PageHeader,
  StatusBadge,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { retryJobAction, runJobsAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { getEvents } from "@/server/admin/queries";
import { isEmailConfigured } from "@/server/email/send";

export const metadata: Metadata = { title: "Händelser" };

const AUDIT_LABEL: Record<string, string> = {
  "admin.login": "Loggade in",
  "admin.login_failed": "Misslyckad inloggning",
  "admin.login_blocked": "Inloggning spärrad (för många försök)",
  "order.mark_shipped": "Markerade order som skickad",
  "order.mark_delivered": "Markerade order som levererad",
  "order.set_tracking": "Angav spårningsnummer",
  "order.rebook_label": "Bokade om fraktsedel",
  "order.update_address": "Ändrade leveransuppgifter",
  "order.refund": "Återbetalade",
  "order.cancel": "Avbröt obetald order",
  "order.clear_attention": "Bockade av en varning",
  "order.note": "Sparade orderanteckning",
  "stock.adjust": "Ändrade lagersaldo",
  "product.save": "Sparade produkt",
  "customer.anonymize": "Raderade personuppgifter",
  "customer.unsubscribe": "Avregistrerade från utskick",
  "customer.note": "Sparade kundanteckning",
  "campaign.create": "Skapade utskick",
  "campaign.save": "Sparade utskick",
  "campaign.test": "Skickade testutskick",
  "campaign.send": "Skickade utskick",
  "campaign.delete": "Tog bort utkast",
  "review.moderate": "Granskade omdöme",
  "review.reply": "Svarade på omdöme",
  "message.handled": "Markerade meddelande",
  "job.retry": "Försökte om ett steg",
  "job.run_due": "Körde väntande steg",
  "settings.save": "Sparade inställningar",
  "import.shopify": "Importerade från Shopify",
  "import.shopify_preview": "Förhandsgranskade Shopify-import",
  "labels.print": "Öppnade fraktsedlar för utskrift",
  "export.orders": "Exporterade ordrar",
  "export.customers": "Exporterade kunder",
};

export default async function AdminEventsPage() {
  await requireAdmin();
  const { openJobs, recentEmails, audit, doneJobs } = await getEvents();
  const dead = openJobs.filter((j) => j.job.status === "dead").length;

  return (
    <>
      <PageHeader
        title="Händelser"
        description="Vad systemet gör i bakgrunden: boka fraktsedlar, skicka mejl, larma. Här syns det som väntar, det som fastnat och det som gjorts."
        actions={
          <ActionButton action={runJobsAction} variant="primary" pendingLabel="Kör…">
            Kör väntande nu
          </ActionButton>
        }
      />

      <div className="flex flex-col gap-4">
        <Card
          title={`Automatiska steg som inte är klara (${openJobs.length})`}
          description={`${doneJobs} steg har körts klart sedan start. Ett steg som misslyckas försöks om automatiskt med växande mellanrum, upp till åtta gånger.`}
          tone={dead ? "danger" : undefined}
        >
          {dead ? (
            <div className="mb-3">
              <Notice tone="danger" title={`${dead} steg har gett upp`}>
                De körs inte igen av sig själva. Läs felet, åtgärda orsaken och tryck Försök igen.
              </Notice>
            </div>
          ) : null}
          {openJobs.length === 0 ? (
            <Empty>Inget väntar och inget har fastnat.</Empty>
          ) : (
            <TableWrap minWidth="44rem">
              <thead>
                <tr>
                  <Th>Steg</Th>
                  <Th>Status</Th>
                  <Th>Order</Th>
                  <Th>Försök</Th>
                  <Th>Körs / senaste fel</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {openJobs.map(({ job, orderNumber }) => (
                  <tr key={job.id}>
                    <Td>{JOB_LABEL[job.type] ?? job.type}</Td>
                    <Td>
                      <StatusBadge map={JOB_STATUS} value={job.status} />
                    </Td>
                    <Td>
                      {orderNumber && job.orderId ? (
                        <Link href={`/admin/ordrar/${job.orderId}`} className={linkCls}>
                          #{orderNumber}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td muted>
                      {job.attempts} av {job.maxAttempts}
                    </Td>
                    <Td>
                      {job.status === "queued" ? (
                        <span className="text-xs text-ice-50/55">{fmtDateTime(job.runAfter)}</span>
                      ) : null}
                      {job.lastError ? (
                        <span className="block max-w-md text-xs leading-snug text-ember">
                          {job.lastError.slice(0, 300)}
                        </span>
                      ) : null}
                    </Td>
                    <Td right>
                      {job.status !== "running" ? (
                        <ActionButton
                          action={retryJobAction}
                          hidden={{ jobId: job.id }}
                          pendingLabel="Försöker…"
                        >
                          Försök igen
                        </ActionButton>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>

        <Card
          title="Mejllogg"
          description="De 100 senaste mejlen systemet skickat eller försökt skicka."
        >
          {!isEmailConfigured() ? (
            <div className="mb-3">
              <Notice tone="warn" title="Mejl skickas inte ännu">
                RESEND_API_KEY och EMAIL_FROM saknas, så inget lämnar systemet. Mejlen sparas här
                och går att läsa — klicka Visa — men kunderna får dem inte.
              </Notice>
            </div>
          ) : null}
          {recentEmails.length === 0 ? (
            <Empty>Inga mejl ännu.</Empty>
          ) : (
            <TableWrap minWidth="46rem">
              <thead>
                <tr>
                  <Th>När</Th>
                  <Th>Typ</Th>
                  <Th>Till</Th>
                  <Th>Ämne</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {recentEmails.map((m) => (
                  <tr key={m.id}>
                    <Td muted>{fmtDateTime(m.createdAt)}</Td>
                    <Td>{TEMPLATE_LABEL[m.template] ?? m.template}</Td>
                    <Td muted className="max-w-[12rem] truncate">
                      {m.toAddress}
                    </Td>
                    <Td className="max-w-[18rem]">
                      <span className="line-clamp-2">{m.subject}</span>
                      {m.error ? (
                        <span className="block text-xs text-ember">{m.error.slice(0, 200)}</span>
                      ) : null}
                    </Td>
                    <Td>
                      <StatusBadge map={EMAIL_STATUS} value={m.status} />
                    </Td>
                    <Td right>
                      {m.hasHtml ? (
                        <Link href={`/admin/handelser/mejl/${m.id}`} className={linkCls}>
                          Visa
                        </Link>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>

        <Card
          title="Ändringslogg"
          description="De 100 senaste sakerna någon gjort i admin, och alla inloggningsförsök."
        >
          {audit.length === 0 ? (
            <Empty>Inga ändringar loggade ännu.</Empty>
          ) : (
            <TableWrap minWidth="40rem">
              <thead>
                <tr>
                  <Th>När</Th>
                  <Th>Vad</Th>
                  <Th>Detaljer</Th>
                  <Th>Av</Th>
                  <Th>IP</Th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id}>
                    <Td muted>{fmtDateTime(a.createdAt)}</Td>
                    <Td
                      className={
                        a.action === "admin.login_failed" || a.action === "admin.login_blocked"
                          ? "text-ember"
                          : undefined
                      }
                    >
                      {AUDIT_LABEL[a.action] ?? a.action}
                    </Td>
                    <Td muted className="max-w-[20rem]">
                      {a.entity === "order" && a.entityId ? (
                        <Link href={`/admin/ordrar/${a.entityId}`} className={linkCls}>
                          {(a.data as { number?: number } | null)?.number
                            ? `#${(a.data as { number: number }).number}`
                            : "order"}
                        </Link>
                      ) : null}
                      {a.data ? (
                        <span className="block truncate font-mono text-[0.7rem] text-ice-50/40">
                          {JSON.stringify(a.data).slice(0, 140)}
                        </span>
                      ) : null}
                    </Td>
                    <Td muted>{a.actor}</Td>
                    <Td muted mono>
                      {a.ip ?? "—"}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>
      </div>
    </>
  );
}
