-- Fix Order.status column default from CONFIRMED to PENDING
-- Authored manually due to DB drift; safe, no data loss
ALTER TABLE "orders" ALTER COLUMN "status" SET DEFAULT 'PENDING';
