'use client'

import { orpc } from '@/lib/orpc'

/**
 * The managed-database oRPC procedures, flat by operation.
 *
 * The nested `databases.branches.*` router is flattened with a `branch`
 * prefix (`branchListForSource`, `branchCreate`, …) so this record stays
 * collision-free and `branch-hooks.ts` shares the one root record.
 * `importExecutionStream` is aliased for completeness; the import-progress
 * hook still consumes it imperatively through the client (it is a
 * subscription, not a React Query read).
 *
 * `projectsList` / `groupsTree` are the create dialog's cross-domain
 * picker sources; database writes never invalidate them (create/delete
 * invalidate the services/groups scopes declaratively instead).
 */
export const databasesEndpoints = {
    list: orpc.databases.list,
    create: orpc.databases.create,
    findById: orpc.databases.findById,
    delete: orpc.databases.delete,
    start: orpc.databases.start,
    stop: orpc.databases.stop,
    restart: orpc.databases.restart,
    connectionString: orpc.databases.connectionString,
    operations: orpc.databases.operations,
    operation: orpc.databases.operation,
    health: orpc.databases.health,
    resize: orpc.databases.resize,
    upgradeEngine: orpc.databases.upgradeEngine,
    rotateCredentials: orpc.databases.rotateCredentials,
    restore: orpc.databases.restore,
    deletePlan: orpc.databases.deletePlan,
    importDump: orpc.databases.importDump,
    importExecutionList: orpc.databases.importExecutionList,
    importExecutionGet: orpc.databases.importExecutionGet,
    importExecutionStream: orpc.databases.importExecutionStream,
    connectionHelper: orpc.databases.connectionHelper,
    backupScheduleList: orpc.databases.backupScheduleList,
    backupScheduleCreate: orpc.databases.backupScheduleCreate,
    backupScheduleUpdate: orpc.databases.backupScheduleUpdate,
    backupSchedulePause: orpc.databases.backupSchedulePause,
    backupScheduleResume: orpc.databases.backupScheduleResume,
    backupScheduleEvents: orpc.databases.backupScheduleEvents,
    backupDestinationStatus: orpc.databases.backupDestinationStatus,
    backupScheduleDelete: orpc.databases.backupScheduleDelete,
    backupExecutionList: orpc.databases.backupExecutionList,
    backupRun: orpc.databases.backupRun,
    backupDrill: orpc.databases.backupDrill,
    pitrStatus: orpc.databases.pitrStatus,
    pitrEnable: orpc.databases.pitrEnable,
    pitrDisable: orpc.databases.pitrDisable,
    pitrBaseBackup: orpc.databases.pitrBaseBackup,
    pitrRestorePlan: orpc.databases.pitrRestorePlan,
    pitrRestore: orpc.databases.pitrRestore,
    pitrWal: orpc.databases.pitrWal,
    pitrRestoreHistory: orpc.databases.pitrRestoreHistory,
    pitrRollback: orpc.databases.pitrRollback,
    haStatus: orpc.databases.haStatus,
    haEnable: orpc.databases.haEnable,
    haDisable: orpc.databases.haDisable,
    haFailover: orpc.databases.haFailover,
    haUpdate: orpc.databases.haUpdate,
    volumeBackupScheduleList: orpc.databases.volumeBackupScheduleList,
    volumeBackupScheduleCreate: orpc.databases.volumeBackupScheduleCreate,
    volumeBackupScheduleUpdate: orpc.databases.volumeBackupScheduleUpdate,
    volumeBackupScheduleDelete: orpc.databases.volumeBackupScheduleDelete,
    volumeBackupScheduleRun: orpc.databases.volumeBackupScheduleRun,
    volumeBackupScheduleRuns: orpc.databases.volumeBackupScheduleRuns,
    branchList: orpc.databases.branches.list,
    branchListForSource: orpc.databases.branches.listForSource,
    branchCreate: orpc.databases.branches.create,
    branchGet: orpc.databases.branches.get,
    branchDelete: orpc.databases.branches.delete,
    branchClone: orpc.databases.branches.clone,
    branchExpire: orpc.databases.branches.expire,
    projectsList: orpc.projects.list,
    groupsTree: orpc.groups.tree,
} as const

export type DatabasesEndpoints = typeof databasesEndpoints
