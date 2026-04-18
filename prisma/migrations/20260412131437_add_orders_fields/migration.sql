-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "address" TEXT,
ADD COLUMN     "city" VARCHAR(100),
ADD COLUMN     "governorate" VARCHAR(100);

-- AlterTable
ALTER TABLE "notification_preferences" ALTER COLUMN "quiet_hours_end" SET DEFAULT '08:00'::time,
ALTER COLUMN "quiet_hours_start" SET DEFAULT '22:00'::time;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "discount_amount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "returns" ADD COLUMN     "return_shipping_cost" INTEGER NOT NULL DEFAULT 0;
