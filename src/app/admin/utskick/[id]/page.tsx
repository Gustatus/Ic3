import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CampaignEditor, type CampaignFields } from "@/components/admin/campaign-editor";
import { AUDIENCE_LABEL, EMAIL_STATUS, fmtDateTime } from "@/components/admin/labels";
import { Badge, Card, DefList, HtmlPreview, PageHeader } from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { getCampaign, getCampaignDelivery } from "@/server/admin/queries";
import { previewCampaign } from "@/server/campaigns";
import { audienceCustomers } from "@/server/customers";
import { isEmailConfigured } from "@/server/email/send";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Utskick" };

const EMPTY: CampaignFields = {
  subject: "",
  preheader: "",
  heading: "",
  body: "",
  ctaLabel: "",
  ctaUrl: "",
  audience: "club",
};

export default async function AdminCampaignPage({ params }: { params: { id: string } }) {
  await requireAdmin();
  const isNew = params.id === "nytt";
  const campaign = isNew ? null : await getCampaign(params.id);
  if (!isNew && !campaign) notFound();

  // Ett skickat utskick är skrivskyddat: visa vad som gick ut och hur det gick.
  if (campaign && campaign.status !== "draft") {
    const [mail, delivery] = await Promise.all([
      previewCampaign(campaign),
      getCampaignDelivery(campaign.id),
    ]);
    return (
      <>
        <PageHeader
          back={{ href: "/admin/utskick", label: "Alla utskick" }}
          title={campaign.subject}
          description="Det här utskicket är skickat och kan inte ändras."
          actions={<Badge tone="ok">Skickat</Badge>}
        />
        <div className="grid gap-4 xl:grid-cols-[22rem_1fr]">
          <Card title="Så gick det">
            <DefList
              rows={[
                ["Skickat", fmtDateTime(campaign.sentAt)],
                ["Målgrupp", AUDIENCE_LABEL[campaign.audience] ?? campaign.audience],
                ["Mottagare", String(campaign.recipientCount)],
                ...Object.entries(delivery.byStatus).map(
                  ([status, n]) =>
                    [EMAIL_STATUS[status]?.label ?? status, String(n)] as [string, string],
                ),
                ["Väntar i kön", String(delivery.waiting)],
              ]}
            />
            <p className="mt-3 text-xs leading-relaxed text-ice-50/45">
              Den som avregistrerade sig mellan köandet och sändningen hoppades över — därför kan
              antalet skickade vara lägre än antalet mottagare.
            </p>
          </Card>
          <HtmlPreview html={mail.html} title="Det skickade utskicket" height={720} />
        </div>
      </>
    );
  }

  const [club, subscribers, buyers, settings] = await Promise.all([
    audienceCustomers("club"),
    audienceCustomers("subscribers"),
    audienceCustomers("buyers"),
    getSettings(),
  ]);

  const initial: CampaignFields = campaign
    ? {
        subject: campaign.subject,
        preheader: campaign.preheader,
        heading: campaign.heading,
        body: campaign.body,
        ctaLabel: campaign.ctaLabel ?? "",
        ctaUrl: campaign.ctaUrl ?? "",
        audience: campaign.audience,
      }
    : EMPTY;

  return (
    <>
      <PageHeader
        back={{ href: "/admin/utskick", label: "Alla utskick" }}
        title={campaign ? "Redigera utskick" : "Nytt utskick"}
        description="Löftet till klubben: de får länken 24 timmar före alla andra. Skicka det här ett dygn innan ni lägger ut något publikt."
      />
      <CampaignEditor
        // Ny nyckel när utkastet fått ett id, så att formuläret läser in det sparade.
        key={campaign?.id ?? "nytt"}
        id={campaign?.id ?? null}
        initial={initial}
        counts={{ club: club.length, subscribers: subscribers.length, buyers: buyers.length }}
        notifyEmail={settings.notifyEmail}
        emailConfigured={isEmailConfigured()}
      />
    </>
  );
}
