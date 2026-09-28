-- Rollback for: 0001_paper_policy_v1_to_v2.up.sql
--
-- Reverts paper_accounts.policy_version from 'v2' back to 'v1'.
--
-- Caveat: this rollback is only exact if no row's policy_version was already
-- 'v2' for a reason unrelated to this migration (there is none as of writing
-- this migration — 'v2' is newly introduced). If that ever changes, this
-- blanket rollback would incorrectly revert those rows too; a rollback taken
-- after this migration has been live for a while should re-check that
-- assumption first (e.g. compare against a pre-migration snapshot of
-- paper_accounts rather than trusting the blanket WHERE clause).
--
-- Idempotent: safe to re-run.
--
-- Single statement, no explicit BEGIN/COMMIT: Neon's serverless HTTP driver
-- (@neondatabase/serverless, used by scripts/run-migration.mjs) does not
-- support multi-statement bodies, and a lone UPDATE is already atomic.

UPDATE paper_accounts
SET policy_version = 'v1',
    updated_at = now()
WHERE policy_version = 'v2';
