-- AlterTable
-- Guard: column was added directly to DB outside Prisma history.
-- IF NOT EXISTS ensures shadow-DB replay works; no-op on real DB.
ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "default_discount_expires_at" TIMESTAMP(3);
ALTER TABLE "customers" ALTER COLUMN "default_discount_expires_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'PENDING';

-- Guards: these columns were added to the real DB outside Prisma history.
-- IF NOT EXISTS ensures shadow-DB replay works; no-op on real DB.
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "order_number" VARCHAR(50),
  ADD COLUMN IF NOT EXISTS "ad_spend" INTEGER NOT NULL DEFAULT 0;

