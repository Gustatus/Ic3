/**
 * The storefront's single door to the product catalogue.
 *
 * Pages import getProducts / getProduct / getCollections from here and never
 * from a specific backend. Which backend answers is decided by
 * NEXT_PUBLIC_SHOP_BACKEND (see ./backend.ts):
 *   - "shopify": the Shopify Storefront API, unchanged.
 *   - "own":     this site's own database.
 *
 * If the own database cannot be reached, the catalogue falls back to the
 * local placeholder products — visible, but not purchasable — so an outage
 * shows a closed shop instead of a broken site.
 *
 * Server-only.
 */
import "server-only";

import { isOwnBackend } from "./backend";
import { mockCollections, mockProducts } from "./mock-data";
import * as shopify from "./shopify";
import type { Collection, Product } from "./types";

function placeholderCatalog(): Product[] {
  return mockProducts.map((p) => ({
    ...p,
    availableForSale: false,
    variants: p.variants.map((v) => ({ ...v, availableForSale: false })),
    isPlaceholder: true,
  }));
}

/** Strips separators so "face-off-cap" and "ic3_faceoffcap" compare equal. */
function slugKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export async function getProducts(): Promise<Product[]> {
  if (!isOwnBackend) return shopify.getProducts();
  try {
    const { dbGetProducts } = await import("@/server/catalog");
    const { withDbRetry } = await import("@/server/db/retry");
    const products = await withDbRetry(dbGetProducts, { label: "catalog" });
    if (products.length) return products;
    console.warn("[catalog] Databasen har inga aktiva produkter — visar platshållare.");
  } catch (err) {
    console.error("[catalog] Databasen svarar inte — visar platshållare utan köpmöjlighet.", err);
  }
  return placeholderCatalog();
}

export async function getProduct(handle: string): Promise<Product | null> {
  if (!isOwnBackend) return shopify.getProduct(handle);
  const all = await getProducts();
  const exact = all.find((p) => p.handle === handle);
  if (exact) return exact;
  // Old links may carry a slightly different handle; widen only to a
  // suffixed one so a short handle cannot swallow unrelated requests.
  const wanted = slugKey(handle);
  if (wanted.length < 4) return null;
  return (
    all.find((p) => slugKey(p.handle) === wanted) ??
    all.find((p) => slugKey(p.handle).startsWith(wanted)) ??
    null
  );
}

export async function getCollections(): Promise<Collection[]> {
  if (!isOwnBackend) return shopify.getCollections();
  try {
    const { dbGetCollections } = await import("@/server/catalog");
    const collections = await dbGetCollections();
    if (collections.length) return collections;
  } catch (err) {
    console.error("[catalog] Kunde inte läsa kollektioner", err);
  }
  return mockCollections;
}

export async function getCollection(handle: string): Promise<Collection | null> {
  const all = await getCollections();
  return all.find((c) => c.handle === handle) ?? null;
}
