-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "birthday" DATE,
ADD COLUMN     "cod_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "cod_refusal_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "preferred_contact_channel" VARCHAR(20) NOT NULL DEFAULT 'WHATSAPP',
ADD COLUMN     "rfm_segment" VARCHAR(20) NOT NULL DEFAULT 'NEW',
ADD COLUMN     "rfm_updated_at" TIMESTAMPTZ(6),
ADD COLUMN     "risk_level" VARCHAR(20) NOT NULL DEFAULT 'GREEN',
ADD COLUMN     "risk_reason" VARCHAR(500),
ADD COLUMN     "risk_updated_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "customer_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "boutique_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "customer_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_addresses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "boutique_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "label" VARCHAR(50),
    "address_line" VARCHAR(500) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "governorate" VARCHAR(100) NOT NULL,
    "delivery_notes" VARCHAR(500),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_notes_customer_id_deleted_at_idx" ON "customer_notes"("customer_id", "deleted_at");

-- CreateIndex
CREATE INDEX "customer_notes_boutique_id_idx" ON "customer_notes"("boutique_id");

-- CreateIndex
CREATE INDEX "customer_addresses_customer_id_deleted_at_idx" ON "customer_addresses"("customer_id", "deleted_at");

-- CreateIndex
CREATE INDEX "customer_addresses_boutique_id_idx" ON "customer_addresses"("boutique_id");

-- AddForeignKey
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
