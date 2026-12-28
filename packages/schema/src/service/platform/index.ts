/**
 * The platform service's own Postgres schema.
 *
 * This barrel names, by table, exactly what platform owns: every table whose
 * `TABLE_OWNERSHIP` entry is `platform` — app-wide config, schema and seed bookkeeping,
 * the platform audit chain, the core event log, control-plane leases and the
 * legal-hold and retention tables. The tables are re-exported from wherever they are
 * declared under `global/`, because the schema package is still one package.
 *
 * It exists so a per-service `drizzle-kit generate` can take ONE folder as input
 * and emit the baseline for that service's database — one folder per database. The
 * exports are read-only: named table symbols only, so no types or schemas leak in.
 *
 * `platform` is NOT in `DB_SERVICES`: it has its own mandatory `platform_db` baseline
 * and seed migrations in `migrations/services/platform` and its own provisioning,
 * rather than being selected through `DB_SERVICE`.
 */
export { appConfig, platformPlans } from '../../global/platform/app-config'
export { appInstances } from '../../global/platform/app-instance'
export {
    complianceEvidenceBundles,
    dsarRequests,
} from '../../global/platform/compliance'
export { controlPlaneLeases } from '../../global/platform/control-plane-lease'
export { coreEventLogs, coreEventStreams } from '../../global/platform/events'
export {
    platformAuditCheckpoints,
} from '../../global/platform/platform-audit-checkpoint'
export { platformAuditEvents } from '../../global/platform/platform-audit'
export {
    auditLegalHolds,
    retentionEnforcementRuns,
    retentionPolicies,
} from '../../global/platform/retention'
export {
    platformBackupRuns,
    platformBackupSchedules,
} from '../../global/platform/platform-backup'
export { schemaVersion } from '../../global/platform/schema-version'
export { seedVersion } from '../../global/platform/seed-version'
export { upgradeRuns } from '../../global/platform/upgrade-run'
