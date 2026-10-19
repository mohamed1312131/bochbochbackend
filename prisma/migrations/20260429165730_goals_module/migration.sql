-- goals_module: per-boutique goals with TRACKED + SELF_REPORT kinds
-- Reference: PRODUCT_SPECIFICATION_V1.md §13

CREATE TABLE goals (
  id                       UUID         NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  boutique_id              UUID         NOT NULL,
  kind                     VARCHAR(20)  NOT NULL,
  goal_type                VARCHAR(20),
  target_value             INTEGER,
  label                    VARCHAR(200),
  status                   VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
  achieved_value           INTEGER,
  period_start             TIMESTAMPTZ  NOT NULL,
  period_end               TIMESTAMPTZ  NOT NULL,
  completed_at             TIMESTAMPTZ,
  period_end_email_sent_at TIMESTAMPTZ,
  self_report_achieved     BOOLEAN,
  created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE goals
  ADD CONSTRAINT goals_kind_check
    CHECK (kind IN ('TRACKED', 'SELF_REPORT'));

ALTER TABLE goals
  ADD CONSTRAINT goals_goal_type_check
    CHECK (
      goal_type IS NULL
      OR goal_type IN (
        'REVENUE', 'PROFIT', 'ORDERS', 'NEW_CUSTOMERS',
        'INSTAGRAM_FOLLOWERS', 'FACEBOOK_FOLLOWERS', 'INSTAGRAM_REACH'
      )
    );

ALTER TABLE goals
  ADD CONSTRAINT goals_status_check
    CHECK (status IN ('ACTIVE', 'COMPLETED', 'SKIPPED', 'EXPIRED'));

ALTER TABLE goals
  ADD CONSTRAINT goals_period_check
    CHECK (period_end > period_start);

ALTER TABLE goals
  ADD CONSTRAINT goals_target_positive_check
    CHECK (target_value IS NULL OR target_value > 0);

ALTER TABLE goals
  ADD CONSTRAINT goals_boutique_fk
    FOREIGN KEY (boutique_id) REFERENCES boutiques(id) ON DELETE CASCADE;

CREATE INDEX idx_goals_boutique_status ON goals(boutique_id, status);
CREATE INDEX idx_goals_period_end_status ON goals(period_end, status);
