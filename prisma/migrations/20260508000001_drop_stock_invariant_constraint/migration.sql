-- Drop the overly strict constraint that prevents committed_quantity > on_hand_quantity.
-- The bundle/sale model decrements on_hand and increments committed atomically at order create,
-- which legitimately produces on_hand < committed until delivery clears committed.
-- pv_non_negative_on_hand (CHECK on_hand_quantity >= 0) already guards against negative stock.
ALTER TABLE product_variants DROP CONSTRAINT IF EXISTS pv_stock_invariant;
