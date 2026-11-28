import type { Metadata } from "next";
import Link from "next/link";

import { ActionButton } from "@/components/admin/action-form";
import { fmtDateTime } from "@/components/admin/labels";
import { Badge, btnPrimary, Card, Empty, linkCls, PageHeader } from "@/components/admin/ui";
import { setMessageHandledAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { listMessages } from "@/server/admin/queries";

export const metadata: Metadata = { title: "Meddelanden" };

export default async function AdminMessagesPage() {
  await requireAdmin();
  const rows = await listMessages();
  const fresh = rows.filter((m) => m.status === "new").length;

  return (
    <>
      <PageHeader
        title="Meddelanden"
        description={`Allt som kommit in via kontaktformuläret. ${fresh} ${fresh === 1 ? "obesvarat" : "obesvarade"}. Varje meddelande mejlas också till er — svara därifrån eller med knappen här.`}
      />

      {rows.length === 0 ? (
        <Empty>Inga meddelanden ännu.</Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((m) => {
            const subject = encodeURIComponent(`Sv: ${m.topic}`);
            return (
              <li key={m.id}>
                <Card tone={m.status === "new" ? "accent" : undefined}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-ice-50">{m.topic}</span>
                        {m.status === "new" ? (
                          <Badge tone="warn">Nytt</Badge>
                        ) : (
                          <Badge tone="muted">Hanterat</Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-ice-50/50">
                        {m.name} ·{" "}
                        <a href={`mailto:${m.email}`} className={linkCls}>
                          {m.email}
                        </a>{" "}
                        · {fmtDateTime(m.createdAt)}
                        {m.customerId ? (
                          <>
                            {" "}
                            ·{" "}
                            <Link href={`/admin/kunder/${m.customerId}`} className={linkCls}>
                              kundkort
                            </Link>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a href={`mailto:${m.email}?subject=${subject}`} className={btnPrimary}>
                        Svara
                      </a>
                      <ActionButton
                        action={setMessageHandledAction}
                        hidden={{ messageId: m.id, handled: m.status === "new" ? "1" : "0" }}
                        pendingLabel="…"
                      >
                        {m.status === "new" ? "Markera hanterat" : "Markera som nytt"}
                      </ActionButton>
                    </div>
                  </div>
                  <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ice-50/80">
                    {m.body}
                  </p>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
