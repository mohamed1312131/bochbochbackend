-- AlterTable
ALTER TABLE "ad_campaigns" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "ai_generations" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "ai_sessions" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "attribute_definitions" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "brand_voice_profiles" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "notification_cooldowns" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "processed_images" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "returns" ADD COLUMN     "deleted_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "stock_alert_settings" ADD COLUMN     "boutique_id" UUID;

-- AlterTable
ALTER TABLE "weekly_summaries" ADD COLUMN     "boutique_id" UUID;

-- CreateTable
CREATE TABLE "boutiques" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "archived_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "boutiques_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "boutiques_user_id_idx" ON "boutiques"("user_id");

-- CreateIndex
CREATE INDEX "boutiques_user_id_archived_at_idx" ON "boutiques"("user_id", "archived_at");

-- CreateIndex
CREATE INDEX "boutiques_user_id_deleted_at_idx" ON "boutiques"("user_id", "deleted_at");

-- CreateIndex
CREATE INDEX "ad_campaigns_boutique_id_idx" ON "ad_campaigns"("boutique_id");

-- CreateIndex
CREATE INDEX "ai_generations_boutique_id_idx" ON "ai_generations"("boutique_id");

-- CreateIndex
CREATE INDEX "ai_sessions_boutique_id_idx" ON "ai_sessions"("boutique_id");

-- CreateIndex
CREATE INDEX "attribute_definitions_boutique_id_idx" ON "attribute_definitions"("boutique_id");

-- CreateIndex
CREATE INDEX "brand_voice_profiles_boutique_id_idx" ON "brand_voice_profiles"("boutique_id");

-- CreateIndex
CREATE INDEX "customers_boutique_id_idx" ON "customers"("boutique_id");

-- CreateIndex
CREATE INDEX "customers_boutique_id_deleted_at_idx" ON "customers"("boutique_id", "deleted_at");

-- CreateIndex
CREATE INDEX "notification_cooldowns_boutique_id_idx" ON "notification_cooldowns"("boutique_id");

-- CreateIndex
CREATE INDEX "notifications_boutique_id_idx" ON "notifications"("boutique_id");

-- CreateIndex
CREATE INDEX "orders_boutique_id_idx" ON "orders"("boutique_id");

-- CreateIndex
CREATE INDEX "orders_boutique_id_deleted_at_idx" ON "orders"("boutique_id", "deleted_at");

-- CreateIndex
CREATE INDEX "orders_boutique_id_deleted_at_status_idx" ON "orders"("boutique_id", "deleted_at", "status");

-- CreateIndex
CREATE INDEX "processed_images_boutique_id_idx" ON "processed_images"("boutique_id");

-- CreateIndex
CREATE INDEX "products_boutique_id_idx" ON "products"("boutique_id");

-- CreateIndex
CREATE INDEX "products_boutique_id_deleted_at_idx" ON "products"("boutique_id", "deleted_at");

-- CreateIndex
CREATE INDEX "products_boutique_id_deleted_at_created_at_idx" ON "products"("boutique_id", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "returns_deleted_at_idx" ON "returns"("deleted_at");

-- CreateIndex
CREATE INDEX "stock_alert_settings_boutique_id_idx" ON "stock_alert_settings"("boutique_id");

-- CreateIndex
CREATE INDEX "weekly_summaries_boutique_id_idx" ON "weekly_summaries"("boutique_id");

-- AddForeignKey
ALTER TABLE "boutiques" ADD CONSTRAINT "boutiques_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribute_definitions" ADD CONSTRAINT "attribute_definitions_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_alert_settings" ADD CONSTRAINT "stock_alert_settings_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_voice_profiles" ADD CONSTRAINT "brand_voice_profiles_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_sessions" ADD CONSTRAINT "ai_sessions_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processed_images" ADD CONSTRAINT "processed_images_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_summaries" ADD CONSTRAINT "weekly_summaries_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_cooldowns" ADD CONSTRAINT "notification_cooldowns_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

