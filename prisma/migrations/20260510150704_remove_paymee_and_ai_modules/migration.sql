-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_product_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_session_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_generations" DROP CONSTRAINT "ai_generations_user_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_session_photos" DROP CONSTRAINT "ai_session_photos_analyze_generation_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_session_photos" DROP CONSTRAINT "ai_session_photos_enhance_generation_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_session_photos" DROP CONSTRAINT "ai_session_photos_session_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_sessions" DROP CONSTRAINT "ai_sessions_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_sessions" DROP CONSTRAINT "ai_sessions_product_id_fkey";

-- DropForeignKey
ALTER TABLE "ai_sessions" DROP CONSTRAINT "ai_sessions_user_id_fkey";

-- DropForeignKey
ALTER TABLE "boutique_stock_settings" DROP CONSTRAINT "boutique_stock_settings_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "brand_voice_profiles" DROP CONSTRAINT "brand_voice_profiles_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "brand_voice_profiles" DROP CONSTRAINT "brand_voice_profiles_user_id_fkey";

-- DropForeignKey
ALTER TABLE "bundle_components" DROP CONSTRAINT "bundle_components_bundle_id_fkey";

-- DropForeignKey
ALTER TABLE "bundle_components" DROP CONSTRAINT "bundle_components_component_id_fkey";

-- DropForeignKey
ALTER TABLE "categories" DROP CONSTRAINT "categories_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "goals" DROP CONSTRAINT "goals_boutique_fk";

-- DropForeignKey
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_product_id_fkey";

-- DropForeignKey
ALTER TABLE "processed_images" DROP CONSTRAINT "processed_images_user_id_fkey";

-- DropForeignKey
ALTER TABLE "products" DROP CONSTRAINT "products_category_id_fkey";

-- DropForeignKey
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_boutique_id_fkey";

-- DropForeignKey
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_created_by_user_id_fkey";

-- DropForeignKey
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_product_id_fkey";

-- DropForeignKey
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_variant_id_fkey";

-- DropForeignKey
ALTER TABLE "subscriptions" DROP CONSTRAINT "subscriptions_last_payment_fk";

-- AlterTable
ALTER TABLE "boutique_stock_settings" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "bundle_components" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "categories" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "goals" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payments" DROP COLUMN "paymee_raw_payload",
DROP COLUMN "payment_commission_millimes",
DROP COLUMN "payment_received_millimes",
DROP COLUMN "provider_token",
DROP COLUMN "refund_deadline",
DROP COLUMN "refund_reason",
DROP COLUMN "refunded_amount_millimes",
DROP COLUMN "refunded_at",
DROP COLUMN "transaction_id",
ADD COLUMN     "notes" TEXT,
ALTER COLUMN "provider" SET DEFAULT 'MANUAL';

-- DropTable
DROP TABLE "ai_generations";

-- DropTable
DROP TABLE "ai_session_photos";

-- DropTable
DROP TABLE "ai_sessions";

-- DropTable
DROP TABLE "brand_voice_profiles";

-- DropTable
DROP TABLE "payment_webhook_events";

-- DropTable
DROP TABLE "processed_images";

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_last_payment_id_fkey" FOREIGN KEY ("last_payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals" ADD CONSTRAINT "goals_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boutique_stock_settings" ADD CONSTRAINT "boutique_stock_settings_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bundle_components" ADD CONSTRAINT "bundle_components_bundle_id_fkey" FOREIGN KEY ("bundle_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bundle_components" ADD CONSTRAINT "bundle_components_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "boutique_stock_settings_boutique_unique" RENAME TO "boutique_stock_settings_boutique_id_key";

-- RenameIndex
ALTER INDEX "bundle_components_unique" RENAME TO "bundle_components_bundle_id_component_id_key";

-- RenameIndex
ALTER INDEX "idx_bundle_components_bundle" RENAME TO "bundle_components_bundle_id_idx";

-- RenameIndex
ALTER INDEX "idx_bundle_components_component" RENAME TO "bundle_components_component_id_idx";

-- RenameIndex
ALTER INDEX "categories_boutique_slug_unique" RENAME TO "categories_boutique_id_slug_key";

-- RenameIndex
ALTER INDEX "idx_goals_boutique_status" RENAME TO "goals_boutique_id_status_idx";

-- RenameIndex
ALTER INDEX "idx_goals_period_end_status" RENAME TO "goals_period_end_status_idx";

-- RenameIndex
ALTER INDEX "idx_stock_movements_boutique_type_created" RENAME TO "stock_movements_boutique_id_type_created_at_idx";

-- RenameIndex
ALTER INDEX "idx_stock_movements_variant_created" RENAME TO "stock_movements_variant_id_created_at_idx";

-- RenameIndex
ALTER INDEX "stock_movements_idempotency_unique" RENAME TO "stock_movements_variant_id_idempotency_key_key";

