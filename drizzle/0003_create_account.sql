ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "create_account" boolean DEFAULT false NOT NULL;
