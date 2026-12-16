import { oc } from '@orpc/contract'

import { databaseContract } from '@deployer/runtime-contracts'
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'

/**
 * Managed databases — the project's database screen.
 *
 * The runtime owns the managed-database rows, the swarm services and volumes behind
 * them, the one-time connection-string reveal, the backup schedules/executions,
 * the point-in-time-recovery archive, streaming-replication HA and managed-database
 * branches. This module is deliberately the runtime's own contract under a BFF
 * namespace: the console receives exactly the shapes the runtime serves, so a
 * database added on either side cannot drift.
 *
 * Paths stay under `/databases` (the runtime contract's prefix), including the
 * nested `/databases/:id/pitr/*`, `/databases/:id/backups` and
 * `/databases/:id/branches` reads. The branch router is composed explicitly here
 * so `orpc.databases.branches.*` exists for the dashboard even before the runtime
 * contract barrel is updated by integration.
 *
 * ── ONE SHAPE NOTE ──────────────────────────────────────────────────────────
 * Params-only action routes (`start`/`stop`/`restart`/`connection-string`, PITR
 * disable/base, HA disable and branch expire) are path-only POSTs; the explicit
 * empty body is dropped by the contract builder, so the console sends no body.
 * The one-time connection-string response is forwarded untouched and never
 * logged by the BFF.
 */
const runtimeDatabases = databaseContract

export const databasesContract = oc.router({
    ...runtimeDatabases,
    branches: databaseBranchContract,
})

export {
    DATABASE_BRANCH_MAX_PER_SOURCE,
    DATABASE_BRANCH_SUFFIX_MAX_LENGTH,
    DATABASE_BRANCH_TTL_MAX_SECONDS,
    DATABASE_BRANCH_TTL_MIN_SECONDS,
    databaseBranchCloneContract,
    databaseBranchCloneInputSchema,
    databaseBranchConnectionSchema,
    databaseBranchContract,
    databaseBranchCreateContract,
    databaseBranchCreateInputSchema,
    databaseBranchDeleteContract,
    databaseBranchDeleteResultSchema,
    databaseBranchExpireContract,
    databaseBranchExpireResultSchema,
    databaseBranchGetContract,
    databaseBranchListContract,
    databaseBranchListForSourceContract,
    databaseBranchListInputSchema,
    databaseBranchListSchema,
    databaseBranchModeSchema,
    databaseBranchSchema,
    databaseBranchSourceListInputSchema,
    databaseBranchStatusSchema,
} from '@deployer/runtime-contracts/modules/database/branching'

export type {
    DatabaseBranch,
    DatabaseBranchCloneInput,
    DatabaseBranchConnection,
    DatabaseBranchCreateInput,
    DatabaseBranchDeleteResult,
    DatabaseBranchExpireResult,
    DatabaseBranchList,
    DatabaseBranchListInput,
    DatabaseBranchMode,
    DatabaseBranchOwnedDeleteResult,
    DatabaseBranchSourceListInput,
    DatabaseBranchStatus,
} from '@deployer/runtime-contracts/modules/database/branching'

export {
    databaseListConfigSchemas,
    databaseListContract,
    databaseCreateContract,
    databaseFindByIdContract,
    databaseDeleteContract,
    databaseStartContract,
    databaseStopContract,
    databaseRestartContract,
    databaseConnectionStringContract,
    databaseOperationListContract,
    databaseOperationContract,
    databaseHealthContract,
    databaseResizeContract,
    databaseUpgradeEngineContract,
    databaseRotateCredentialsContract,
    databaseRestoreContract,
    databaseDeletePlanContract,
    databaseImportContract,
    databaseImportExecutionListContract,
    databaseImportExecutionGetContract,
    databaseImportExecutionStreamContract,
    databaseConnectionHelperContract,
    databaseBackupScheduleListContract,
    databaseBackupScheduleCreateContract,
    databaseBackupScheduleUpdateContract,
    databaseBackupSchedulePauseContract,
    databaseBackupScheduleResumeContract,
    databaseBackupScheduleEventsContract,
    databaseBackupScheduleDeleteContract,
    databaseBackupDestinationStatusContract,
    databaseBackupExecutionListContract,
    databaseBackupRunContract,
    databaseBackupDrillContract,
    databaseBackupLocalDestinationStatusSchema,
    databaseHaUpdateContract,
    databaseHaUpdateInputSchema,
    databasePitrRestoreHistoryContract,
    databasePitrRestoreHistoryResponseSchema,
    databasePitrRestorePointSchema,
    databasePitrRollbackContract,
    databasePitrRollbackInputSchema,
    databasePitrRollbackResultSchema,
    serviceVolumeBackupRunListSchema,
    serviceVolumeBackupRunSchema,
    serviceVolumeBackupScheduleCreateContract,
    serviceVolumeBackupScheduleCreateInputSchema,
    serviceVolumeBackupScheduleDeleteContract,
    serviceVolumeBackupScheduleDeleteResultSchema,
    serviceVolumeBackupScheduleListContract,
    serviceVolumeBackupScheduleListSchema,
    serviceVolumeBackupScheduleRunContract,
    serviceVolumeBackupScheduleRunResultSchema,
    serviceVolumeBackupScheduleRunsContract,
    serviceVolumeBackupScheduleSchema,
    serviceVolumeBackupScheduleUpdateContract,
    serviceVolumeBackupScheduleUpdateInputSchema,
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
    DatabaseOperation,
    DatabaseOperationErrorCode,
    DatabaseOperationKind,
    DatabaseOperationList,
    DatabaseOperationStatus,
    DatabaseHealth,
    DatabaseHealthStatus,
    DatabaseResizeInput,
    DatabaseUpgradeEngineInput,
    DatabaseRestoreInput,
    DatabaseDeleteInput,
    DatabaseDeleteDependents,
    DatabaseDeletePlan,
    DatabaseDeleteResult,
    DatabaseBackupDrillInput,
    DatabaseBackupDrillOutcome,
    DatabaseBackupDrillResult,
    DatabaseBackupDrillStatus,
    DatabaseBackupExecutionDetail,
    DatabaseBackupScheduleCreateInput,
    DatabaseBackupScheduleDetail,
    DatabaseBackupScheduleUpdateInput,
    DatabaseBackupSchedulePauseInput,
    DatabaseBackupScheduleEvent,
    DatabaseBackupScheduleEventList,
    DatabaseBackupScheduleDestination,
    DatabaseBackupDestinationStatus,
    DatabaseBackupLocalDestinationStatus,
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
    DatabasePitrRestorePoint,
    DatabasePitrRestoreHistoryResponse,
    DatabasePitrRestoreResult,
    DatabasePitrRestoreTarget,
    DatabasePitrRollbackInput,
    DatabasePitrRollbackResult,
    ServiceVolumeBackupSchedule,
    ServiceVolumeBackupScheduleList,
    ServiceVolumeBackupScheduleCreateInput,
    ServiceVolumeBackupScheduleUpdateInput,
    ServiceVolumeBackupScheduleDeleteResult,
    ServiceVolumeBackupScheduleRunResult,
    ServiceVolumeBackupRun,
    ServiceVolumeBackupRunList,
    ServiceVolumeBackupRunStatus,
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
    DatabaseHaUpdateInput,
} from '@deployer/runtime-contracts'

export { DATABASE_IMPORT_MAX_BYTES } from '@deployer/runtime-contracts'
