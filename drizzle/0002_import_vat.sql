-- VAT on orders imported from Shopify. Shopify's tax collection was off, so the
-- history came in with vat_ore = 0. A VAT-registered shop sells at prices that
-- include 25 % VAT: book that share of what the customer paid as VAT. The
-- amounts paid are not touched. Runs once; orders that already have VAT, and
-- shops set as not VAT-registered, are left alone.
UPDATE "orders"
SET "vat_ore" = round("total_ore" * 2500.0 / 12500)::integer,
    "updated_at" = now()
WHERE "source" = 'import'
  AND "vat_ore" = 0
  AND "total_ore" > 0
  AND coalesce((SELECT ("value"->>'vatRegistered')::boolean FROM "settings" WHERE "key" = 'shop'), true);
