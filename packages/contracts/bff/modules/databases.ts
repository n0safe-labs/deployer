/**
 * Managed databases — the project's database screen.
 *
 * The runtime owns the managed-database rows, the swarm services and volumes behind
 * them, the one-time connection-string reveal, the backup schedules/executions,
 * the point-in-time-recovery archive and streaming-replication HA. This module is
 * deliberately the runtime's own contract under a BFF namespace: the console
 * receives exactly the shapes the runtime serves, so a database added on either
 * side cannot drift.
 *
 * Paths stay under `/databases` (the runtime contract's prefix), including the
 * nested `/databases/:id/pitr/*` and `/databases/:id/backups` reads.
 *
 * ── ONE SHAPE NOTE ──────────────────────────────────────────────────────────
 * Params-only action routes (`start`/`stop`/`restart`/`connection-string`, PITR
 * disable/base and HA disable) are path-only POSTs; the explicit empty body is
 * dropped by the contract builder, so the console sends no body. The one-time
 * connection-string response is forwarded untouched and never logged by the BFF.
 */
export {
    databaseContract as databasesContract,
    databaseListConfigSchemas,
    databaseListContract,
    databaseCreateContract,
    databaseFindByIdContract,
    databaseDeleteContract,
    databaseStartContract,
    databaseStopContract,
    databaseRestartContract,
    databaseConnectionStringContract,
    databaseImportContract,
    databaseImportExecutionListContract,
    databaseImportExecutionGetContract,
    databaseImportExecutionStreamContract,
    databaseConnectionHelperContract,
    databaseBackupScheduleListContract,
    databaseBackupScheduleCreateContract,
    databaseBackupScheduleDeleteContract,
    databaseBackupExecutionListContract,
    databaseBackupRunContract,
    databaseBackupDrillContract,
    databasePitrStatusContract,
    databasePitrEnableContract,
    databasePitrDisableContract,
    databasePitrBaseBackupContract,
    databasePitrRestorePlanContract,
    databasePitrRestoreContract,
    databasePitrWalStatusContract,
    databaseHaStatusContract,
    databaseHaEnableContract,
    databaseHaDisableContract,
    databaseHaFailoverContract,
} from '@deployer/runtime-contracts'

export type {
    DatabaseListInput,
    DatabaseBackupDrillInput,
    DatabaseBackupDrillOutcome,
    DatabaseBackupDrillResult,
    DatabaseBackupDrillStatus,
    DatabaseBackupExecutionDetail,
    DatabaseImportInput,
    DatabaseImportExecution,
    DatabaseImportExecutionList,
    DatabaseImportMode,
    DatabaseImportStatus,
    DatabaseConnectionHelper,
    DatabaseConnectionHelperCommand,
    DatabasePitrBaseBackup,
    DatabasePitrBaseBackupStatus,
    DatabasePitrConfig,
    DatabasePitrEnableInput,
    DatabasePitrRestoreInput,
    DatabasePitrRestorePlan,
    DatabasePitrRestoreResult,
    DatabasePitrRestoreTarget,
    DatabasePitrStatus,
    DatabasePitrStatusResponse,
    DatabasePitrWalSegment,
    DatabasePitrWalSegmentStatus,
    DatabasePitrWalStatusResponse,
    DatabasePitrWalSummary,
    DatabaseHaEnableInput,
    DatabaseHaEvent,
    DatabaseHaEventKind,
    DatabaseHaEventOutcome,
    DatabaseHaFailoverInput,
    DatabaseHaFailoverResult,
    DatabaseHaLease,
    DatabaseHaMember,
    DatabaseHaMemberRole,
    DatabaseHaMemberStatus,
    DatabaseHaStatus,
    DatabaseHaStatusResponse,
    DatabaseHaTopology,
} from '@deployer/runtime-contracts'

export { DATABASE_IMPORT_MAX_BYTES } from '@deployer/runtime-contracts'
