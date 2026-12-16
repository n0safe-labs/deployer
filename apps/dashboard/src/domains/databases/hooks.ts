'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import type {
    DatabaseBackupScheduleCreateInput,
    DatabaseBackupScheduleUpdateInput,
    DatabaseHaEnableInput,
    DatabaseHaUpdateInput,
    DatabaseImportExecution,
    DatabaseListInput,
    DatabasePitrEnableInput,
    ServiceVolumeBackupScheduleCreateInput,
    ServiceVolumeBackupScheduleUpdateInput,
} from '@deployer/bff-contracts'
import { MANAGED_DATABASE_DEFAULTS } from '@deployer/contracts-entities'
import type {
    ManagedDatabase,
    ManagedDatabaseEngine,
} from '@deployer/contracts-entities'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { databasesEndpoints } from './endpoints'
import { databasesInvalidations } from './invalidations'

/**
 * The `/databases` screen's data.
 *
 * Every procedure here is the runtime's managed-database contract forwarded verbatim by
 * the BFF. The runtime owns access, provisioning, the one-shot reveal, retention, PITR
 * and HA; these hooks read one screen shape and invalidate the database scope after a
 * write. Nothing here polls.
 */

/**
 * The broad database scope, kept only for the two manual paths the trio
 * does not cover: the import-progress stream invalidating on a terminal
 * row, and (via `DATABASE_CREATED`) a failed create's error path.
 */
const DATABASES = [orpc.databases.key()] as const

/** Creating the listing service also moves the groups tree and the services list. */
const DATABASE_CREATED = [
    orpc.databases.key(),
    orpc.services.key(),
    orpc.groups.key(),
] as const

export function useDatabases(input: DatabaseListInput) {
    return useQuery({
        ...databasesEndpoints.list.queryOptions({ input: { query: input } }),
        placeholderData: keepPreviousData,
    })
}

export function useDatabase(databaseId: string) {
    return useQuery({
        ...databasesEndpoints.findById.queryOptions({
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
        ...databasesEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const tree = useQuery({
        ...databasesEndpoints.groupsTree.queryOptions({ input: {} }),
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
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast<ManagedDatabase, Error, CreateManagedDatabaseInput>(
        {
            label: 'Create database',
            success: (database) => `${database.name} created`,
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
                const response = (await databasesEndpoints.create.call({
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
                })) as unknown as ManagedDatabase | { body: ManagedDatabase }
                return 'body' in response ? response.body : response
            },
            onSuccess: enhanced.create.withInvalidationOnSuccess(
                // eslint-disable-next-line react-hooks/refs -- onSuccess runs outside render; ref cleared after mutation settles
                (database) => {
                    prepared.current.clear()
                    // The invalidation wrapper types its callback data as
                    // `unknown` (see domains/access/hooks.ts for the same
                    // cast); this mutation's output is `ManagedDatabase`.
                    onCreated?.(database)
                }
            ),
            onError: () => {
                // Preserved error-path invalidation (the success path is
                // declarative now): a failed provision can still leave the
                // service row and a failed database row.
                for (const key of DATABASE_CREATED) {
                    void queryClient.invalidateQueries({ queryKey: key })
                }
            },
        }
    )
}

// ── lifecycle ───────────────────────────────────────────────────────────────

export function useStartDatabase() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Start database',
        success: 'Database started',
        mutationFn: (databaseId: string) =>
            databasesEndpoints.start.call({ params: { id: databaseId } }),
        onSuccess: enhanced.start.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useStopDatabase() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Stop database',
        success: 'Database stopped',
        mutationFn: (databaseId: string) =>
            databasesEndpoints.stop.call({ params: { id: databaseId } }),
        onSuccess: enhanced.stop.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useRestartDatabase() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Restart database',
        success: 'Database restarted',
        mutationFn: (databaseId: string) =>
            databasesEndpoints.restart.call({ params: { id: databaseId } }),
        onSuccess: enhanced.restart.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDeleteDatabase(onDeleted?: () => void) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete database',
        success: (result) => result.message,
        mutationFn: (input: {
            id: string
            confirmationToken: string
            keepVolume: boolean
        }) =>
            databasesEndpoints.delete.call({
                params: { id: input.id },
                body: {
                    confirmationToken: input.confirmationToken,
                    keepVolume: input.keepVolume,
                },
            }),
        onSuccess: enhanced.delete.withInvalidationOnSuccess(() => {
            onDeleted?.()
        }),
    })
}

// ── lifecycle ledger (C08) ──────────────────────────────────────────────────

/** The operation history, newest first. No polling: a write invalidates it. */
export function useDatabaseOperations(databaseId: string, enabled = true) {
    return useQuery({
        ...databasesEndpoints.operations.queryOptions({
            input: { params: { id: databaseId }, query: { limit: 25 } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useDatabaseOperation(
    databaseId: string,
    operationId: string | null
) {
    return useQuery({
        ...databasesEndpoints.operation.queryOptions({
            input: {
                params: { id: databaseId, operationId: operationId ?? '' },
            },
        }),
        enabled: operationId !== null && databaseId !== '',
    })
}

/**
 * The real health read. `ready` only appears after the runtime's in-container
 * probe answered; a recorded `running` row with no task reads `unreachable`.
 */
export function useDatabaseHealth(databaseId: string, enabled = true) {
    return useQuery({
        ...databasesEndpoints.health.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useResizeDatabase(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Resize database',
        success: 'Database resize applied',
        mutationFn: (input: { cpuMillicores: number; memoryMb: number }) =>
            databasesEndpoints.resize.call({
                params: { id: databaseId },
                body: input,
            }),
        onSuccess: enhanced.resize.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/**
 * A same-engine, same-major image update. A major change is refused by the
 * runtime with `engine_upgrade_requires_restore`; the tab shows the manual
 * path instead of pretending an in-place upgrade exists.
 */
export function useUpgradeDatabaseEngine(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Update database engine',
        success: 'Engine image updated',
        mutationFn: (image: string) =>
            databasesEndpoints.upgradeEngine.call({
                params: { id: databaseId },
                body: { image },
            }),
        onSuccess: enhanced.upgradeEngine.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

/** A manual rotation; the runtime never returns the new password. */
export function useRotateDatabaseCredentials(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Rotate database credentials',
        success:
            'Database credentials rotated; redeploy services to pick them up',
        mutationFn: () =>
            databasesEndpoints.rotateCredentials.call({
                params: { id: databaseId },
            }),
        onSuccess: enhanced.rotateCredentials.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useRestoreDatabaseBackup(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Restore backup',
        success: 'Backup restored and probed',
        mutationFn: (executionId: string) =>
            databasesEndpoints.restore.call({
                params: { id: databaseId },
                body: { executionId, confirm: true },
            }),
        onSuccess: enhanced.restore.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation: a refused/failed restore
            // is still a ledger row worth showing.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

/**
 * The delete plan: dependents plus the one-shot token (10 minutes). The token
 * lives in component state only — it is never stored, cached or put in the URL.
 */
export function useDatabaseDeletePlan(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Plan database deletion',
        success: 'Delete plan ready',
        mutationFn: () =>
            databasesEndpoints.deletePlan.call({
                params: { id: databaseId },
            }),
        onSuccess: enhanced.deletePlan.withInvalidationOnSuccess(() => {
            /* noop */
        }),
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
        ...databasesEndpoints.connectionHelper.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

// ── dump import ─────────────────────────────────────────────────────────────

export function useDatabaseImports(databaseId: string, enabled = true) {
    return useQuery({
        ...databasesEndpoints.importExecutionList.queryOptions({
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
    /**
     * Client-chosen retry key. A resend with the same key (and database) returns
     * the first ledger row instead of starting a second Docker load.
     */
    idempotencyKey?: string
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
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Import dump',
        success: (execution) =>
            execution.status === 'succeeded'
                ? `Imported ${String(execution.sizeBytes)} bytes`
                : 'The import was accepted and is running',
        mutationFn: async (input: ImportDatabaseDumpInput) => {
            const execution = await databasesEndpoints.importDump.call({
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
        onSuccess: enhanced.importDump.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation.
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
        ...databasesEndpoints.importExecutionGet.queryOptions({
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
        ...databasesEndpoints.backupScheduleList.queryOptions({
            input: { query: { databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useDatabaseBackupExecutions(databaseId: string) {
    return useQuery({
        ...databasesEndpoints.backupExecutionList.queryOptions({
            input: { query: { databaseId, limit: 50 } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

/** The safe offsite status: whether S3 is configured and healthy, never a credential. */
export function useDatabaseBackupDestinationStatus(databaseId: string) {
    return useQuery({
        ...databasesEndpoints.backupDestinationStatus.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

/** Schedule audit history, newest first. No polling: a write invalidates it. */
export function useDatabaseBackupScheduleEvents(databaseId: string) {
    return useQuery({
        ...databasesEndpoints.backupScheduleEvents.queryOptions({
            input: { params: { id: databaseId }, query: { limit: 50 } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useCreateDatabaseBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Add backup schedule',
        success: 'Backup schedule added',
        mutationFn: (input: DatabaseBackupScheduleCreateInput) =>
            databasesEndpoints.backupScheduleCreate.call(input),
        onSuccess: enhanced.backupScheduleCreate.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function useUpdateDatabaseBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Update backup schedule',
        success: 'Backup schedule updated',
        mutationFn: (input: {
            scheduleId: string
            input: DatabaseBackupScheduleUpdateInput
        }) =>
            databasesEndpoints.backupScheduleUpdate.call({
                params: { id: input.scheduleId },
                body: input.input,
            }),
        onSuccess: enhanced.backupScheduleUpdate.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function usePauseDatabaseBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Pause backup schedule',
        success: 'Backup schedule paused',
        mutationFn: (input: { scheduleId: string; reason?: string }) =>
            databasesEndpoints.backupSchedulePause.call({
                params: { id: input.scheduleId },
                body:
                    input.reason === undefined || input.reason.trim() === ''
                        ? {}
                        : { reason: input.reason.trim() },
            }),
        onSuccess: enhanced.backupSchedulePause.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function useResumeDatabaseBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Resume backup schedule',
        success: 'Backup schedule resumed',
        mutationFn: (input: { scheduleId: string }) =>
            databasesEndpoints.backupScheduleResume.call({
                params: { id: input.scheduleId },
            }),
        onSuccess: enhanced.backupScheduleResume.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function useDeleteDatabaseBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete backup schedule',
        success: 'Backup schedule deleted',
        mutationFn: (scheduleId: string) =>
            databasesEndpoints.backupScheduleDelete.call({
                params: { id: scheduleId },
            }),
        onSuccess: enhanced.backupScheduleDelete.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

/**
 * Restore drill: restore the artifact into a scratch database, verify the
 * checksum and probes, drop it. A failed drill throws so the toast names the
 * runtime's sentence; the history row keeps the recorded failure.
 */
export function useDrillDatabaseBackup() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Verify backup',
        success: (outcome) => outcome.message,
        mutationFn: (input: { databaseId: string; executionId?: string }) =>
            databasesEndpoints.backupDrill.call({
                params: { id: input.databaseId },
                body:
                    input.executionId === undefined
                        ? {}
                        : { executionId: input.executionId },
            }),
        onSuccess: enhanced.backupDrill.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation: a failed drill is still a
            // row with the failure recorded.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useRunDatabaseBackup() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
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
            const execution = await databasesEndpoints.backupRun.call({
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
        onSuccess: enhanced.backupRun.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation: the failed execution is
            // still a row worth showing.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

// ── point-in-time recovery ──────────────────────────────────────────────────

export function useDatabasePitr(databaseId: string, enabled: boolean) {
    return useQuery({
        ...databasesEndpoints.pitrStatus.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useDatabasePitrWal(databaseId: string, enabled: boolean) {
    return useQuery({
        ...databasesEndpoints.pitrWal.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useEnableDatabasePitr() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Enable point-in-time recovery',
        success: 'Point-in-time recovery enabled',
        mutationFn: (input: {
            databaseId: string
            body?: DatabasePitrEnableInput
        }) =>
            databasesEndpoints.pitrEnable.call({
                params: { id: input.databaseId },
                body: input.body ?? {},
            }),
        onSuccess: enhanced.pitrEnable.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useDisableDatabasePitr() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Disable point-in-time recovery',
        success: 'Point-in-time recovery disabled; the archive was kept',
        mutationFn: (databaseId: string) =>
            databasesEndpoints.pitrDisable.call({
                params: { id: databaseId },
            }),
        onSuccess: enhanced.pitrDisable.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useTakeDatabaseBaseBackup() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Take base backup',
        success: (base) =>
            base.status === 'completed'
                ? 'Base backup completed'
                : 'Base backup running',
        mutationFn: async (databaseId: string) => {
            const base = await databasesEndpoints.pitrBaseBackup.call({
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
        onSuccess: enhanced.pitrBaseBackup.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation.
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

export function useDatabasePitrRestoreHistory(
    databaseId: string,
    enabled: boolean
) {
    return useQuery({
        ...databasesEndpoints.pitrRestoreHistory.queryOptions({
            input: { params: { id: databaseId }, query: { limit: 25 } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && databaseId !== '',
    })
}

export function useRollbackDatabasePitr(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Roll back database restore',
        success: (result) => result.message,
        mutationFn: (input: { restorePointId?: string; confirm: boolean }) =>
            databasesEndpoints.pitrRollback.call({
                params: { id: databaseId },
                body: {
                    confirm: input.confirm,
                    ...(input.restorePointId === undefined
                        ? {}
                        : { restorePointId: input.restorePointId }),
                },
            }),
        onSuccess: enhanced.pitrRollback.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

export function useExecuteDatabaseRestore(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Restore database',
        success: (result) => result.message,
        mutationFn: (input: { targetTime: Date; confirm: boolean }) =>
            databasesEndpoints.pitrRestore.call({
                params: { id: databaseId },
                body: { targetTime: input.targetTime, confirm: input.confirm },
            }),
        onSuccess: enhanced.pitrRestore.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}

// ── streaming replication ───────────────────────────────────────────────────

export function useDatabaseHa(databaseId: string) {
    return useQuery({
        ...databasesEndpoints.haStatus.queryOptions({
            input: { params: { id: databaseId } },
        }),
        placeholderData: keepPreviousData,
        enabled: databaseId !== '',
    })
}

export function useEnableDatabaseHa(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Enable high availability',
        success: (status) => status.message,
        mutationFn: async (input: DatabaseHaEnableInput) => {
            const status = await databasesEndpoints.haEnable.call({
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
        onSuccess: enhanced.haEnable.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useUpdateDatabaseHa(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Update high availability',
        success: (status) => status.message,
        mutationFn: async (input: DatabaseHaUpdateInput) => {
            const status = await databasesEndpoints.haUpdate.call({
                params: { id: databaseId },
                body: input,
            })
            if (status.status === 'failed' || status.status === 'degraded') {
                throw new Error(status.lastError ?? status.message)
            }
            return status
        },
        onSuccess: enhanced.haUpdate.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

export function useDisableDatabaseHa(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Disable high availability',
        success: (status) => status.message,
        mutationFn: async () => {
            const status = await databasesEndpoints.haDisable.call({
                params: { id: databaseId },
            })
            if (status.status === 'failed') {
                throw new Error(status.lastError ?? status.message)
            }
            return status
        },
        onSuccess: enhanced.haDisable.withInvalidationOnSuccess(() => {
            /* noop */
        }),
        onError: () => {
            // Preserved error-path invalidation.
            void queryClient.invalidateQueries({
                queryKey: orpc.databases.key(),
            })
        },
    })
}

// ── scheduled service-volume backups ────────────────────────────────────────

export function useVolumeBackupSchedules(serviceId?: string) {
    return useQuery({
        ...databasesEndpoints.volumeBackupScheduleList.queryOptions({
            input: {
                query: {
                    ...(serviceId === undefined ? {} : { serviceId }),
                    limit: 100,
                },
            },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useVolumeBackupScheduleRuns(
    scheduleId: string,
    enabled = true
) {
    return useQuery({
        ...databasesEndpoints.volumeBackupScheduleRuns.queryOptions({
            input: { params: { id: scheduleId }, query: { limit: 25 } },
        }),
        placeholderData: keepPreviousData,
        enabled: enabled && scheduleId !== '',
    })
}

export function useCreateVolumeBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Add volume backup schedule',
        success: (schedule) =>
            `Backup schedule created for ${schedule.volumeName}`,
        mutationFn: (input: ServiceVolumeBackupScheduleCreateInput) =>
            databasesEndpoints.volumeBackupScheduleCreate.call(input),
        onSuccess:
            enhanced.volumeBackupScheduleCreate.withInvalidationOnSuccess(
                () => {
                    /* noop */
                }
            ),
    })
}

export function useUpdateVolumeBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Update volume backup schedule',
        success: 'Volume backup schedule updated',
        mutationFn: (input: {
            scheduleId: string
            patch: ServiceVolumeBackupScheduleUpdateInput
        }) =>
            databasesEndpoints.volumeBackupScheduleUpdate.call({
                params: { id: input.scheduleId },
                body: input.patch,
            }),
        onSuccess:
            enhanced.volumeBackupScheduleUpdate.withInvalidationOnSuccess(
                () => {
                    /* noop */
                }
            ),
    })
}

export function useDeleteVolumeBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Delete volume backup schedule',
        success: (result) => result.message,
        mutationFn: (scheduleId: string) =>
            databasesEndpoints.volumeBackupScheduleDelete.call({
                params: { id: scheduleId },
            }),
        onSuccess:
            enhanced.volumeBackupScheduleDelete.withInvalidationOnSuccess(
                () => {
                    /* noop */
                }
            ),
    })
}

export function useRunVolumeBackupSchedule() {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Run volume backup schedule',
        success: (result) =>
            `Volume backup ${result.run.status}: ${String(result.run.sizeBytes)} bytes`,
        mutationFn: (scheduleId: string) =>
            databasesEndpoints.volumeBackupScheduleRun.call({
                params: { id: scheduleId },
            }),
        onSuccess: enhanced.volumeBackupScheduleRun.withInvalidationOnSuccess(
            () => {
                /* noop */
            }
        ),
    })
}

export function useFailoverDatabase(databaseId: string) {
    const queryClient = useQueryClient()
    const enhanced = wrapWithInvalidations(
        databasesEndpoints,
        databasesInvalidations,
        queryClient
    )
    return useMutationToast({
        label: 'Fail over database',
        success: (result) => result.message,
        mutationFn: () =>
            databasesEndpoints.haFailover.call({
                params: { id: databaseId },
                body: { confirm: true },
            }),
        onSuccess: enhanced.haFailover.withInvalidationOnSuccess(() => {
            /* noop */
        }),
    })
}
