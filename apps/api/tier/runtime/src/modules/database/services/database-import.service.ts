import { Context, Effect, Result } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type {
    DatabaseImportExecution,
    DatabaseImportInput,
} from '@deployer/runtime-contracts'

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
import { DatabaseImportStore } from '../repositories/database-import.repository'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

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

/**
 * Dump import for a managed database (FEAT-007, phase 1).
 *
 * The runtime keeps the rules: a running database is required, the engine
 * decides the tool, Redis is refused, a replacement needs an explicit
 * confirmation, and the dump is bounded before Docker is touched. The bytes
 * travel to a one-shot container on the managed-database overlay through a
 * named temp volume; the container is removed in a finalizer and the volume is
 * removed after it, whatever happened.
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

            const outcome = yield* this.execute({
                credential: {
                    ...credentials,
                    host: managedDatabaseTargetServiceName(credentials),
                },
                input,
                mode: validated.mode,
                archive: validated.archive,
                executionId: execution.id,
            }).pipe(Effect.result)

            if (Result.isFailure(outcome)) {
                return yield* ledger.finish(execution.id, {
                    status: 'failed',
                    error: redactImportError(reasonOf(outcome.failure), [
                        credentials.password,
                    ]),
                })
            }

            return yield* ledger.finish(execution.id, {
                status: 'succeeded',
            })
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

    private execute(input: {
        readonly credential: {
            readonly id: string
            readonly image: string
            readonly engine: DatabaseImportExecution['engine']
            readonly host: string
            readonly port: number
            readonly databaseName: string
            readonly username: string
            readonly password: string
        }
        readonly input: DatabaseImportInput
        readonly mode: DatabaseImportExecution['mode']
        readonly archive: 'none' | 'plain' | 'gzip'
        readonly executionId: string
    }) {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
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

            yield* docker.volumes.ensure(volumeName).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeInvalid({
                            reason: redactImportError(
                                `The import volume could not be created: ${reasonOf(cause)}`,
                                [input.credential.password]
                            ),
                        })
                )
            )

            return yield* Effect.gen(function* () {
                const container = yield* docker.containers
                    .create(containerSpec)
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeInvalid({
                                    reason: redactImportError(
                                        `The import container could not be created: ${reasonOf(cause)}`,
                                        [input.credential.password]
                                    ),
                                })
                        )
                    )

                const removeContainer = docker.containers
                    .removeIfExists(container.id, { removeVolumes: true })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `database import container ${container.id} could not be removed: ${String(cause)}`
                            )
                        )
                    )

                yield* Effect.gen(function* () {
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
                }).pipe(Effect.ensuring(removeContainer))
            }).pipe(Effect.ensuring(removeVolume))
        })
    }
}

export class DatabaseImportService extends Context.Service<
    DatabaseImportService,
    DatabaseImportServiceShape
>()('runtime/DatabaseImportService') {
    static readonly live = DatabaseImportServiceImpl
}
