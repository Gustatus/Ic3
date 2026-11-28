import type { Metadata } from "next";
import Link from "next/link";

import { ActionButton, ActionForm, SubmitButton } from "@/components/admin/action-form";
import { fmtDateTime, REVIEW_STATUS } from "@/components/admin/labels";
import {
  Badge,
  Card,
  Empty,
  inputCls,
  linkCls,
  Notice,
  PageHeader,
  StatusBadge,
} from "@/components/admin/ui";
import { moderateReviewAction, replyReviewAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { countReviewRequests, listReviews } from "@/server/admin/queries";

export const metadata: Metadata = { title: "Omdömen" };

function Stars({ rating }: { rating: number | null }) {
  const n = Math.max(0, Math.min(5, rating ?? 0));
  return (
    <span className="whitespace-nowrap text-base tracking-wide" aria-label={`${n} av 5`}>
      <span className="text-ice">{"★".repeat(n)}</span>
      <span className="text-ice-50/20">{"★".repeat(5 - n)}</span>
    </span>
  );
}

export default async function AdminReviewsPage() {
  await requireAdmin();
  const [rows, outstanding] = await Promise.all([listReviews(), countReviewRequests()]);
  const pending = rows.filter((r) => r.review.status === "pending").length;

  return (
    <>
      <PageHeader
        title="Omdömen"
        description={`${pending} väntar på granskning. ${outstanding} förfrågningar är skickade men inte besvarade.`}
      />

      <div className="mb-5">
        <Notice>
          Ett omdöme kan bara skrivas via länken i mejlet som går ut efter leverans, så alla omdömen
          är verifierade köp. Inget visas på produktsidan förrän du godkänt det. Avvisa bara sådant
          som är stötande, innehåller personuppgifter eller inte handlar om produkten — att sålla
          bort negativa omdömen är vilseledande marknadsföring.
        </Notice>
      </div>

      {rows.length === 0 ? (
        <Empty>
          Inga omdömen ännu. Kunder får en förfrågan några dagar efter att paketet levererats.
        </Empty>
      ) : (
        <ul className="flex flex-col gap-4">
          {rows.map(({ review, productTitle, productHandle, orderNumber, orderId }) => (
            <li key={review.id}>
              <Card tone={review.status === "pending" ? "accent" : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Stars rating={review.rating} />
                      <StatusBadge map={REVIEW_STATUS} value={review.status} />
                      {review.verified ? <Badge tone="muted">Verifierat köp</Badge> : null}
                    </div>
                    {review.title ? (
                      <p className="mt-2 text-sm font-semibold text-ice-50">{review.title}</p>
                    ) : null}
                    {review.body ? (
                      <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ice-50/80">
                        {review.body}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm italic text-ice-50/40">Bara betyg, ingen text.</p>
                    )}
                    <p className="mt-2 text-xs text-ice-50/45">
                      {review.displayName || "Kund"} · {fmtDateTime(review.submittedAt)} ·{" "}
                      <a
                        href={`/products/${productHandle}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={linkCls}
                      >
                        {productTitle}
                      </a>
                      {orderNumber && orderId ? (
                        <>
                          {" "}
                          ·{" "}
                          <Link href={`/admin/ordrar/${orderId}`} className={linkCls}>
                            order #{orderNumber}
                          </Link>
                        </>
                      ) : null}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {review.status !== "approved" ? (
                      <ActionButton
                        action={moderateReviewAction}
                        hidden={{ reviewId: review.id, status: "approved" }}
                        variant="primary"
                        pendingLabel="Publicerar…"
                      >
                        Godkänn och publicera
                      </ActionButton>
                    ) : null}
                    {review.status !== "rejected" ? (
                      <ActionButton
                        action={moderateReviewAction}
                        hidden={{ reviewId: review.id, status: "rejected" }}
                        confirm={
                          review.status === "approved"
                            ? "Ta bort omdömet från produktsidan?"
                            : "Avvisa omdömet? Det visas då aldrig på sajten."
                        }
                      >
                        {review.status === "approved" ? "Avpublicera" : "Avvisa"}
                      </ActionButton>
                    ) : null}
                  </div>
                </div>

                <details className="mt-3 border-t border-white/10 pt-3" open={Boolean(review.reply)}>
                  <summary className="cursor-pointer text-sm text-ice hover:underline">
                    {review.reply ? "Ert svar" : "Svara offentligt"}
                  </summary>
                  <ActionForm
                    action={replyReviewAction}
                    hidden={{ reviewId: review.id }}
                    className="mt-2"
                  >
                    <textarea
                      name="reply"
                      rows={3}
                      maxLength={1000}
                      defaultValue={review.reply ?? ""}
                      placeholder="Visas under omdömet på produktsidan, undertecknat IC3."
                      className={inputCls}
                    />
                    <div className="mt-2">
                      <SubmitButton variant="ghost" pendingLabel="Sparar…">
                        Spara svar
                      </SubmitButton>
                    </div>
                  </ActionForm>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
