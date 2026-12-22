-- 0373_runtime_app_step_up_write_action.sql
-- expand-contract: contract
-- I02 feature 3: allow step-up proofs for the app-owned secret-write action
-- alongside resolve, bind and reveal. Idempotent: drop the old check before
-- adding the widened one so restored volumes can re-run the migration.
ALTER TABLE "runtime_app_step_up_proofs"
    DROP CONSTRAINT IF EXISTS "runtime_app_step_up_proofs_action_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_step_up_proofs"
    ADD CONSTRAINT "runtime_app_step_up_proofs_action_check"
    CHECK ("action" IN ('secret.resolve', 'secret.bind', 'secret.reveal', 'secret.write'));
