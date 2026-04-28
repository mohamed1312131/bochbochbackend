-- AlterTable
ALTER TABLE "customers" ALTER COLUMN "default_discount_expires_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'PENDING';

