-- Add SALE_CANCELLED to the stock_movements.type CHECK constraint.
-- Used by chunk 10-D-1 when an order transitions to CANCELLED:
-- the per-item stock restore is recorded as a positive-quantity
-- SALE_CANCELLED movement so cancellations remain auditable
-- separately from RETURN movements (different business event,
-- different reporting bucket).

ALTER TABLE "stock_movements"
  DROP CONSTRAINT "stock_movements_type_check";

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_type_check" CHECK (type IN (
    'SALE',
    'SALE_CANCELLED',
    'RETURN',
    'ADJUSTMENT',
    'RESTOCK',
    'DAMAGE',
    'THEFT',
    'RECOUNT',
    'INITIAL',
    'BUNDLE_ASSEMBLY',
    'MARKETING_GIFT',
    'PERSONAL_USE',
    'SAMPLE'
  ));
