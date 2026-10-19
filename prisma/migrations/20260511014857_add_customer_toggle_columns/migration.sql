-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "block_reason" VARCHAR(500),
ADD COLUMN     "blocked_at" TIMESTAMPTZ(6),
ADD COLUMN     "is_blocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "require_prepayment" BOOLEAN NOT NULL DEFAULT false;
