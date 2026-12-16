import { Context, Effect, Fiber } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    databaseImportContainerName,
    databaseImportVolumeName,
} from '../database-import/database-import.rules'
import {
    DATABASE_IMPORT_INTERRUPTED,
    DatabaseImportStore,
} from '../repositories/database-import.repository'

export type DatabaseImportJobsShape = ServiceLifecycleShape<
    DatabaseImportStore | DockerEngine
> & {
    /**
     * Fork one import and return as soon as it is running. The fiber is owned by
     * this service, not by the RPC that accepted the job, so a caller that
     * disconnects (or an edge that reaches its deadline) does not cancel the
     * import. `onModuleDestroy` interrupts the tracked fibers, which runs their
     * cleanup finalizers and the ledger's interruption write.
     */
    readonly start: <R>(
        executionId: string,
        effect: Effect.Effect<void, never, R>
    ) => Effect.Effect<void, never, R>
    /** Interrupt one running import; the caller's finalizers make the row terminal. */
    readonly interrupt: (executionId: string) => Effect.Effect<void>
    readonly interruptAll: () => Effect.Effect<void>
}

/**
 * The in-process registry behind a dump import.
 *
 * A managed-database import is a long-running operation: the dump can take far
 * longer than one request, so the RPC starts it here and returns the ledger row
 * while the screen follows the execution stream. Keeping the fiber in one
 * service (rather than a bare `forkDetach`) gives the runtime a shutdown hook:
 * an interrupt runs the import's container/volume finalizers and writes the
 * terminal `failed` row instead of leaving `running` behind.
 */
export class DatabaseImportJobs extends Context.Service<
    DatabaseImportJobs,
    DatabaseImportJobsShape
>()('runtime/DatabaseImportJobs') {
    static readonly live = class DatabaseImportJobsImpl implements DatabaseImportJobsShape {
        private readonly fibers = new Map<string, Fiber.Fiber<void>>()

        start<R>(
            executionId: string,
            effect: Effect.Effect<void, never, R>
        ): Effect.Effect<void, never, R> {
            return Effect.gen({ self: this }, function* () {
                const existing = this.fibers.get(executionId)
                if (existing !== undefined) {
                    this.fibers.delete(executionId)
                    yield* Fiber.interrupt(existing)
                }
                const fiber = yield* Effect.forkDetach(effect)
                this.fibers.set(executionId, fiber)
                fiber.addObserver(() => {
                    if (this.fibers.get(executionId) === fiber) {
                        this.fibers.delete(executionId)
                    }
                })
            })
        }

        interrupt(
            executionId: string
        ): ReturnType<DatabaseImportJobsShape['interrupt']> {
            return Effect.gen({ self: this }, function* () {
                const fiber = this.fibers.get(executionId)
                if (fiber === undefined) return
                this.fibers.delete(executionId)
                yield* Fiber.interrupt(fiber).pipe(Effect.ignore)
            })
        }

        interruptAll(): ReturnType<DatabaseImportJobsShape['interruptAll']> {
            return Effect.gen({ self: this }, function* () {
                const fibers = [...this.fibers.values()]
                this.fibers.clear()
                yield* Effect.forEach(
                    fibers,
                    (fiber) => Fiber.interrupt(fiber).pipe(Effect.ignore),
                    { discard: true }
                )
            })
        }

        /**
         * A process restart cannot run a fiber finalizer, so any row the previous
         * process left `running` is reaped here. The row becomes terminal AND the
         * container/temp volume are removed: the deterministic names derive from
         * the execution id, so cleanup does not need a live Docker object.
         */
        onModuleInit(): ReturnType<
            NonNullable<DatabaseImportJobsShape['onModuleInit']>
        > {
            return Effect.gen({ self: this }, function* () {
                const store = yield* DatabaseImportStore
                const stale = yield* store
                    .listRunning()
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Stale database imports could not be read: ${String(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                if (stale.length === 0) return
                const docker = yield* DockerEngine
                for (const execution of stale) {
                    yield* docker.containers
                        .removeIfExists(
                            databaseImportContainerName(execution.id),
                            { removeVolumes: true }
                        )
                        .pipe(Effect.ignore)
                    yield* docker.volumes
                        .remove(databaseImportVolumeName(execution.id))
                        .pipe(Effect.ignore)
                    yield* store
                        .finish(execution.id, {
                            status: 'failed',
                            error: DATABASE_IMPORT_INTERRUPTED,
                        })
                        .pipe(Effect.ignore)
                }
                yield* Effect.logInfo(
                    `Marked ${String(stale.length)} interrupted database import${stale.length === 1 ? '' : 's'} failed and released their containers`
                )
            })
        }

        onModuleDestroy(): ReturnType<
            NonNullable<DatabaseImportJobsShape['onModuleDestroy']>
        > {
            return this.interruptAll()
        }
    }
}
