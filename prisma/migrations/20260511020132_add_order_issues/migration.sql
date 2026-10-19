-- CreateTable
CREATE TABLE "order_issues" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "boutique_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "issue_type" VARCHAR(20) NOT NULL,
    "resolution" VARCHAR(20) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "order_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_issues_order_id_deleted_at_idx" ON "order_issues"("order_id", "deleted_at");

-- CreateIndex
CREATE INDEX "order_issues_boutique_id_created_at_idx" ON "order_issues"("boutique_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "order_issues" ADD CONSTRAINT "order_issues_boutique_id_fkey" FOREIGN KEY ("boutique_id") REFERENCES "boutiques"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_issues" ADD CONSTRAINT "order_issues_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_issues" ADD CONSTRAINT "order_issues_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
