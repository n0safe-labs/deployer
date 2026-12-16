'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { databasesEndpoints, type DatabasesEndpoints } from './endpoints'

/**
 * Every cached database read; the old scope was the whole `databases`
 * namespace (`orpc.databases.key()`), branches included.
 */
type DatabasesQueryKeyFactories = Pick<
    { [K in keyof DatabasesEndpoints]: () => QueryKey },
    | 'list'
    | 'findById'
    | 'operations'
    | 'operation'
    | 'health'
    | 'connectionHelper'
    | 'importExecutionList'
    | 'importExecutionGet'
    | 'backupScheduleList'
    | 'backupScheduleEvents'
    | 'backupDestinationStatus'
    | 'backupExecutionList'
    | 'pitrStatus'
    | 'pitrWal'
    | 'pitrRestoreHistory'
    | 'haStatus'
    | 'volumeBackupScheduleList'
    | 'volumeBackupScheduleRuns'
    | 'branchList'
    | 'branchListForSource'
    | 'branchGet'
>

const databasesQueryKeys = (keys: DatabasesQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.findById(),
    keys.operations(),
    keys.operation(),
    keys.health(),
    keys.connectionHelper(),
    keys.importExecutionList(),
    keys.importExecutionGet(),
    keys.backupScheduleList(),
    keys.backupScheduleEvents(),
    keys.backupDestinationStatus(),
    keys.backupExecutionList(),
    keys.pitrStatus(),
    keys.pitrWal(),
    keys.pitrRestoreHistory(),
    keys.haStatus(),
    keys.volumeBackupScheduleList(),
    keys.volumeBackupScheduleRuns(),
    keys.branchList(),
    keys.branchListForSource(),
    keys.branchGet(),
]

/**
 * Every database write re-reads the database scope. Creating or deleting
 * a database also moves the services list and the groups tree (explicit
 * cross-domain keys, as before).
 *
 * `connectionString` (the one-shot reveal) and `pitrRestorePlan` (a pure
 * plan read) deliberately have NO entry: neither wrote anything, exactly
 * as before the trio migration.
 */
export const databasesInvalidations = defineInvalidations(databasesEndpoints, {
    create: ({ keys }) => [
        ...databasesQueryKeys(keys),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    delete: ({ keys }) => [
        ...databasesQueryKeys(keys),
        orpc.services.key(),
        orpc.groups.key(),
    ],
    start: ({ keys }) => databasesQueryKeys(keys),
    stop: ({ keys }) => databasesQueryKeys(keys),
    restart: ({ keys }) => databasesQueryKeys(keys),
    resize: ({ keys }) => databasesQueryKeys(keys),
    upgradeEngine: ({ keys }) => databasesQueryKeys(keys),
    rotateCredentials: ({ keys }) => databasesQueryKeys(keys),
    restore: ({ keys }) => databasesQueryKeys(keys),
    deletePlan: ({ keys }) => databasesQueryKeys(keys),
    importDump: ({ keys }) => databasesQueryKeys(keys),
    backupScheduleCreate: ({ keys }) => databasesQueryKeys(keys),
    backupScheduleUpdate: ({ keys }) => databasesQueryKeys(keys),
    backupSchedulePause: ({ keys }) => databasesQueryKeys(keys),
    backupScheduleResume: ({ keys }) => databasesQueryKeys(keys),
    backupScheduleDelete: ({ keys }) => databasesQueryKeys(keys),
    backupRun: ({ keys }) => databasesQueryKeys(keys),
    backupDrill: ({ keys }) => databasesQueryKeys(keys),
    pitrEnable: ({ keys }) => databasesQueryKeys(keys),
    pitrDisable: ({ keys }) => databasesQueryKeys(keys),
    pitrBaseBackup: ({ keys }) => databasesQueryKeys(keys),
    pitrRestore: ({ keys }) => databasesQueryKeys(keys),
    pitrRollback: ({ keys }) => databasesQueryKeys(keys),
    haEnable: ({ keys }) => databasesQueryKeys(keys),
    haDisable: ({ keys }) => databasesQueryKeys(keys),
    haFailover: ({ keys }) => databasesQueryKeys(keys),
    haUpdate: ({ keys }) => databasesQueryKeys(keys),
    volumeBackupScheduleCreate: ({ keys }) => databasesQueryKeys(keys),
    volumeBackupScheduleUpdate: ({ keys }) => databasesQueryKeys(keys),
    volumeBackupScheduleDelete: ({ keys }) => databasesQueryKeys(keys),
    volumeBackupScheduleRun: ({ keys }) => databasesQueryKeys(keys),
    branchCreate: ({ keys }) => databasesQueryKeys(keys),
    branchDelete: ({ keys }) => databasesQueryKeys(keys),
    branchClone: ({ keys }) => databasesQueryKeys(keys),
    branchExpire: ({ keys }) => databasesQueryKeys(keys),
})
