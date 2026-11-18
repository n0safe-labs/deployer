-- FEAT-012: the backup execution records the artifact's SHA-256 so a restore can
-- prove it has the bytes the dump produced. Additive; older rows stay NULL.
ALTER TABLE "database_backup_executions"
    ADD COLUMN IF NOT EXISTS "checksum" text;
