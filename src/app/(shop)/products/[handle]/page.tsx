import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ProductCard } from "@/components/product-card";
import { ProductView } from "@/components/product/product-view";
import {
  ProductReviews,
  type ProductReview,
} from "@/components/reviews/product-reviews";
import { isOwnBackend } from "@/lib/backend";
import { getProduct, getProducts } from "@/lib/catalog";
import { RELEASE_DATE, isReleased, siteConfig } from "@/lib/site";

type PageProps = {
  params: { handle: string };
};

export const revalidate = 60;

export async function generateStaticParams() {
  const products = await getProducts();
  return products.map((p) => ({ handle: p.handle }));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const product = await getProduct(params.handle);
  if (!product) return {};
  return {
    title: product.title,
    description: product.description,
    alternates: { canonical: `/products/${product.handle}` },
    openGraph: {
      title: product.title,
      description: product.description,
      images: product.featuredImage
        ? [{ url: product.featuredImage.url }]
        : undefined,
    },
  };
}

export default async function ProductPage({ params }: PageProps) {
  const [product, all] = await Promise.all([
    getProduct(params.handle),
    getProducts(),
  ]);
  if (!product) notFound();
  // getProduct kan lösa en omdöpt produkt via närmaste matchning — skicka
  // besökaren vidare till den kanoniska URL:en istället för att svara på båda.
  if (product.handle !== params.handle) {
    redirect(`/products/${product.handle}`);
  }
  const related = all
    .filter(
      (p) =>
        p.handle !== product.handle &&
        p.collectionHandles?.some((h) =>
          product.collectionHandles?.includes(h),
        ),
    )
    .slice(0, 4);
  if (related.length < 3) {
    related.push(
      ...all
        .filter((p) => p.handle !== product.handle && !related.includes(p))
        .slice(0, 4 - related.length),
    );
  }

  // Omdömen finns bara i den egna butiken, och bara för riktiga produkter
  // (platshållare har inget id i databasen). Ett fel här får aldrig fälla
  // produktsidan — då visas den helt enkelt utan omdömen.
  let reviews: ProductReview[] = [];
  let reviewSummary = { count: 0, average: 0 };
  if (isOwnBackend && !product.isPlaceholder) {
    try {
      const { listApprovedReviews, ratingSummary } = await import("@/server/reviews");
      [reviews, reviewSummary] = await Promise.all([
        listApprovedReviews(product.id),
        ratingSummary(product.id),
      ]);
    } catch (err) {
      console.error("[product] kunde inte läsa omdömen", err);
    }
  }

  const structured = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: product.description,
    image: product.images.map((i) =>
      i.url.startsWith("http") ? i.url : `${siteConfig.url}${i.url}`,
    ),
    // Bara när det finns publicerade omdömen — ett betyg utan omdömen bakom
    // sig är vilseledande och kan ge en straffad rich-result.
    ...(reviewSummary.count > 0
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: reviewSummary.average,
            reviewCount: reviewSummary.count,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers: {
      "@type": "Offer",
      url: `${siteConfig.url}/products/${product.handle}`,
      priceCurrency: product.priceRange.minVariantPrice.currencyCode,
      price: product.priceRange.minVariantPrice.amount,
      // Före releasen går det inte att beställa — då är "InStock" felaktigt och
      // kan ge en straffad rich-result i Google. PreOrder speglar väntelistan.
      availability: !isReleased()
        ? "https://schema.org/PreOrder"
        : product.availableForSale
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
      availabilityStarts: RELEASE_DATE.toISOString(),
    },
  };

  return (
    <div className="relative pb-24 pt-32">
      <div className="container-x px-6 md:px-10">
        <nav
          aria-label="Breadcrumb"
          className="mb-10 flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.3em] text-ice-50/50"
        >
          <Link href="/" className="hover:text-ice">
            Hem
          </Link>
          <span aria-hidden>/</span>
          <Link href="/shop" className="hover:text-ice">
            Shop
          </Link>
          <span aria-hidden>/</span>
          <span className="text-ice-50">{product.title}</span>
        </nav>
        <ProductView product={product} />
      </div>

      <ProductReviews reviews={reviews} summary={reviewSummary} />

      {related.length ? (
        <section className="section">
          <div className="container-x">
            <div className="mb-10 flex items-end justify-between">
              <h2 className="display-heading text-3xl text-ice-50 md:text-5xl">
                Fortsätt shoppa
              </h2>
              <Link
                href="/shop"
                className="font-display text-xs uppercase tracking-[0.25em] text-ice hover:text-ice-200"
              >
                Se allt →
              </Link>
            </div>
            <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {related.slice(0, 4).map((p, i) => (
                <ProductCard key={p.id} product={p} index={i} />
              ))}
            </div>
          </div>
        </section>
      ) : null}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structured) }}
      />
    </div>
  );
}
