-- 0319_runtime_token_path_default.sql
-- H01: unify the workload runtime token path default. Rows still carrying the
-- old platform default are moved to the unified path; custom paths are kept.

ALTER TABLE "deployment_runtime_bindings"
    ALTER COLUMN "token_path" SET DEFAULT '/run/deployer-runtime-token/token';
--> statement-breakpoint

UPDATE "deployment_runtime_bindings"
    SET "token_path" = '/run/deployer-runtime-token/token'
    WHERE "token_path" = '/run/deployer-runtime/token';
