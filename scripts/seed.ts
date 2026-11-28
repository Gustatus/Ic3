/**
 * Puts the current product into the shop's own database.
 *
 *   npm run db:seed                 → creates/updates the product, stock untouched
 *   SEED_STOCK=25 npm run db:seed   → also sets the stock (only on first creation)
 *
 * Safe to run again: descriptive fields are refreshed, but an existing
 * product's stock is NEVER overwritten — the real count lives in the database
 * once the shop is running.
 */
import { eq } from "drizzle-orm";

import { mockCollections, mockProducts } from "../src/lib/mock-data";
import { closeDb, getDb } from "../src/server/db/client";
import { collections, products, stockMovements, variants } from "../src/server/db/schema";

const SKUS: Record<string, string> = {
  "drop-01-face-off-cap": "IC3-DROP01-CAP",
};
/**
 * Shipping weight per unit in grams — 700 g is what has been booked with
 * PostNord for one boxed cap. Change it in admin if the packaging changes.
 */
const WEIGHT_GRAMS = 700;

async function main() {
  const db = getDb();
  const initialStock = Number(process.env.SEED_STOCK ?? "0");

  for (const c of mockCollections) {
    await db
      .insert(collections)
      .values({ handle: c.handle, title: c.title, description: c.description })
      .onConflictDoUpdate({
        target: collections.handle,
        set: { title: c.title, description: c.description },
      });
  }

  for (const [position, p] of mockProducts.entries()) {
    const fields = {
      title: p.title,
      // The "Restock 1 augusti" line was launch copy and is no longer true.
      description: p.description.replace(/\s*Restock 1 augusti\.?/i, "").trim(),
      story: p.story?.replace(/\s*Restock av Face-Off Cap 1 augusti\.?/i, "").trim() ?? null,
      tags: p.tags,
      collectionHandles: p.collectionHandles ?? [],
      images: p.images,
      turntableImages: p.turntableImages ?? null,
      optionNames: p.options.map((o) => o.name),
      position,
    };
    const [row] = await db
      .insert(products)
      .values({ handle: p.handle, status: "active", ...fields })
      .onConflictDoUpdate({
        target: products.handle,
        set: { ...fields, updatedAt: new Date() },
      })
      .returning();

    for (const [i, v] of p.variants.entries()) {
      const sku =
        p.variants.length === 1
          ? (SKUS[p.handle] ?? p.handle.toUpperCase())
          : `${SKUS[p.handle] ?? p.handle.toUpperCase()}-${i + 1}`;
      const existing = await db.query.variants.findFirst({ where: eq(variants.sku, sku) });
      if (existing) {
        await db
          .update(variants)
          .set({
            title: v.title,
            options: v.selectedOptions,
            priceOre: Math.round(Number(v.price.amount) * 100),
            position: i,
            updatedAt: new Date(),
          })
          .where(eq(variants.id, existing.id));
        console.log(`  ${sku}: uppdaterad (lager orört: ${existing.stockOnHand} st)`);
        continue;
      }
      const [created] = await db
        .insert(variants)
        .values({
          productId: row.id,
          sku,
          title: v.title,
          options: v.selectedOptions,
          priceOre: Math.round(Number(v.price.amount) * 100),
          weightGrams: WEIGHT_GRAMS,
          stockOnHand: initialStock,
          position: i,
        })
        .returning();
      if (initialStock > 0) {
        await db.insert(stockMovements).values({
          variantId: created.id,
          delta: initialStock,
          balanceAfter: initialStock,
          reason: "import",
          note: "Startsaldo vid uppsättning",
          actor: "seed",
        });
      }
      console.log(`  ${sku}: skapad med ${initialStock} st i lager`);
    }
    console.log(`Produkt: ${row.title}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
