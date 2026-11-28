import type { Metadata } from "next";
import Link from "next/link";

import { AUDIENCE_LABEL, CAMPAIGN_STATUS, fmtDateTime } from "@/components/admin/labels";
import {
  Empty,
  LinkButton,
  Notice,
  PageHeader,
  StatusBadge,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { listCampaigns } from "@/server/admin/queries";
import { isEmailConfigured } from "@/server/email/send";

export const metadata: Metadata = { title: "Utskick" };

export default async function AdminCampaignsPage() {
  await requireAdmin();
  const rows = await listCampaigns();

  return (
    <>
      <PageHeader
        title="Utskick"
        description="Mejl till klubben och prenumeranterna — drop-mejlet 24 timmar före, restock-varningen. Skriv, testa på er själva, skicka."
        actions={
          <LinkButton href="/admin/utskick/nytt" variant="primary">
            Nytt utskick
          </LinkButton>
        }
      />

      {!isEmailConfigured() ? (
        <div className="mb-5">
          <Notice tone="warn" title="Mejl skickas inte ännu">
            Ingen mejltjänst är kopplad (RESEND_API_KEY och EMAIL_FROM saknas). Du kan skriva och
            förhandsgranska utskick, men ett skickat utskick hamnar bara i mejlloggen.
          </Notice>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <Empty>
          Inga utskick ännu. Det första bör gå till klubben ett dygn innan nästa drop blir publik.
        </Empty>
      ) : (
        <TableWrap minWidth="40rem">
          <thead>
            <tr>
              <Th>Ämnesrad</Th>
              <Th>Målgrupp</Th>
              <Th>Status</Th>
              <Th right>Mottagare</Th>
              <Th>Skickat</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="transition hover:bg-white/[0.03]">
                <Td>
                  <Link href={`/admin/utskick/${c.id}`} className="font-medium text-ice hover:underline">
                    {c.subject}
                  </Link>
                </Td>
                <Td muted>{AUDIENCE_LABEL[c.audience] ?? c.audience}</Td>
                <Td>
                  <StatusBadge map={CAMPAIGN_STATUS} value={c.status} />
                </Td>
                <Td right>{c.status === "draft" ? "—" : c.recipientCount}</Td>
                <Td muted>{c.sentAt ? fmtDateTime(c.sentAt) : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </>
  );
}
