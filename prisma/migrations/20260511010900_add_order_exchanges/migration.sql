-- CreateTable
CREATE TABLE "order_exchanges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "boutique_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "original_variant_id" UUID,
    "new_product_id" UUID NOT NULL,
    "new_variant_id" UUID NOT NULL,
    "new_product_name" VARCHAR(255) NOT NULL,
    "new_variant_attributes" JSONB NOT NULL DEFAULT '{}',
    "new_unit_price" INTEGER NOT NULL,
    "return_shipping_cost" INTEGER,
    "redelivery_cost" INTEGER,
    "price_difference" INTEGER,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "order_exchanges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_exchanges_order_id_deleted_at_idx" ON "order_exchanges"("order_id", "deleted_at");

-- CreateIndex
CREATE INDEX "order_exchanges_boutique_id_created_at_idx" ON "order_exchanges"("boutique_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_original_variant_id_fkey" FOREIGN KEY ("original_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_new_product_id_fkey" FOREIGN KEY ("new_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_exchanges" ADD CONSTRAINT "order_exchanges_new_variant_id_fkey" FOREIGN KEY ("new_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
