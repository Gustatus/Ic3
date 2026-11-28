import { Stars } from "./stars";

export type ProductReview = {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  displayName: string;
  verified: boolean;
  reply: string | null;
  submittedAt: string;
};

const dateFmt = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "long",
  day: "numeric",
});

/**
 * Published reviews for a product. Renders nothing when there are none —
 * no empty stars, no "be the first" filler.
 */
export function ProductReviews({
  reviews,
  summary,
}: {
  reviews: ProductReview[];
  summary: { count: number; average: number };
}) {
  if (!summary.count || !reviews.length) return null;
  const average = summary.average.toFixed(1).replace(".", ",");

  return (
    <section aria-labelledby="omdomen" className="section">
      <div className="container-x">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b border-white/10 pb-8">
          <div>
            <h2 id="omdomen" className="display-heading text-3xl text-ice-50 md:text-5xl">
              Omdömen
            </h2>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-ice-50/55">
              Omdömena kommer från kunder som har köpt produkten hos oss. De lämnas
              via en personlig länk efter leverans och granskas innan de publiceras.
            </p>
          </div>
          <div className="flex items-center gap-4">
            <span className="display-heading text-5xl text-ice-50">{average}</span>
            <div>
              <Stars rating={summary.average} size={20} />
              <p className="mt-1 text-xs uppercase tracking-[0.2em] text-ice-50/50">
                {summary.count} {summary.count === 1 ? "omdöme" : "omdömen"}
              </p>
            </div>
          </div>
        </div>

        <ul className="mt-8 grid gap-6 md:grid-cols-2">
          {reviews.map((review) => (
            <li
              key={review.id}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Stars rating={review.rating} />
                <time
                  dateTime={review.submittedAt}
                  className="text-xs text-ice-50/40"
                >
                  {dateFmt.format(new Date(review.submittedAt))}
                </time>
              </div>
              {review.title ? (
                <h3 className="mt-4 font-display text-lg uppercase tracking-[0.08em] text-ice-50">
                  {review.title}
                </h3>
              ) : null}
              {review.body ? (
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ice-50/75">
                  {review.body}
                </p>
              ) : null}
              <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ice-50/55">
                <span className="text-ice-50/85">{review.displayName}</span>
                {review.verified ? (
                  <span className="rounded-full border border-ice/30 px-2 py-0.5 uppercase tracking-[0.18em] text-ice">
                    Verifierat köp
                  </span>
                ) : null}
              </p>
              {review.reply ? (
                <div className="mt-4 border-l-2 border-ice/40 pl-4">
                  <p className="text-[0.65rem] uppercase tracking-[0.25em] text-ice">
                    Svar från IC3
                  </p>
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-ice-50/70">
                    {review.reply}
                  </p>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
