-- ============================================================
-- CHUNK 10-A: Stock module schema
-- ============================================================

-- 2a — New table: categories
CREATE TABLE categories (
  id          UUID         NOT NULL DEFAULT gen_random_uuid(),
  boutique_id UUID         NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
  name        VARCHAR(100) NOT NULL,
  slug        VARCHAR(120) NOT NULL,
  color       VARCHAR(7),
  icon        VARCHAR(50),
  sort_order  INTEGER      NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ,
  CONSTRAINT categories_pkey PRIMARY KEY (id),
  CONSTRAINT categories_boutique_slug_unique UNIQUE (boutique_id, slug)
);

CREATE INDEX idx_categories_boutique
  ON categories(boutique_id)
  WHERE deleted_at IS NULL;

-- 2b — New table: boutique_stock_settings
CREATE TABLE boutique_stock_settings (
  id                          UUID        NOT NULL DEFAULT gen_random_uuid(),
  boutique_id                 UUID        NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
  default_low_stock_threshold INTEGER     NOT NULL DEFAULT 5,
  backorder_enabled_default   BOOLEAN     NOT NULL DEFAULT false,
  dead_stock_days             INTEGER     NOT NULL DEFAULT 60,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT boutique_stock_settings_pkey PRIMARY KEY (id),
  CONSTRAINT boutique_stock_settings_boutique_unique UNIQUE (boutique_id)
);

-- 2c — New table: stock_movements
CREATE TABLE stock_movements (
  id                     UUID         NOT NULL DEFAULT gen_random_uuid(),
  boutique_id            UUID         NOT NULL REFERENCES boutiques(id) ON DELETE CASCADE,
  product_id             UUID         NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id             UUID         NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  type                   VARCHAR(30)  NOT NULL,
  reason_code            VARCHAR(30),
  quantity_change        INTEGER      NOT NULL,
  stock_before           INTEGER      NOT NULL,
  stock_after            INTEGER      NOT NULL,
  reference_type         VARCHAR(30),
  reference_id           UUID,
  cost_per_unit_millimes INTEGER,
  supplier_name          VARCHAR(200),
  notes                  TEXT,
  photo_url              TEXT,
  idempotency_key        VARCHAR(100),
  created_by_user_id     UUID         NOT NULL REFERENCES users(id),
  created_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT stock_movements_pkey PRIMARY KEY (id),
  CONSTRAINT stock_movements_type_check CHECK (type IN (
    'SALE', 'RETURN', 'ADJUSTMENT', 'RESTOCK', 'DAMAGE', 'THEFT',
    'RECOUNT', 'INITIAL', 'BUNDLE_ASSEMBLY', 'MARKETING_GIFT',
    'PERSONAL_USE', 'SAMPLE'
  )),
  CONSTRAINT stock_movements_reason_check CHECK (
    reason_code IS NULL OR reason_code IN (
      'DAMAGE', 'LOST', 'THEFT', 'RECOUNT', 'MARKETING_GIFT',
      'PERSONAL_USE', 'SAMPLE', 'OTHER'
    )
  ),
  CONSTRAINT stock_movements_ref_type_check CHECK (
    reference_type IS NULL OR reference_type IN (
      'ORDER', 'RETURN', 'RESTOCK', 'MANUAL_ADJUSTMENT', 'BUNDLE_ASSEMBLY', 'INITIAL_STOCK'
    )
  ),
  CONSTRAINT stock_movements_idempotency_unique
    UNIQUE (variant_id, idempotency_key)
);

CREATE INDEX idx_stock_movements_variant_created
  ON stock_movements(variant_id, created_at DESC);

CREATE INDEX idx_stock_movements_boutique_type_created
  ON stock_movements(boutique_id, type, created_at DESC);

CREATE INDEX idx_stock_movements_reference
  ON stock_movements(reference_type, reference_id)
  WHERE reference_id IS NOT NULL;

-- 2d — New table: bundle_components
CREATE TABLE bundle_components (
  id           UUID        NOT NULL DEFAULT gen_random_uuid(),
  bundle_id    UUID        NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  component_id UUID        NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
  quantity     INTEGER     NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bundle_components_pkey PRIMARY KEY (id),
  CONSTRAINT bundle_components_unique UNIQUE (bundle_id, component_id),
  CONSTRAINT bundle_components_qty_check CHECK (quantity > 0)
);

CREATE INDEX idx_bundle_components_bundle
  ON bundle_components(bundle_id);

CREATE INDEX idx_bundle_components_component
  ON bundle_components(component_id);

-- 2e — ALTER product_variants (all 6 columns absent per recon — no skips)
ALTER TABLE product_variants
  ADD COLUMN IF NOT EXISTS on_hand_quantity         INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS committed_quantity       INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS backordered_quantity     INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS low_stock_threshold      INTEGER,
  ADD COLUMN IF NOT EXISTS backorder_enabled        BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS current_avg_cost_millimes INTEGER;

ALTER TABLE product_variants
  ADD CONSTRAINT pv_stock_invariant
    CHECK (on_hand_quantity >= committed_quantity);

ALTER TABLE product_variants
  ADD CONSTRAINT pv_non_negative_on_hand
    CHECK (on_hand_quantity >= 0);

ALTER TABLE product_variants
  ADD CONSTRAINT pv_non_negative_committed
    CHECK (committed_quantity >= 0);

ALTER TABLE product_variants
  ADD CONSTRAINT pv_non_negative_backordered
    CHECK (backordered_quantity >= 0);

CREATE INDEX idx_variants_low_stock
  ON product_variants(boutique_id, on_hand_quantity, low_stock_threshold)
  WHERE deleted_at IS NULL AND is_active = true;

-- 2f — ALTER products (both columns absent per recon — no skips)
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_bundle   BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX idx_products_category
  ON products(boutique_id, category_id)
  WHERE deleted_at IS NULL AND category_id IS NOT NULL;

-- 2g — Data backfill
BEGIN;

-- Backfill on_hand_quantity from existing stock_quantity.
-- stock_quantity is the current source of truth; on_hand_quantity
-- starts equal to it. committed_quantity stays 0 (no open
-- committed state in legacy data).
UPDATE product_variants
SET on_hand_quantity = stock_quantity
WHERE on_hand_quantity = 0 AND stock_quantity > 0;

-- Seed boutique_stock_settings with defaults for every boutique
-- that doesn't have a row yet.
INSERT INTO boutique_stock_settings (boutique_id)
SELECT id FROM boutiques
WHERE id NOT IN (SELECT boutique_id FROM boutique_stock_settings);

COMMIT;

-- 2h — DUAL-WRITE GAP WARNING:
-- The orders module currently writes to stock_quantity only.
-- on_hand_quantity is now the canonical column for chunk 10-B+.
-- stock_quantity will remain in sync via the backfill above for
-- existing rows, but NEW order-driven changes will NOT update
-- on_hand_quantity until chunk 10-D lands (order module integration).
-- This is intentional and tracked. Do NOT start using on_hand_quantity
-- in reports until 10-D is complete.
