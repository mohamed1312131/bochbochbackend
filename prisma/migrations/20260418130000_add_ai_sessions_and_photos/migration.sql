-- Step 1.1: AI Sessions, AI Session Photos, and AiGeneration additions
-- Reference: AI_MODULE.md section 6 (data model), section 14 (indexes)
-- Reference: AI_CAPTION_IMAGE_FLOW.md section 11 (session lifecycle)

-- 1. ai_sessions

CREATE TABLE "ai_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "product_id" UUID,
    "platform" VARCHAR(20),
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "abandoned_at" TIMESTAMP(3),
    "total_cost_millicents" INTEGER NOT NULL DEFAULT 0,
    "client_metadata" JSONB,
    CONSTRAINT "ai_sessions_pkey" PRIMARY KEY ("id")
);

-- 2. ai_session_photos

CREATE TABLE "ai_session_photos" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "display_order" SMALLINT NOT NULL,
    "cloudinary_public_id" TEXT NOT NULL,
    "cloudinary_url" TEXT NOT NULL,
    "image_hash" VARCHAR(64) NOT NULL,
    "width_px" INTEGER,
    "height_px" INTEGER,
    "bytes" INTEGER,
    "status" VARCHAR(20) NOT NULL DEFAULT 'UPLOADED',
    "quality_gate_result" JSONB,
    "analyze_generation_id" UUID,
    "enhance_generation_id" UUID,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_session_photos_pkey" PRIMARY KEY ("id")
);

-- 3. ai_generations additions

ALTER TABLE "ai_generations"
    ADD COLUMN "session_id" UUID,
    ADD COLUMN "cost_millicents" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "ai_generations"
    ALTER COLUMN "provider" SET DEFAULT 'gemini';

-- 4. Foreign keys

ALTER TABLE "ai_sessions"
    ADD CONSTRAINT "ai_sessions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_sessions"
    ADD CONSTRAINT "ai_sessions_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ai_session_photos"
    ADD CONSTRAINT "ai_session_photos_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "ai_sessions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_session_photos"
    ADD CONSTRAINT "ai_session_photos_analyze_generation_id_fkey"
    FOREIGN KEY ("analyze_generation_id") REFERENCES "ai_generations"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ai_session_photos"
    ADD CONSTRAINT "ai_session_photos_enhance_generation_id_fkey"
    FOREIGN KEY ("enhance_generation_id") REFERENCES "ai_generations"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ai_generations"
    ADD CONSTRAINT "ai_generations_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "ai_sessions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Indexes

CREATE INDEX "ai_sessions_user_id_status_idx"
    ON "ai_sessions"("user_id", "status");

CREATE INDEX "ai_sessions_status_last_activity_at_idx"
    ON "ai_sessions"("status", "last_activity_at");

CREATE INDEX "ai_session_photos_session_id_display_order_idx"
    ON "ai_session_photos"("session_id", "display_order");

CREATE INDEX "ai_session_photos_image_hash_idx"
    ON "ai_session_photos"("image_hash");

CREATE INDEX "ai_generations_session_id_idx"
    ON "ai_generations"("session_id");

-- 6. Check constraints

ALTER TABLE "ai_session_photos"
    ADD CONSTRAINT "ai_session_photos_display_order_range_check"
    CHECK ("display_order" BETWEEN 1 AND 3);

ALTER TABLE "ai_sessions"
    ADD CONSTRAINT "ai_sessions_status_check"
    CHECK ("status" IN ('ACTIVE', 'COMPLETED', 'ABANDONED', 'EXPIRED'));

ALTER TABLE "ai_session_photos"
    ADD CONSTRAINT "ai_session_photos_status_check"
    CHECK ("status" IN ('UPLOADED', 'ANALYZED', 'ENHANCED', 'DROPPED'));
