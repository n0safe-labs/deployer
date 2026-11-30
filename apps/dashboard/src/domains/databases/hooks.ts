'use client'

import { useMemo } from 'react'

import { useMockMutation, useMockQuery } from '@/mocks/use-mock'
import { useStore } from '@/mocks/store'

import {
    backupsStore,
    createDatabase,
    databaseMetrics,
    databasesStore,
    ensureSeeded,
    NODES,
    removeBackup,
    removeDatabase,
    renameDatabase,
    resizeDatabase,
    restartDatabase,
    restoreBackup,
    rotatePassword,
    setBackupSchedule,
    startBackup,
    startDatabase,
    stopDatabase,
    type BackupRow,
    type BackupSchedule,
    type DatabaseRow,
    type NewDatabaseInput,
} from './mock-data'

/**
 * Database hooks. They return the same shape a real `useQuery` hook would (`data`, `isPending`,
 * `isError`, `refetch`), so swapping to a procedure later means replacing the body of each
 * function with an `orpc.databases.*.queryOptions` call. Reads go through the store, so a
 * change (a database that finishes starting, a backup that completes) shows up at once.
 */

function useSeeded(projectId: string) {
    return useMockQuery(['databases', projectId], () => {
        ensureSeeded(projectId)
        return true
    })
}

export function useDatabases(projectId: string) {
    const query = useSeeded(projectId)
    const all = useStore(databasesStore)
    const data = useMemo<DatabaseRow[] | undefined>(
        () => (query.data === true ? all.filter((row) => row.projectId === projectId) : undefined),
        [query.data, all, projectId]
    )
    return {
        data,
        isPending: data === undefined,
        isError: query.isError,
        isFetching: query.isFetching,
        refetch: query.refetch,
    }
}

export function useDatabase(projectId: string, databaseId: string) {
    const list = useDatabases(projectId)
    const data = list.data?.find((row) => row.id === databaseId)
    return {
        data,
        isPending: list.isPending,
        /** Loaded, and no such database in this project. */
        notFound: !list.isPending && data === undefined,
        refetch: list.refetch,
    }
}

export function useDatabaseBackups(projectId: string, databaseId: string) {
    const query = useSeeded(projectId)
    const all = useStore(backupsStore)
    const data = useMemo<BackupRow[] | undefined>(
        () =>
            query.data === true
                ? all
                      .filter((backup) => backup.databaseId === databaseId)
                      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                : undefined,
        [query.data, all, databaseId]
    )
    return { data, isPending: data === undefined }
}

export function useDatabaseMetrics(database: DatabaseRow | undefined) {
    const id = database?.id
    const status = database?.status === 'stopped' ? 'stopped' : 'up'
    return useMemo(
        () =>
            database
                ? databaseMetrics({
                      id: database.id,
                      connections: database.connections,
                      maxConnections: database.maxConnections,
                      usedBytes: database.usedBytes,
                      status: database.status,
                  })
                : undefined,
        // Re-draw when the database appears, stops or starts, not on every connection tick.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [id, status, database?.usedBytes]
    )
}

export function useNodes() {
    return useMockQuery(['nodes'], () => NODES)
}

// ── mutations ────────────────────────────────────────────────────────────────

type Named = { id: string; name: string }

export function useCreateDatabase(onDone?: (row: DatabaseRow) => void) {
    return useMockMutation<NewDatabaseInput, DatabaseRow>({
        label: 'Create database',
        success: (row) => `Database ${row.name} created`,
        run: (input) => createDatabase(input),
        onSuccess: (row) => onDone?.(row),
    })
}

export function useStartDatabase() {
    return useMockMutation<Named>({
        label: 'Start database',
        success: (_, v) => `${v.name} is starting`,
        run: (v) => {
            startDatabase(v.id)
        },
    })
}

export function useStopDatabase() {
    return useMockMutation<Named>({
        label: 'Stop database',
        success: (_, v) => `${v.name} stopped`,
        run: (v) => {
            stopDatabase(v.id)
        },
    })
}

export function useRestartDatabase() {
    return useMockMutation<Named>({
        label: 'Restart database',
        success: (_, v) => `${v.name} is restarting`,
        run: (v) => {
            restartDatabase(v.id)
        },
    })
}

export function useRemoveDatabase(onDone?: () => void) {
    return useMockMutation<Named>({
        label: 'Delete database',
        success: (_, v) => `Database ${v.name} deleted`,
        run: (v) => {
            removeDatabase(v.id)
        },
        onSuccess: () => onDone?.(),
    })
}

export function useRenameDatabase() {
    return useMockMutation<{ id: string; name: string }>({
        label: 'Rename database',
        success: (_, v) => `Database renamed to ${v.name}`,
        run: (v) => {
            renameDatabase(v.id, v.name)
        },
    })
}

export function useResizeDatabase() {
    return useMockMutation<{ id: string; storageBytes: number }>({
        label: 'Resize storage',
        success: 'Storage resized',
        run: (v) => {
            resizeDatabase(v.id, v.storageBytes)
        },
    })
}

export function useRotatePassword() {
    return useMockMutation<Named>({
        label: 'Rotate password',
        success: (_, v) => `Password rotated for ${v.name}`,
        run: (v) => {
            rotatePassword(v.id)
        },
    })
}

export function useBackUpNow() {
    return useMockMutation<Named>({
        label: 'Back up now',
        success: (_, v) => `Backup of ${v.name} started`,
        latency: 200,
        run: (v) => {
            startBackup(v.id)
        },
    })
}

export function useRestoreBackup() {
    return useMockMutation<{ databaseId: string; backupId: string; name: string }>({
        label: 'Restore backup',
        success: (_, v) => `Restoring ${v.name}`,
        run: (v) => {
            restoreBackup(v.databaseId, v.backupId)
        },
    })
}

export function useRemoveBackup() {
    return useMockMutation<{ backupId: string }>({
        label: 'Delete backup',
        success: 'Backup deleted',
        run: (v) => {
            removeBackup(v.backupId)
        },
    })
}

export function useSetBackupSchedule() {
    return useMockMutation<{ id: string; schedule: BackupSchedule | null }>({
        label: 'Save backup schedule',
        success: (_, v) => (v.schedule ? 'Backup schedule saved' : 'Scheduled backups turned off'),
        run: (v) => {
            setBackupSchedule(v.id, v.schedule)
        },
    })
}
