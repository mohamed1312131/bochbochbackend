-- Add is_backorder flag to order_items for chunk 10-D-2.
-- Decided server-side at order create time based on
-- (qty > available, variant.backorder_enabled). Frozen for the
-- order's lifetime — cancel/deliver/return paths read this flag
-- to choose between the on-hand restoration path and the
-- backordered_quantity adjustment path.
--
-- Partial index on `is_backorder = true` keeps the index small —
-- the vast majority of order_items are in-stock and don't need
-- to participate in the "show me all open backorder lines"
-- queries the partial index serves.

ALTER TABLE "order_items"
  ADD COLUMN "is_backorder" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "idx_order_items_is_backorder"
  ON "order_items" ("is_backorder")
  WHERE "is_backorder" = true;
