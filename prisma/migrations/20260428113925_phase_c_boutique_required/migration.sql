-- Phase C Run 2 — promote boutique_id to NOT NULL on 13 columns,
-- denormalize boutique_id onto product_variants, reshape 5 unique
-- constraints from user-scoped to boutique-scoped.
--
-- Pre-flight (run separately, all returned 0): no duplicates that
-- would violate the new uniques, no NULL boutique_id on the 13 tables.

-- ─── 1. ProductVariant denormalization ─────────────────────────────
-- Add nullable, backfill from products.boutique_id, then SET NOT NULL.

ALTER TABLE "product_variants" ADD COLUMN "boutique_id" UUID;

UPDATE "product_variants" pv
SET boutique_id = p.boutique_id
FROM "products" p
WHERE pv.product_id = p.id
  AND pv.boutique_id IS NULL;

ALTER TABLE "product_variants" ALTER COLUMN "boutique_id" SET NOT NULL;

-- ─── 2. Drop old foreign keys (re-added as RESTRICT below) ─────────

ALTER TABLE "ad_campaigns" DROP CONSTRAINT "ad_campaigns_boutique_id_fkey";
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_boutique_id_fkey";
ALTER TABLE "ai_sessions" DROP CONSTRAINT "ai_sessions_boutique_id_fkey";
ALTER TABLE "attribute_definitions" DROP CONSTRAINT "attribute_definitions_boutique_id_fkey";
ALTER TABLE "brand_voice_profiles" DROP CONSTRAINT "brand_voice_profiles_boutique_id_fkey";
ALTER TABLE "customers" DROP CONSTRAINT "customers_boutique_id_fkey";
ALTER TABLE "notification_cooldowns" DROP CONSTRAINT "notification_cooldowns_boutique_id_fkey";
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_boutique_id_fkey";
ALTER TABLE "orders" DROP CONSTRAINT "orders_boutique_id_fkey";
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_boutique_id_fkey";
ALTER TABLE "products" DROP CONSTRAINT "products_boutique_id_fkey";
ALTER TABLE "stock_alert_settings" DROP CONSTRAINT "stock_alert_settings_boutique_id_fkey";
ALTER TABLE "weekly_summaries" DROP CONSTRAINT "weekly_summaries_boutique_id_fkey";

-- ─── 3. Drop old user-scoped unique indexes ─────────────────────────

DROP INDEX IF EXISTS "attribute_definitions_user_id_category_name_key";
DROP INDEX IF EXISTS "notification_cooldowns_user_id_notification_type_entity_id_key";
DROP INDEX IF EXISTS "idx_orders_number";
DROP INDEX IF EXISTS "product_variants_sku_key";
DROP INDEX IF EXISTS "weekly_summaries_user_id_week_start_key";

-- ─── 4. SET NOT NULL on the 13 boutique_id columns ─────────────────

ALTER TABLE "ad_campaigns" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "ai_generations" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "ai_sessions" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "attribute_definitions" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "brand_voice_profiles" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "customers" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "notification_cooldowns" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "notifications" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "orders" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "processed_images" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "products" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "stock_alert_settings" ALTER COLUMN "boutique_id" SET NOT NULL;
ALTER TABLE "weekly_summaries" ALTER COLUMN "boutique_id" SET NOT NULL;

-- ─── 5. New boutique-scoped unique indexes ─────────────────────────

CREATE UNIQUE INDEX "attribute_definitions_boutique_id_category_name_key" ON "attribute_definitions"("boutique_id", "category", "name");
CREATE UNIQUE INDEX "notification_cooldowns_boutique_id_notification_type_entity_key" ON "notification_cooldowns"("boutique_id", "notification_type", "entity_id");
CREATE UNIQUE INDEX "idx_orders_boutique_number" ON "orders"("boutique_id", "order_number");
CREATE INDEX "product_variants_boutique_id_idx" ON "product_variants"("boutique_id");
CREATE UNIQUE INDEX "product_variants_boutique_id_sku_key" ON "product_variants"("boutique_id", "sku");
CREATE UNIQUE INDEX "weekly_summaries_boutique_id_week_start_key" ON "weekly_summaries"("boutique_id", "week_start");

-- ─── 6. Re-add foreign keys with ON DELETE RESTRICT ─────────────────
-- (NOT NULL columns can't use SET NULL on parent delete.)

ALTER TABLE "products" ADD CONSTRAINT "products_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "attribute_definitions" ADD CONSTRAINT "attribute_definitions_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_alert_settings" ADD CONSTRAINT "stock_alert_settings_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "brand_voice_profiles" ADD CONSTRAINT "brand_voice_profiles_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ai_sessions" ADD CONSTRAINT "ai_sessions_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "processed_images" ADD CONSTRAINT "processed_images_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "weekly_summaries" ADD CONSTRAINT "weekly_summaries_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_cooldowns" ADD CONSTRAINT "notification_cooldowns_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
