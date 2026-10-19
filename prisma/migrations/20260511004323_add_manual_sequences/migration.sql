-- Application-managed sequences referenced by raw SQL in:
--   src/modules/products/sku/sku.service.ts (sku_sequence)
--   src/modules/orders/orders.service.ts   (order_sequence)
--
-- Previously created manually via psql on the dev DB and never captured
-- in a Prisma migration → fresh DB setups (test, staging, prod) failed
-- on the first product create / order create with `relation "..." does
-- not exist`. Idempotent — IF NOT EXISTS keeps existing sequences in
-- place with their current `last_value`.

CREATE SEQUENCE IF NOT EXISTS sku_sequence START 1 INCREMENT 1;
CREATE SEQUENCE IF NOT EXISTS order_sequence START 1 INCREMENT 1;
