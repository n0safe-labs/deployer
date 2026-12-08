'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import type {
    DatabaseHaEnableInput,
    DatabaseImportExecution,
    DatabaseListInput,
    DatabasePitrEnableInput,
} from '@deployer/bff-contracts'
import { MANAGED_DATABASE_DEFAULTS } from '@deployer/contracts-entities'
import type {
    DatabaseBackupScheduleCreateInput,
    ManagedDatabase,
    ManagedDatabaseEngine,
} from '@deployer/contracts-entities'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/**
 * The `/databases` screen's data.
 *
 * Every procedure here is the runtime's managed-database contract forwarded verbatim by
 * the BFF. The runtime owns access, provisioning, the one-shot reveal, retention, PITR
 * and HA; these hooks read one screen shape and invalidate the database scope after a
 * write. Nothing here polls.
 */

/** Every managed-database read and write. A write may move the detail, list or a tab. */
const DATABASES = [orpc.databases.key()] as const

/** Creating the listing service also moves the groups tree and the services list. */
const DATABASE_CREATED = [
    orpc.databases.key(),
    orpc.services.key(),
    orpc.groups.key(),
] as const

export function useDatabases(input: DatabaseListInput) {
    return useQuery({
        ...orpc.databases.list.queryOptions({ input: { query: input } }),
        placeholderData: keepPreviousData,
    })
}

export function useDatabase(databaseId: string) {
    return useQuery({
        ...orpc.databases.findById.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

// ── project choices ─────────────────────────────────────────────────────────

export interface DatabaseProjectOption {
    value: string
    label: string
    /** The group a new service is created in; null when the tree has no group for it. */
    groupId: string | null
    archived: boolean
}

/**
 * The project picker's options, from the same projects list every other settings screen
 * reads, plus the group that backs each project (the service-create route needs it).
 */
export function useDatabaseProjectChoices() {
    const projects = useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const tree = useQuery({
        ...orpc.groups.tree.queryOptions({ input: {} }),
        placeholderData: keepPreviousData,
    })
    const groups = tree.data?.groups ?? []
    const options: DatabaseProjectOption[] = (projects.data?.items ?? []).map(
        (project) => ({
            value: project.id,
            label: project.name,
            groupId:
                groups.find(
                    (group) =>
                        group.projectId === project.id &&
                        group.parentId === null
                )?.id ??
                groups.find((group) => group.projectId === project.id)?.id ??
                null,
            archived: project.archived,
        })
    )
    return {
        options,
        loading: projects.isPending || tree.isPending,
        failed:
            (projects.isError && projects.data === undefined) ||
            (tree.isError && tree.data === undefined),
        error: projects.error ?? tree.error,
    }
}

// ── create ──────────────────────────────────────────────────────────────────

export interface CreateManagedDatabaseInput {
    projectId: string
    /** The root group of the project; resolved from the groups tree. */
    groupId: string
    name: string
    engine: ManagedDatabaseEngine
    image?: string
    databaseName?: string
    username?: string
    publicPortTimeoutSeconds?: number
}

/**
 * Create the project service row the runtime links the database to, then the managed
 * database itself.
 *
 * The runtime's `create` input marks `serviceId` optional and its comment says the row is
 * created when absent, but the runtime implementation refuses an absent `serviceId`. The
 * only supported path today is therefore a real service row of type `database` followed
 * by `databases.create`; the second call is what provisions the swarm service and volume.
 * A service prepared before a failed database call is reused on retry by name, so a retry
 * does not add a second listing row.
 */
export function useCreateManagedDatabase(
    onCreated?: (database: ManagedDatabase) => void
) {
    const prepared = useRef(new Map<string, string>())
    const queryClient = useQueryClient()
    return useMutationToast<ManagedDatabase, Error, CreateManagedDatabaseInput>(
        {
            label: 'Create database',
            success: (database) => `${database.name} created`,
            invalidate: DATABASE_CREATED,
            mutationFn: async (input) => {
                const defaults = MANAGED_DATABASE_DEFAULTS[input.engine]
                const serviceKey = `${input.projectId}:${input.name}`
                let serviceId = prepared.current.get(serviceKey)
                if (serviceId === undefined) {
                    const service = await orpcClient.services.create({
                        groupId: input.groupId,
                        name: input.name,
                        kind: 'database',
                        source: 'image',
                        image: input.image ?? defaults.image,
                        port: defaults.port,
                    })
                    serviceId = service.id
                    prepared.current.set(serviceKey, serviceId)
                }
                const response = (await orpcClient.databases.create({
                    projectId: input.projectId,
                    serviceId,
                    name: input.name,
                    engine: input.engine,
                    ...(input.image === undefined
                        ? {}
                        : { image: input.image }),
                    ...(input.databaseName === undefined
                        ? {}
                        : { databaseName: input.databaseName }),
                    ...(input.username === undefined
                        ? {}
                        : { username: input.username }),
                    ...(input.publicPortTimeoutSeconds === undefined
                        ? {}
                        : {
                              publicPortTimeoutSeconds:
                                  input.publicPortTimeoutSeconds,
                          }),
                })) as unknown as ManagedDatabase | { body: ManagedDatabase }
                return 'body' in response ? response.body : response
            },
            onSuccess: (database) => {
                prepared.current.clear()
                onCreated?.(database)
            },
            onError: () => {
                // A failed provision can still leave the service row and a failed database row.
                for (const key of DATABASE_CREATED) {
                    void queryClient.invalidateQueries({ queryKey: key })
                }
            },
        }
    )
}

// ── lifecycle ───────────────────────────────────────────────────────────────

export function useStartDatabase() {
    return useMutationToast({
        label: 'Start database',
        success: 'Database started',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.start({ params: { id: databaseId } }),
        invalidate: DATABASES,
    })
}

export function useStopDatabase() {
    return useMutationToast({
        label: 'Stop database',
        success: 'Database stopped',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.stop({ params: { id: databaseId } }),
        invalidate: DATABASES,
    })
}

export function useRestartDatabase() {
    return useMutationToast({
        label: 'Restart database',
        success: 'Database restarted',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.restart({ params: { id: databaseId } }),
        invalidate: DATABASES,
    })
}

export function useDeleteDatabase(onDeleted?: () => void) {
    return useMutationToast({
        label: 'Delete database',
        success: (result) => result.message ?? 'Database deleted',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.delete({ params: { id: databaseId } }),
        invalidate: [
            orpc.databases.key(),
            orpc.services.key(),
            orpc.groups.key(),
        ],
        onSuccess: () => {
            onDeleted?.()
        },
    })
}

/**
 * The one-shot reveal. The result stays in the caller's state only; nothing here caches
 * it, writes it to storage or puts it in the URL.
 */
export function useRevealConnectionString() {
    return useMutationToast({
        label: 'Reveal connection string',
        success: 'Connection string revealed',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.connectionString({
                params: { id: databaseId },
            }),
    })
}

/**
 * Copy-ready commands and a `.env` snippet. The runtime builds them with a
 * `<password>` placeholder, so this read never carries the secret and is safe
 * to cache like any other screen read.
 */
export function useDatabaseConnectionHelper(databaseId: string) {
    return useQuery({
        ...orpc.databases.connectionHelper.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

// ── dump import ─────────────────────────────────────────────────────────────

export function useDatabaseImports(databaseId: string, enabled = true) {
    return useQuery({
        ...orpc.databases.importExecutionList.queryOptions({
            input: { params: { id: databaseId }, query: { limit: 20 } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export interface ImportDatabaseDumpInput {
    filename: string
    /** Base64 of the file bytes; the sheet reads the file and encodes it. */
    content: string
    replace: boolean
    confirm: boolean
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * The import is accepted, not awaited: the BFF/runtime return the `running`
 * ledger row at once and the Docker load continues as a job. The progress hook
 * below follows that row; this mutation only needs to surface a refusal or a
 * job that failed before the response was written.
 */
export function useImportDatabaseDump(databaseId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Import dump',
        success: (execution) =>
            execution.status === 'succeeded'
                ? `Imported ${String(execution.sizeBytes)} bytes`
                : 'The import was accepted and is running',
        mutationFn: async (input: ImportDatabaseDumpInput) => {
            const execution = await orpcClient.databases.importDump({
                params: { id: databaseId },
                body: input,
            })
            if (execution.status === 'failed') {
                throw new Error(
                    execution.error ??
                        'The runtime recorded the import as failed without a reason'
                )
            }
            return execution
        },
        invalidate: DATABASES,
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

/**
 * Follow one accepted import to its terminal row. The runtime serves the ledger
 * row as a `liveSnapshot` stream that ends at `succeeded`/`failed`; this hook
 * owns the subscription and aborts it when the sheet closes or the id changes.
 * The history is invalidated when the row becomes terminal so reopening the
 * sheet reads the durable result.
 */
export function useDatabaseImportProgress(
    databaseId: string,
    executionId: string | null
) {
    const queryClient = useQueryClient()
    const [execution, setExecution] = useState<DatabaseImportExecution | null>(
        null
    )
    const [error, setError] = useState<string | null>(null)
    // The stream is the live path; this read is the durable one. It seeds the
    // row after a reload and keeps a terminal result visible without opening a
    // subscription to a job that no longer changes.
    const job = useQuery({
        ...orpc.databases.importExecutionGet.queryOptions({
            input: {
                params: {
                    id: databaseId,
                    executionId: executionId ?? '',
                },
            },
        }),
        enabled: executionId !== null,
    })

    useEffect(() => {
        if (executionId === null || job.data === undefined) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the durable row seeds the live state when a job already finished
        setExecution(job.data)
    }, [executionId, job.data])

    useEffect(() => {
        if (executionId === null) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the stream resets when its execution key changes
            setExecution(null)
            setError(null)
            return
        }
        const controller = new AbortController()
        let stop: (() => void) | null = null
        setError(null)
        void (async () => {
            try {
                const stream = await orpcClient.databases.importExecutionStream(
                    {
                        params: { id: databaseId, executionId },
                    },
                    { signal: controller.signal }
                )
                const subscription = stream.subscribe({
                    next: (row) => {
                        if (controller.signal.aborted) return
                        setExecution(row)
                        if (row.status !== 'running') {
                            void queryClient.invalidateQueries({
                                queryKey: DATABASES,
                            })
                        }
                    },
                    error: (cause: unknown) => {
                        if (!controller.signal.aborted)
                            setError(messageOf(cause))
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) setError(messageOf(cause))
            }
        })()
        return () => {
            controller.abort()
            stop?.()
        }
    }, [databaseId, executionId, queryClient])

    return { execution, error }
}

// ── backups ─────────────────────────────────────────────────────────────────

export function useDatabaseBackupSchedules(databaseId: string) {
    return useQuery({
        ...orpc.databases.backupScheduleList.queryOptions({
            input: { query: { databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useDatabaseBackupExecutions(databaseId: string) {
    return useQuery({
        ...orpc.databases.backupExecutionList.queryOptions({
            input: { query: { databaseId, limit: 50 } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useCreateDatabaseBackupSchedule() {
    return useMutationToast({
        label: 'Add backup schedule',
        success: 'Backup schedule added',
        mutationFn: (input: DatabaseBackupScheduleCreateInput) =>
            orpcClient.databases.backupScheduleCreate(input),
        invalidate: DATABASES,
    })
}

export function useDeleteDatabaseBackupSchedule() {
    return useMutationToast({
        label: 'Delete backup schedule',
        success: 'Backup schedule deleted',
        mutationFn: (scheduleId: string) =>
            orpcClient.databases.backupScheduleDelete({
                params: { id: scheduleId },
            }),
        invalidate: DATABASES,
    })
}

/**
 * Restore drill: restore the artifact into a scratch database, verify the
 * checksum and probes, drop it. A failed drill throws so the toast names the
 * runtime's sentence; the history row keeps the recorded failure.
 */
export function useDrillDatabaseBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Verify backup',
        success: (outcome) => outcome.message,
        mutationFn: (input: { databaseId: string; executionId?: string }) =>
            orpcClient.databases.backupDrill({
                params: { id: input.databaseId },
                body:
                    input.executionId === undefined
                        ? {}
                        : { executionId: input.executionId },
            }),
        invalidate: DATABASES,
        onError: () => {
            // A failed drill is still a row with the failure recorded.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useRunDatabaseBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Back up database',
        success: (execution) =>
            execution.status === 'succeeded'
                ? `Backup completed: ${String(execution.sizeBytes)} bytes`
                : 'The backup is running',
        mutationFn: async (input: {
            databaseId: string
            scheduleId?: string
        }) => {
            const execution = await orpcClient.databases.backupRun({
                params: { id: input.databaseId },
                body:
                    input.scheduleId === undefined
                        ? {}
                        : { scheduleId: input.scheduleId },
            })
            // An execution that ran and failed is an error to the person, not a green success.
            if (execution.status === 'failed') {
                throw new Error(
                    execution.error ??
                        'The runtime recorded the backup as failed without a reason'
                )
            }
            return execution
        },
        invalidate: DATABASES,
        onError: () => {
            // The failed execution is still a row worth showing.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

// ── point-in-time recovery ──────────────────────────────────────────────────

export function useDatabasePitr(databaseId: string, enabled: boolean) {
    return useQuery({
        ...orpc.databases.pitrStatus.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useDatabasePitrWal(databaseId: string, enabled: boolean) {
    return useQuery({
        ...orpc.databases.pitrWal.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useEnableDatabasePitr() {
    return useMutationToast({
        label: 'Enable point-in-time recovery',
        success: 'Point-in-time recovery enabled',
        mutationFn: (input: {
            databaseId: string
            body?: DatabasePitrEnableInput
        }) =>
            orpcClient.databases.pitrEnable({
                params: { id: input.databaseId },
                body: input.body ?? {},
            }),
        invalidate: DATABASES,
    })
}

export function useDisableDatabasePitr() {
    return useMutationToast({
        label: 'Disable point-in-time recovery',
        success: 'Point-in-time recovery disabled; the archive was kept',
        mutationFn: (databaseId: string) =>
            orpcClient.databases.pitrDisable({ params: { id: databaseId } }),
        invalidate: DATABASES,
    })
}

export function useTakeDatabaseBaseBackup() {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Take base backup',
        success: (base) =>
            base.status === 'completed'
                ? 'Base backup completed'
                : 'Base backup running',
        mutationFn: async (databaseId: string) => {
            const base = await orpcClient.databases.pitrBaseBackup({
                params: { id: databaseId },
            })
            if (base.status === 'failed') {
                throw new Error(
                    base.error ??
                        'The runtime recorded the base backup as failed without a reason'
                )
            }
            return base
        },
        invalidate: DATABASES,
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function usePlanDatabaseRestore(databaseId: string) {
    return useMutationToast({
        label: 'Plan restore',
        success: 'Restore plan resolved',
        mutationFn: (targetTime: Date) =>
            orpcClient.databases.pitrRestorePlan({
                params: { id: databaseId },
                body: { targetTime },
            }),
    })
}

export function useExecuteDatabaseRestore(databaseId: string) {
    return useMutationToast({
        label: 'Restore database',
        success: (result) => result.message,
        mutationFn: (input: { targetTime: Date; confirm: boolean }) =>
            orpcClient.databases.pitrRestore({
                params: { id: databaseId },
                body: { targetTime: input.targetTime, confirm: input.confirm },
            }),
        invalidate: DATABASES,
    })
}

// ── streaming replication ───────────────────────────────────────────────────

export function useDatabaseHa(databaseId: string) {
    return useQuery({
        ...orpc.databases.haStatus.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useEnableDatabaseHa(databaseId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Enable high availability',
        success: (status) => status.message,
        mutationFn: async (input: DatabaseHaEnableInput) => {
            const status = await orpcClient.databases.haEnable({
                params: { id: databaseId },
                body: input,
            })
            if (
                status.status === 'failed' ||
                status.status === 'degraded' ||
                status.status === 'single-node'
            ) {
                throw new Error(status.lastError ?? status.message)
            }
            return status
        },
        invalidate: DATABASES,
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useDisableDatabaseHa(databaseId: string) {
    const queryClient = useQueryClient()
    return useMutationToast({
        label: 'Disable high availability',
        success: (status) => status.message,
        mutationFn: async () => {
            const status = await orpcClient.databases.haDisable({
                params: { id: databaseId },
            })
            if (status.status === 'failed') {
                throw new Error(status.lastError ?? status.message)
            }
            return status
        },
        invalidate: DATABASES,
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useFailoverDatabase(databaseId: string) {
    return useMutationToast({
        label: 'Fail over database',
        success: (result) => result.message,
        mutationFn: () =>
            orpcClient.databases.haFailover({
                params: { id: databaseId },
                body: { confirm: true },
            }),
        invalidate: DATABASES,
    })
}
