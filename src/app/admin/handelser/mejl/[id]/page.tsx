import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EMAIL_STATUS, fmtDateTime, TEMPLATE_LABEL } from "@/components/admin/labels";
import {
  Card,
  DefList,
  HtmlPreview,
  Notice,
  PageHeader,
  StatusBadge,
} from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { getEmailForPreview } from "@/server/admin/queries";

export const metadata: Metadata = { title: "Mejl" };

export default async function AdminEmailPreviewPage({ params }: { params: { id: string } }) {
  await requireAdmin();
  const mail = await getEmailForPreview(params.id);
  if (!mail) notFound();

  return (
    <>
      <PageHeader
        back={{ href: "/admin/handelser", label: "Händelser" }}
        title={mail.subject}
        actions={<StatusBadge map={EMAIL_STATUS} value={mail.status} />}
      />
      <div className="grid gap-4 xl:grid-cols-[20rem_1fr]">
        <Card title="Om mejlet">
          <DefList
            rows={[
              ["Typ", TEMPLATE_LABEL[mail.template] ?? mail.template],
              ["Till", mail.toAddress],
              ["Skapat", fmtDateTime(mail.createdAt)],
            ]}
          />
          {mail.error ? <p className="mt-3 text-sm text-ember">{mail.error}</p> : null}
        </Card>
        {mail.html ? (
          <HtmlPreview html={mail.html} title={mail.subject} height={760} />
        ) : (
          <Notice>
            Innehållet sparas bara för mejl som inte kunde skickas (ingen mejltjänst kopplad). Det
            här mejlet gick ut på riktigt och finns hos mottagaren.
          </Notice>
        )}
      </div>
    </>
  );
}
