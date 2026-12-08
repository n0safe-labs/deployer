import { Cause, Context, Effect, Exit, Ref, Stream } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type {
    DatabaseImportExecution,
    DatabaseImportInput,
} from '@deployer/runtime-contracts'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot.utils'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import {
    buildDatabaseImportContainer,
    databaseImportFailure,
    databaseImportPlanRefusal,
    databaseImportVolumeName,
    planDatabaseImport,
    redactImportError,
    safeMysqlIdentifier,
    validateDatabaseImport,
} from '../database-import.rules'
import { managedDatabaseTargetServiceName } from '../managed-database.rules'
import {
    DATABASE_IMPORT_INTERRUPTED,
    DatabaseImportStore,
    type DatabaseImportStoreShape,
} from '../repositories/database-import.repository'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

import { DatabaseImportJobs } from './database-import-jobs.service'
import { ManagedDatabaseService } from './managed-database.service'

export type DatabaseImportServiceShape = DatabaseImportServiceImpl

function reasonOf(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof cause.reason === 'string'
    ) {
        return cause.reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

type ImportCredential = {
    readonly id: string
    readonly image: string
    readonly engine: DatabaseImportExecution['engine']
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
}

type ImportJob = {
    readonly docker: DockerEngineShape
    readonly ledger: DatabaseImportStoreShape
    readonly credential: ImportCredential
    readonly input: DatabaseImportInput
    readonly mode: DatabaseImportExecution['mode']
    readonly archive: 'none' | 'plain' | 'gzip'
    readonly executionId: string
}

/**
 * Dump import for a managed database (FEAT-007, phase 1).
 *
 * The runtime keeps the rules: a running database is required, the engine
 * decides the tool, Redis is refused, a replacement needs an explicit
 * confirmation, and the dump is bounded before Docker is touched. The bytes
 * travel to a one-shot container on the managed-database overlay through a
 * named temp volume; the container and volume are acquired as scoped resources
 * and released in reverse order on success, failure or interruption.
 *
 * The import itself is a job. The RPC validates the request, writes the
 * `running` ledger row and hands the execution to `DatabaseImportJobs`; it
 * returns that row immediately. The screen follows the ledger row on the
 * execution stream, so an edge deadline cannot cancel a Docker process that is
 * still loading. When the job is interrupted, its finalizer writes `failed`
 * and the row never stays `running`.
 *
 * What goes into the ledger is deliberately boring: status, size, timestamps,
 * mode and a bounded error sentence. The password and the dump never leave the
 * request/container boundary, and the error helpers redact the password as a
 * last line of defence.
 */
export class DatabaseImportServiceImpl {
    importDump(
        input: DatabaseImportInput & {
            readonly databaseId: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const ledger = yield* DatabaseImportStore
            const databases = yield* ManagedDatabaseService

            // Read the row WITHOUT the sealed password first: every refusal
            // (engine, size, stopped) must be decided before the secret is
            // decrypted, and a Redis import never decrypts it at all.
            const database = yield* store.findById(input.databaseId)
            if (database === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${input.databaseId}" was not found`,
                    })
                )
            }

            const validated = validateDatabaseImport(database.engine, input)
            if (!validated.ok) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: validated.reason })
                )
            }

            if (database.status !== 'running') {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Managed database "${database.name}" is ${database.status}; start it before importing a dump.`,
                    })
                )
            }

            // A running row is not enough: the swarm task is what the import
            // container actually has to reach.
            yield* databases.findRunningContainer(input.databaseId).pipe(
                Effect.mapError(
                    () =>
                        new RuntimeConflict({
                            reason: `Managed database "${database.name}" has no running task; start it before importing a dump.`,
                        })
                )
            )

            if (
                validated.mode === 'replace' &&
                (database.engine === 'mysql' ||
                    database.engine === 'mariadb') &&
                !safeMysqlIdentifier(database.databaseName)
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'This database name contains characters the safe replace path does not allow; import without replace.',
                    })
                )
            }

            const credentials = yield* store.findCredentials(input.databaseId)
            if (credentials === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${input.databaseId}" was not found`,
                    })
                )
            }

            const execution = yield* ledger.start({
                databaseId: credentials.id,
                engine: credentials.engine,
                filename: validated.filename,
                sizeBytes: validated.sizeBytes,
                mode: validated.mode,
            })

            const docker = yield* DockerEngine
            const jobs = yield* DatabaseImportJobs
            yield* jobs.start(
                execution.id,
                this.run({
                    docker,
                    ledger,
                    credential: {
                        ...credentials,
                        host: managedDatabaseTargetServiceName(credentials),
                    },
                    input,
                    mode: validated.mode,
                    archive: validated.archive,
                    executionId: execution.id,
                })
            )

            // The job may already have finished (the next tick sees the row);
            // returning the current row keeps a fast import honest and the
            // slow one `running`.
            return yield* ledger.read(execution.id).pipe(
                Effect.map((current) => current ?? execution),
                Effect.catchCause(() => Effect.succeed(execution))
            )
        })
    }

    /**
     * The ledger row as it changes, until it is terminal. `liveSnapshot` owns
     * the cadence; one evaluation is shared by every subscriber, and the stream
     * stops after the terminal row instead of polling forever.
     */
    streamExecution(databaseId: string, executionId: string) {
        return Effect.gen(function* () {
            const ledger = yield* DatabaseImportStore
            const read = ledger.read(executionId).pipe(
                Effect.flatMap((execution) =>
                    execution !== null && execution.databaseId === databaseId
                        ? Effect.succeed(execution)
                        : Effect.fail(
                              new RuntimeNotFound({
                                  reason: `Import execution "${executionId}" was not found for this database`,
                              })
                          )
                )
            )
            // Prove the execution exists before opening a stream; otherwise a
            // bad id would keep an empty SSE connection open forever.
            yield* read
            return liveSnapshot(read, {
                intervalMs: DATABASE_IMPORT_PROGRESS_INTERVAL_MS,
            }).pipe(
                Stream.takeUntil((execution) => execution.status !== 'running')
            )
        })
    }

    listExecutions(input: {
        readonly databaseId: string
        readonly limit?: number
    }) {
        return Effect.gen(function* () {
            const ledger = yield* DatabaseImportStore
            return {
                data: yield* ledger.list(input.databaseId, input.limit ?? 20),
            }
        })
    }

    /**
     * Run the job and write exactly one terminal row. The `Ref` makes the
     * completion path and the interruption finalizer idempotent; the finalizer
     * is uninterruptible so an application shutdown still records the failure.
     */
    private run(input: ImportJob) {
        return Effect.gen({ self: this }, function* () {
            const settled = yield* Ref.make(false)
            const finish = (result: {
                readonly status: 'succeeded' | 'failed'
                readonly error?: string
            }) =>
                Effect.uninterruptible(
                    Ref.getAndSet(settled, true).pipe(
                        Effect.flatMap((done) =>
                            done
                                ? Effect.void
                                : input.ledger
                                      .finish(input.executionId, result)
                                      .pipe(Effect.asVoid)
                        ),
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `The database import ${input.executionId} terminal row could not be written: ${String(cause)}`
                            ).pipe(Effect.asVoid)
                        )
                    )
                )

            const exit = yield* this.execute(input).pipe(
                Effect.exit,
                Effect.onInterrupt(() =>
                    finish({
                        status: 'failed',
                        error: DATABASE_IMPORT_INTERRUPTED,
                    })
                )
            )
            if (Exit.isSuccess(exit)) {
                yield* finish({ status: 'succeeded' })
                return
            }
            yield* finish({
                status: 'failed',
                error: Cause.hasInterruptsOnly(exit.cause)
                    ? DATABASE_IMPORT_INTERRUPTED
                    : redactImportError(reasonOf(Cause.squash(exit.cause)), [
                          input.credential.password,
                      ]),
            })
        })
    }

    private execute(input: ImportJob) {
        return Effect.gen(function* () {
            const docker = input.docker
            const engine = input.credential.engine
            if (engine === 'redis') {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Redis does not accept a dump import.',
                    })
                )
            }

            const plan = planDatabaseImport({
                engine,
                mode: input.mode,
                archive: input.archive,
                host: input.credential.host,
                port: input.credential.port,
                databaseName: input.credential.databaseName,
                username: input.credential.username,
                password: input.credential.password,
                dumpBase64: input.input.content,
            })
            const refusal = databaseImportPlanRefusal(plan)
            if (refusal !== null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({ reason: refusal })
                )
            }

            const volumeName = databaseImportVolumeName(input.executionId)
            const containerSpec = buildDatabaseImportContainer({
                database: {
                    id: input.credential.id,
                    image: input.credential.image,
                },
                executionId: input.executionId,
                volumeName,
            })

            const removeVolume = docker.volumes
                .remove(volumeName)
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `database import volume ${volumeName} could not be removed: ${String(cause)}`
                        )
                    )
                )

            return yield* Effect.scoped(
                Effect.gen(function* () {
                    yield* Effect.acquireRelease(
                        docker.volumes.ensure(volumeName).pipe(
                            Effect.mapError(
                                (cause) =>
                                    new RuntimeInvalid({
                                        reason: redactImportError(
                                            `The import volume could not be created: ${reasonOf(cause)}`,
                                            [input.credential.password]
                                        ),
                                    })
                            )
                        ),
                        () => removeVolume
                    )

                    const container = yield* Effect.acquireRelease(
                        docker.containers.create(containerSpec).pipe(
                            Effect.mapError(
                                (cause) =>
                                    new RuntimeInvalid({
                                        reason: redactImportError(
                                            `The import container could not be created: ${reasonOf(cause)}`,
                                            [input.credential.password]
                                        ),
                                    })
                            )
                        ),
                        (created) =>
                            docker.containers
                                .removeIfExists(created.id, {
                                    removeVolumes: true,
                                })
                                .pipe(
                                    Effect.catchCause((cause) =>
                                        Effect.logWarning(
                                            `database import container ${created.id} could not be removed: ${String(cause)}`
                                        )
                                    )
                                )
                    )

                    yield* docker.containers.start(container.id).pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeInvalid({
                                    reason: redactImportError(
                                        `The import container could not be started: ${reasonOf(cause)}`,
                                        [input.credential.password]
                                    ),
                                })
                        )
                    )

                    for (const step of plan.steps) {
                        const result = yield* docker.exec.capture(
                            container.id,
                            [...step.cmd],
                            step.input
                        )
                        if (result.exitCode !== 0) {
                            return yield* Effect.fail(
                                new RuntimeInvalid({
                                    reason: databaseImportFailure(
                                        step.id,
                                        result.exitCode
                                    ),
                                })
                            )
                        }
                    }
                })
            )
        })
    }
}

const DATABASE_IMPORT_PROGRESS_INTERVAL_MS = 1_000

export class DatabaseImportService extends Context.Service<
    DatabaseImportService,
    DatabaseImportServiceShape
>()('runtime/DatabaseImportService') {
    static readonly live = DatabaseImportServiceImpl
}
