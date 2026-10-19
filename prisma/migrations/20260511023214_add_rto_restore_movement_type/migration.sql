-- Feature 6 (RTO Tracking) introduces 'RTO_RESTORE' as a stock_movements
-- type written when an RTO_RECEIVED transition restores the goods.
-- Drop and re-add the existing CHECK constraint to include it.
-- Same pattern as 20260511020543_add_issue_restore_movement_type.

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
    'SAMPLE',
    'ISSUE_RESTORE',
    'RTO_RESTORE'
  ));
