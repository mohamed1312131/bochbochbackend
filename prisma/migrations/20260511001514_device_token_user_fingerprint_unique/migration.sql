-- DropIndex
DROP INDEX "device_tokens_device_fingerprint_key";

-- CreateIndex
CREATE UNIQUE INDEX "device_tokens_user_id_device_fingerprint_key" ON "device_tokens"("user_id", "device_fingerprint");

