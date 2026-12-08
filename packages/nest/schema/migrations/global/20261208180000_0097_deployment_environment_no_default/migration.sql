-- 0097_deployment_environment_no_default.sql
-- DEPLOY-007: a deployment's environment is named by the caller, never assumed.
--
-- The row keeps `environment` NOT NULL — every existing deployment has a name
-- and every reader still expects one. What goes away is the DEFAULT, which let
-- a writer omit the column and silently produce a `production` deployment.
-- Writers now supply the resolved environment explicitly; the trigger contract
-- rejects a request that names none.

ALTER TABLE "deployments"
    ALTER COLUMN "environment" DROP DEFAULT;
