/**
 * Mailings to the club / subscribers — the replacement for Shopify Email.
 *
 * Sending queues one job per recipient. Consent is checked again when each
 * job runs, and every mail carries an unsubscribe link, so an opt-out that
 * happens mid-send is respected.
 */
import "server-only";

import { and, eq } from "drizzle-orm";

import { audienceCustomers, type Audience } from "./customers";
import { getDb, type Db } from "./db/client";
import { campaigns } from "./db/schema";
import { sendEmail } from "./email/send";
import { campaignMail } from "./email/templates";
import { siteUrl } from "./jobs/handlers";
import { enqueue } from "./jobs/queue";
import { getSettings } from "./settings";

export type CampaignRow = typeof campaigns.$inferSelect;

/** Render a campaign exactly as a recipient would see it. */
export async function previewCampaign(campaign: CampaignRow, db: Db = getDb()) {
  const ctx = { settings: await getSettings(db), siteUrl: siteUrl() };
  return campaignMail(ctx, campaign, `${ctx.siteUrl}/avregistrera/exempel`);
}

/** Send one copy to the shop's own address to check it in a real inbox. */
export async function sendCampaignTest(campaignId: string, db: Db = getDb()): Promise<string> {
  const campaign = await db.query.campaigns.findFirst({ where: eq(campaigns.id, campaignId) });
  if (!campaign) throw new Error("Utskicket finns inte.");
  const settings = await getSettings(db);
  const mail = await previewCampaign(campaign, db);
  await sendEmail(
    {
      to: settings.notifyEmail,
      ...mail,
      subject: `[TEST] ${mail.subject}`,
      template: "campaign_test",
      campaignId: campaign.id,
    },
    db,
  );
  return settings.notifyEmail;
}

/** Queue the campaign to its audience. A campaign can be sent once. */
export async function sendCampaign(
  campaignId: string,
  db: Db = getDb(),
): Promise<{ recipients: number }> {
  const [claimed] = await db
    .update(campaigns)
    .set({ status: "sending", updatedAt: new Date() })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.status, "draft")))
    .returning();
  if (!claimed) throw new Error("Utskicket är redan skickat eller finns inte.");

  const recipients = await audienceCustomers(claimed.audience as Audience, db);
  for (const customer of recipients) {
    await enqueue(db, {
      type: "campaign.send",
      payload: { campaignId, customerId: customer.id },
      dedupeKey: `campaign:${campaignId}:${customer.id}`,
      maxAttempts: 5,
    });
  }
  await db
    .update(campaigns)
    .set({
      status: "sent",
      sentAt: new Date(),
      recipientCount: recipients.length,
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, campaignId));
  return { recipients: recipients.length };
}
