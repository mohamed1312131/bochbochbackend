-- backfill_orphan_subs: insert missing Subscription rows for orphan users
INSERT INTO subscriptions (
  id, user_id, tier, status,
  current_period_start, current_period_end,
  created_at, updated_at
)
SELECT
  gen_random_uuid(),
  u.id,
  'TRIAL',
  'ACTIVE',
  u.created_at,
  u.created_at + INTERVAL '30 days',
  NOW(),
  NOW()
FROM users u
LEFT JOIN subscriptions s ON s.user_id = u.id
WHERE s.id IS NULL
  AND u.deleted_at IS NULL;

-- Verify zero orphans remain after backfill. Migration fails if any do.
DO $$
DECLARE
  remaining_orphans INTEGER;
BEGIN
  SELECT COUNT(*) INTO remaining_orphans
  FROM users u
  LEFT JOIN subscriptions s ON s.user_id = u.id
  WHERE s.id IS NULL AND u.deleted_at IS NULL;
  IF remaining_orphans > 0 THEN
    RAISE EXCEPTION 'Backfill failed: % orphan users remain', remaining_orphans;
  END IF;
END $$;
