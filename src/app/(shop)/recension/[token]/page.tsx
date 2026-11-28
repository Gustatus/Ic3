import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ReviewForm } from "@/components/reviews/review-form";
import { isDbConfigured } from "@/server/db/client";
import { getReviewByToken } from "@/server/reviews";

export const metadata: Metadata = {
  title: "Lämna ett omdöme",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type PageProps = { params: { token: string } };

export default async function ReviewPage({ params }: PageProps) {
  if (!isDbConfigured) notFound();

  const found = /^[A-Za-z0-9_-]{8,80}$/.test(params.token)
    ? await getReviewByToken(params.token).catch((err) => {
        console.error("[recension] kunde inte läsa omdömeslänken", err);
        return null;
      })
    : null;

  if (!found) {
    return (
      <Shell>
        <span className="chip">Omdöme</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
          Länken fungerar inte.
        </h1>
        <p className="mt-5 text-base leading-relaxed text-ice-50/70">
          Den här omdömeslänken är ogiltig eller har gått ut. Öppna länken direkt
          från mejlet du fick av oss, så ska det fungera.
        </p>
        <Link href="/shop" className="btn btn-ghost mt-8">
          Till shoppen
        </Link>
      </Shell>
    );
  }

  const { review, productTitle, productHandle } = found;

  if (review.status !== "requested") {
    return (
      <Shell>
        <span className="chip">Omdöme</span>
        <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
          Tack — vi har ditt omdöme.
        </h1>
        <p className="mt-5 text-base leading-relaxed text-ice-50/70">
          Du har redan lämnat ett omdöme om {productTitle} via den här länken.
          Varje länk kan användas en gång.
        </p>
        <Link href={`/products/${productHandle}`} className="btn btn-ghost mt-8">
          Till produkten
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <span className="chip">Omdöme</span>
      <h1 className="mt-6 display-heading text-4xl text-ice-50 md:text-6xl">
        Hur blev det?
      </h1>
      <p className="mt-5 text-base leading-relaxed text-ice-50/70">
        Berätta vad du tycker om{" "}
        <span className="text-ice-50">{productTitle}</span>. Ärligt — bra som
        dåligt. Det tar en minut.
      </p>
      <ReviewForm
        token={review.token}
        productTitle={productTitle}
        defaultName={review.displayName ?? ""}
      />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative pb-24 pt-36 md:pt-40">
      <div className="mx-auto w-full max-w-xl px-6">{children}</div>
    </div>
  );
}
