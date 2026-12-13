-- DEPLOY-007 / PROJ-066: a deployment targets a project environment by NAME, and
-- environments are free-form (`qa`, `feature-x`, …), so the 4-value enum made every
-- custom environment undeployable. Postgres cannot add values to an enum in place and
-- the values would still be wrong, so the columns become text. Existing rows keep their
-- names (`production`, `staging`, …) — the cast is lossless.
ALTER TABLE "deployments"
    ALTER COLUMN "environment" DROP DEFAULT,
    ALTER COLUMN "environment" TYPE text USING "environment"::text,
    ALTER COLUMN "environment" SET DEFAULT 'production';

ALTER TABLE "deployment_streams"
    ALTER COLUMN "environment_filter" TYPE text USING "environment_filter"::text;

ALTER TABLE "deployment_rules"
    ALTER COLUMN "environment" TYPE text USING "environment"::text;

DROP TYPE IF EXISTS "deployment_environment";
