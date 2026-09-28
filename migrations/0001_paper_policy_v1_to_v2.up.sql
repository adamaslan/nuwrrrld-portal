-- Migration: 0001_paper_policy_v1_to_v2
-- Backfills paper_accounts.policy_version from 'v1' to 'v2' to match the
-- PAPER_POLICY_VERSION bump in lib/shared/paper-policy.ts and
-- scripts/seed-paper-portfolios.mjs.
--
-- Scope: paper_accounts ONLY. paper_runs.policy_version is intentionally left
-- untouched — per lib/db/schema.sql's comment, each run row records the
-- policy that actually produced its NAV point, and rewriting that history
-- would make past runs unreadable against the policy that generated them.
--
-- Idempotent: safe to re-run. A second run matches zero rows (WHERE
-- policy_version = 'v1') and is a no-op.
--
-- Single statement, no explicit BEGIN/COMMIT: Neon's serverless HTTP driver
-- (@neondatabase/serverless, used by scripts/run-migration.mjs) does not
-- support multi-statement bodies, and a lone UPDATE is already atomic.
--
-- Rollback: 0001_paper_policy_v1_to_v2.down.sql

UPDATE paper_accounts
SET policy_version = 'v2',
    updated_at = now()
WHERE policy_version = 'v1';
