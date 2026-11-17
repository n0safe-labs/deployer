import { mkdir, open, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { Context, Effect } from 'effect'

import type {
    DatabaseBackupExecution,
    DatabaseBackupScheduleCreateInput,
} from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeInvalid, RuntimeNotFound } from '../../../core/runtime.errors'
import { nextCronRun, planRetention, sealBackup } from '../backup.rules'
import { databaseDumpCommand } from '../managed-database.rules'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

import { ManagedDatabaseService } from './managed-database.service'

export type DatabaseBackupServiceShape = DatabaseBackupServiceImpl

const DEFAULT_RETENTION = { count: 7, days: 0, maxStorageBytes: 0 }

function backupRoot(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    const configured = process.env.DATABASE_BACKUP_DIR
    return resolve(configured ?? join(process.cwd(), 'storage', 'backups'))
}

function artifactKey(databaseId: string, executionId: string): string {
    return join(databaseId, `${executionId}.dbk`)
}

/** Encrypted, retention-enforced backups (FEAT-012). */
export class DatabaseBackupServiceImpl {
    listSchedules(databaseId?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return { data: yield* store.listSchedules(databaseId) }
        })
    }

    createSchedule(input: DatabaseBackupScheduleCreateInput & { createdBy: string }) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const database = yield* store.findById(input.databaseId)
            if (database === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${input.databaseId}" was not found`,
                    })
                )
            const nextRunAt = nextCronRun(new Date(), input.cron)
            if (nextRunAt === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `The cron expression "${input.cron}" never fires`,
                    })
                )
            }
            return yield* store.createSchedule({ ...input, nextRunAt })
        })
    }

    deleteSchedule(id: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return yield* store.deleteSchedule(id)
        })
    }

    listExecutions(input: { databaseId?: string; limit?: number }) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return { data: yield* store.listExecutions(input) }
        })
    }

    /**
     * Run one backup. A dump that fails is recorded as a FAILED execution and
     * returned, not thrown: the history is the place an operator looks.
     */
    runBackup(input: { databaseId: string; scheduleId?: string }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const docker = yield* DockerEngine
            const secretService = yield* PlatformSecret
            const dbService = yield* ManagedDatabaseService

            const execution = yield* store.startExecution(input)
            const { database, containerId } =
                yield* dbService.findRunningContainer(input.databaseId).pipe(
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            yield* store.finishExecution(execution.id, {
                                status: 'failed',
                                error:
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause),
                            })
                            return yield* Effect.fail(cause)
                        })
                    )
                )

            const secret = yield* secretService
                .get()
                .pipe(
                    Effect.catch(() => Effect.succeed(null)),
                    Effect.filterOrFail(
                        (value): value is string => value !== null,
                        () =>
                            new RuntimeInvalid({
                                reason: 'The platform secret is unavailable; refusing to write an unencrypted backup',
                            })
                    )
                )

            const dump = yield* docker.exec
                .run(containerId, databaseDumpCommand(database.engine))
                .pipe(
                    Effect.mapError(
                        (cause) =>
                            new RuntimeInvalid({
                                reason: `The ${database.engine} dump failed: ${
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause)
                                }`,
                            })
                    )
                )

            const plaintext = Buffer.from(dump.output.trim(), 'base64')
            if (plaintext.length === 0) {
                yield* store.finishExecution(execution.id, {
                    status: 'failed',
                    error: 'The dump command produced no output',
                })
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The dump command produced no output',
                    })
                )
            }

            const sealed = sealBackup(plaintext, secret)
            const storageKey = artifactKey(database.id, execution.id)
            const target = join(backupRoot(), storageKey)
            yield* Effect.tryPromise({
                try: async () => {
                    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
                    const handle = await open(target, 'w', 0o600)
                    try {
                        await handle.writeFile(sealed)
                    } finally {
                        await handle.close()
                    }
                },
                catch: (cause) =>
                    new RuntimeInvalid({
                        reason: `The encrypted artifact could not be written: ${
                            cause instanceof Error ? cause.message : String(cause)
                        }`,
                    }),
            })

            const prunedCount = yield* this.prune(database.id, input.scheduleId)
            const finished = yield* store.finishExecution(execution.id, {
                status: 'succeeded',
                sizeBytes: sealed.length,
                storageKey,
                prunedCount,
            })
            return finished
        })
    }

    /** Retention across count, age and total size; artifacts and rows go together. */
    private prune(databaseId: string, scheduleId?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const schedules = yield* store.listSchedules(databaseId)
            const schedule = schedules.find((entry) => entry.id === scheduleId)
            const policy =
                schedule === undefined
                    ? DEFAULT_RETENTION
                    : {
                          count: schedule.retentionCount,
                          days: schedule.retentionDays,
                          maxStorageBytes: schedule.maxStorageBytes,
                      }

            const artifacts = yield* store.succeededArtifacts(databaseId)
            const doomed = planRetention(
                artifacts.map((artifact: DatabaseBackupExecution) => ({
                    id: artifact.id,
                    storageKey: artifact.storageKey,
                    startedAt: artifact.startedAt,
                    sizeBytes: artifact.sizeBytes,
                })),
                policy,
                new Date()
            )
            if (doomed.length === 0) return 0

            for (const artifact of doomed) {
                const key = artifact.storageKey
                if (key === null) continue
                yield* Effect.promise(() =>
                    unlink(join(backupRoot(), key)).catch(() => undefined)
                ).pipe(Effect.ignore)
            }
            yield* store.deleteExecutions(doomed.map((artifact) => artifact.id))
            return doomed.length
        })
    }

    /** Run every schedule whose `nextRunAt` has passed; re-arm it. */
    runDueSchedules() {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const now = new Date()
            const due = yield* store.dueSchedules(now)
            for (const schedule of due) {
                yield* this.runBackup({
                        databaseId: schedule.databaseId,
                        scheduleId: schedule.id,
                    })
                    .pipe(Effect.ignore)
                yield* store.markScheduleRun(
                    schedule.id,
                    now,
                    nextCronRun(now, schedule.cron)
                )
            }
            return due.length
        })
    }
}

export class DatabaseBackupService extends Context.Service<
    DatabaseBackupService,
    DatabaseBackupServiceShape
>()('runtime/DatabaseBackupService') {
    static readonly live: DatabaseBackupServiceShape =
        new DatabaseBackupServiceImpl()
}

/**
 * The minute sweeper. Bound with `serviceLifecycle` in the module; a failing
 * sweep is logged and retried, never fatal to the service.
 */
export class DatabaseBackupScheduler extends Context.Service<
    DatabaseBackupScheduler,
    { readonly run: () => Effect.Effect<void> }
>()('runtime/DatabaseBackupScheduler') {
    static readonly live = {
        run: () =>
            Effect.gen(function* () {
                const backups = yield* DatabaseBackupService
                yield* Effect.sleep('60 seconds')
                yield* backups.runDueSchedules()
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(`backup sweep failed: ${String(cause)}`)
                ),
                Effect.forever,
                Effect.asVoid
            ),
    }
}
