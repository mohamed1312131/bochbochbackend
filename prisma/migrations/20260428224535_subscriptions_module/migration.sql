-- subscriptions_module: Subscriptions/Paymee module schema migration
-- Reference: SUBSCRIPTIONS_MODULE.md v0.2 §2

-- ===========================================================================
-- subscriptions table
-- ===========================================================================

-- Drop the misplaced provider column (verified zero non-NULL rows).
ALTER TABLE subscriptions DROP COLUMN payment_provider;

-- Add new columns.
ALTER TABLE subscriptions
  ADD COLUMN price_charged_millimes INTEGER,
  ADD COLUMN next_renewal_reminder_at TIMESTAMPTZ,
  ADD COLUMN last_payment_id UUID;

-- Standardize period columns to TIMESTAMPTZ.
ALTER TABLE subscriptions
  ALTER COLUMN current_period_start TYPE TIMESTAMPTZ USING current_period_start AT TIME ZONE 'UTC',
  ALTER COLUMN current_period_end TYPE TIMESTAMPTZ USING current_period_end AT TIME ZONE 'UTC';

-- CHECK constraints (matches all values currently in DB per recon).
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_status_check
    CHECK (status IN ('ACTIVE', 'GRACE', 'EXPIRED'));

ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_tier_check
    CHECK (tier IN ('TRIAL', 'STANDARD', 'PREMIUM'));

ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_period_check
    CHECK (
      current_period_start IS NULL
      OR current_period_end IS NULL
      OR current_period_end > current_period_start
    );

-- ===========================================================================
-- payments table
-- ===========================================================================

-- Rename existing columns. Prisma autodetect on rename is unreliable;
-- doing the SQL manually ensures RENAME (not DROP+ADD).
ALTER TABLE payments RENAME COLUMN provider_reference TO provider_token;
ALTER TABLE payments RENAME COLUMN amount TO amount_charged_millimes;

-- Add new columns.
ALTER TABLE payments
  ADD COLUMN transaction_id VARCHAR(50),
  ADD COLUMN payment_received_millimes INTEGER,
  ADD COLUMN payment_commission_millimes INTEGER,
  ADD COLUMN refunded_amount_millimes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN refunded_at TIMESTAMPTZ,
  ADD COLUMN refund_reason TEXT,
  ADD COLUMN refund_deadline TIMESTAMPTZ,
  ADD COLUMN paymee_raw_payload JSONB;

-- CHECK constraints.
ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
    CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'EXPIRED', 'REFUNDED', 'PARTIAL_REFUND'));

ALTER TABLE payments
  ADD CONSTRAINT payments_provider_check
    CHECK (provider IN ('PAYMEE', 'D17', 'KONNECT'));

ALTER TABLE payments
  ADD CONSTRAINT payments_refund_bounds_check
    CHECK (
      refunded_amount_millimes >= 0
      AND refunded_amount_millimes <= amount_charged_millimes
    );

-- Indexes.
CREATE UNIQUE INDEX idx_payments_provider_token
  ON payments(provider_token)
  WHERE provider_token IS NOT NULL;

CREATE INDEX idx_payments_pending_created
  ON payments(status, created_at)
  WHERE status = 'PENDING';

-- Deferred FK from subscriptions.last_payment_id (now that payments.id exists).
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_last_payment_fk
    FOREIGN KEY (last_payment_id)
    REFERENCES payments(id)
    ON DELETE SET NULL
    DEFERRABLE INITIALLY DEFERRED;

-- ===========================================================================
-- users table
-- ===========================================================================

ALTER TABLE users
  ADD COLUMN trial_warning_email_sent_at TIMESTAMPTZ;

ALTER TABLE users
  ADD CONSTRAINT users_subscription_tier_check
    CHECK (subscription_tier IN ('TRIAL', 'STANDARD', 'PREMIUM'));

ALTER TABLE users
  ADD CONSTRAINT users_account_status_check
    CHECK (account_status IN ('ACTIVE', 'SOFT_LOCKED', 'SUSPENDED'));

-- ===========================================================================
-- payment_webhook_events table
-- ===========================================================================

ALTER TABLE payment_webhook_events
  ADD CONSTRAINT pwe_provider_check
    CHECK (provider IN ('PAYMEE', 'D17', 'KONNECT'));
