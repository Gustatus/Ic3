/**
 * The product catalogue, read from the shop's own database and shaped into
 * the same `Product` type the storefront pages already use — so the pages do
 * not care whether products come from here or from Shopify.
 */
import "server-only";

import { asc, eq, inArray } from "drizzle-orm";

import type { Collection, Product } from "@/lib/types";

import { getDb, type Db } from "./db/client";
import { collections, products, variants } from "./db/schema";
import { oreToAmount } from "./money";

type ProductRow = typeof products.$inferSelect;
type VariantRow = typeof variants.$inferSelect;

const money = (ore: number) => ({ amount: oreToAmount(ore), currencyCode: "SEK" });

/** At or below this many units the product page says "Bara N kvar". */
const LOW_STOCK_DISPLAY = 5;

export function toProduct(row: ProductRow, variantRows: VariantRow[]): Product {
  const active = variantRows
    .filter((v) => v.active)
    .sort((a, b) => a.position - b.position);
  const prices = active.map((v) => v.priceOre);
  const min = prices.length ? Math.min(...prices) : 0;
  const max = prices.length ? Math.max(...prices) : 0;

  const optionNames = row.optionNames.length
    ? row.optionNames
    : [...new Set(active.flatMap((v) => v.options.map((o) => o.name)))];
  const options = optionNames.map((name) => ({
    name,
    values: [
      ...new Set(
        active
          .map((v) => v.options.find((o) => o.name === name)?.value)
          .filter((v): v is string => Boolean(v)),
      ),
    ],
  }));

  const variantList = active.map((v) => {
    const available = v.stockOnHand - v.stockReserved;
    return {
      id: v.id,
      title: v.title,
      price: money(v.priceOre),
      availableForSale: available > 0,
      selectedOptions: v.options,
      image: row.images[0] ?? null,
      // Only disclosed when it is genuinely low — never the full stock count.
      ...(available > 0 && available <= LOW_STOCK_DISPLAY
        ? { quantityAvailable: available }
        : {}),
    };
  });

  return {
    id: row.id,
    handle: row.handle,
    title: row.title,
    description: row.description,
    tags: row.tags,
    collectionHandles: row.collectionHandles,
    priceRange: { minVariantPrice: money(min), maxVariantPrice: money(max) },
    featuredImage: row.images[0] ?? null,
    images: row.images,
    turntableImages: row.turntableImages ?? row.images,
    options,
    variants: variantList,
    availableForSale: variantList.some((v) => v.availableForSale),
    createdAt: row.createdAt.toISOString(),
    story: row.story ?? undefined,
  };
}

export async function dbGetProducts(db: Db = getDb()): Promise<Product[]> {
  const rows = await db
    .select()
    .from(products)
    .where(eq(products.status, "active"))
    .orderBy(asc(products.position), asc(products.createdAt));
  if (!rows.length) return [];
  const vs = await db
    .select()
    .from(variants)
    .where(
      inArray(
        variants.productId,
        rows.map((r) => r.id),
      ),
    );
  return rows.map((r) =>
    toProduct(
      r,
      vs.filter((v) => v.productId === r.id),
    ),
  );
}

export async function dbGetProduct(handle: string, db: Db = getDb()): Promise<Product | null> {
  const row = await db.query.products.findFirst({ where: eq(products.handle, handle) });
  if (!row || row.status !== "active") return null;
  const vs = await db.select().from(variants).where(eq(variants.productId, row.id));
  return toProduct(row, vs);
}

export async function dbGetCollections(db: Db = getDb()): Promise<Collection[]> {
  const [cols, prods] = await Promise.all([
    db.select().from(collections).orderBy(asc(collections.position)),
    db
      .select({ handle: products.handle, collectionHandles: products.collectionHandles })
      .from(products)
      .where(eq(products.status, "active")),
  ]);
  return cols.map((c) => ({
    id: c.handle,
    handle: c.handle,
    title: c.title,
    description: c.description,
    productHandles: prods
      .filter((p) => p.collectionHandles.includes(c.handle))
      .map((p) => p.handle),
  }));
}
