-- Catch-up migration for schema items present in prisma/schema.prisma
-- but missing from the migrations history. The dev DB had these added
-- out-of-band (manual psql sessions during development); freshly-built
-- DBs (test, staging, prod) lacked them and 500'd on the first
-- /api/v1/orders POST.
--
-- All operations are idempotent (IF NOT EXISTS) so applying to the dev
-- DB is a no-op.

ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "default_discount_amount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "idx_campaigns_user" ON "ad_campaigns" ("user_id");

CREATE INDEX IF NOT EXISTS "idx_customers_user_phone" ON "customers" ("user_id", "phone");
