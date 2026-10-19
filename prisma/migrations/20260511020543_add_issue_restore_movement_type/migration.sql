-- The stock_movements.type column has a CHECK constraint enumerating
-- valid type values (added in 20260504094016_add_sale_cancelled_movement_type).
-- Feature 4 (Lost/Damaged Flow) introduces 'ISSUE_RESTORE' which the
-- new IssueService writes when restoring stock for an open issue.
-- Drop and re-create the constraint with the new value included.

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
    'ISSUE_RESTORE'
  ));
