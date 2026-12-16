import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    databaseImportContainerName,
    databaseImportVolumeName,
} from '../../database-import/database-import.rules'
import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { DatabaseImportStore } from '../../repositories/database-import.repository'
import { DatabaseOperationStore } from '../../repositories/database-operation.repository'

import type { DatabaseOperation } from '@deployer/runtime-contracts'

const DEFAULT_STALE_MS = 15 * 60 * 1_000

export type DatabaseOperationReaperResult = {
    readonly reaped: readonly DatabaseOperation[]
    readonly cleaned: number
}

export type DatabaseOperationReaperShape = {
    /**
     * Mark stale pending/running operations failed/interrupted and clean the
     * deterministic Docker resources derived from the operation params.
     */
    readonly reapStale: (input?: {
        readonly now?: Date
        readonly staleMs?: number
    }) => Effect.Effect<
        DatabaseOperationReaperResult,
        unknown,
        | DatabaseOperationStore
        | DockerEngine
        | DatabaseImportStore
        | RuntimeDb
        | RuntimeDatabasePort
    >
}

function executionIdOf(operation: DatabaseOperation): string | null {
    const params = operation.params
    if (params === null) return null
    const value = params.executionId
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * G09 F4 — interrupted-operation reaper.
 *
 * A replica that dies cannot close its own operation row. `reapStale` flips
 * expired leases / stale pending rows to `failed` + state `interrupted` in one
 * conditional UPDATE, then removes the deterministic resources named by the
 * row's params (the one-shot import container + temp volume derived from the
 * execution id) and closes the matching file-backed import ledger row.
 */
export class DatabaseOperationReaper extends Context.Service<
    DatabaseOperationReaper,
    DatabaseOperationReaperShape
>()('runtime/DatabaseOperationReaper') {
    static readonly live = class DatabaseOperationReaperImpl implements DatabaseOperationReaperShape {
        reapStale(
            input: {
                readonly now?: Date
                readonly staleMs?: number
            } = {}
        ): ReturnType<DatabaseOperationReaperShape['reapStale']> {
            return Effect.gen({ self: this }, function* () {
                const operations = yield* DatabaseOperationStore
                const docker = yield* DockerEngine
                const imports = yield* DatabaseImportStore
                const now = input.now ?? new Date()
                const reaped = yield* operations.reapStale(
                    now,
                    input.staleMs ?? DEFAULT_STALE_MS
                )
                let cleaned = 0
                for (const operation of reaped) {
                    const executionId = executionIdOf(operation)
                    if (executionId === null) continue
                    if (
                        operation.kind !== 'import' &&
                        operation.kind !== 'drill' &&
                        operation.kind !== 'backup'
                    ) {
                        continue
                    }
                    yield* docker.containers
                        .removeIfExists(
                            databaseImportContainerName(executionId),
                            { removeVolumes: true }
                        )
                        .pipe(Effect.ignore)
                    yield* docker.volumes
                        .remove(databaseImportVolumeName(executionId))
                        .pipe(Effect.ignore)
                    if (operation.kind === 'import') {
                        yield* imports
                            .finish(executionId, {
                                status: 'failed',
                                error:
                                    operation.error ??
                                    'operation_interrupted: the runtime stopped before the import finished',
                            })
                            .pipe(Effect.ignore)
                    }
                    cleaned += 1
                }
                return { reaped, cleaned }
            })
        }
    }
}

/** Periodic sweep wrapper; wire as a `serviceLifecycle` provider (see report). */
export class DatabaseOperationReaperScheduler extends Context.Service<
    DatabaseOperationReaperScheduler,
    ServiceLifecycleShape<
        DatabaseOperationStore | DockerEngine | DatabaseImportStore
    > & { readonly run: () => Effect.Effect<void> }
>()('runtime/DatabaseOperationReaperScheduler') {
    static readonly live = {
        run: () =>
            Effect.gen(function* () {
                const reaper = yield* DatabaseOperationReaper
                yield* Effect.sleep('60 seconds')
                yield* reaper.reapStale()
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `database operation reaper sweep failed: ${String(cause)}`
                    )
                ),
                Effect.forever,
                Effect.asVoid
            ),
    }
}
