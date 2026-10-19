-- Enforce "at most one ACTIVE goal per boutique" at the DB level so
-- concurrent goal creates can't slip past the read-then-create check
-- in goals.service.ts. See AUDIT_CONCURRENCY.md G1.
CREATE UNIQUE INDEX IF NOT EXISTS goals_one_active_per_boutique
  ON goals (boutique_id)
  WHERE status = 'ACTIVE';
