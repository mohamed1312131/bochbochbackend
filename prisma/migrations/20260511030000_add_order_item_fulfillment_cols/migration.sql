-- AlterTable
-- Partial fulfillment (Feature 7). New columns are added with safe
-- defaults so existing rows are backfilled to PENDING and the order
-- model stays valid for v1 reporting.
ALTER TABLE "order_items"
  ADD COLUMN "fulfillment_status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "estimated_restock_date" TIMESTAMPTZ(6);
