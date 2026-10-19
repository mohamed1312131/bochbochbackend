-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "rto_reason" VARCHAR(20),
ADD COLUMN     "rto_received_at" TIMESTAMPTZ(6);
