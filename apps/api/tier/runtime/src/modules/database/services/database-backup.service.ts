import { mkdir, open, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { Context, Effect, Result } from 'effect'

import type {
    DatabaseBackupExecution,
    DatabaseBackupScheduleCreateInput,
} from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeInvalid, RuntimeNotFound } from '../../../core/runtime.errors'
import {
    backupChecksum,
    nextCronRun,
    planRetention,
    sealBackup,
} from '../backup/backup.rules'
import { databaseDumpCommand } from '../managed-database/managed-database.rules'
import { ManagedDatabaseStore } from '../repositories/managed-database.repository'

import { ManagedDatabaseService } from './managed-database/managed-database.service'

export type DatabaseBackupServiceShape = DatabaseBackupServiceImpl

const DEFAULT_RETENTION = { count: 7, days: 0, maxStorageBytes: 0 }

/**
 * The directory the encrypted artifacts are written under. Exported because a
 * restore drill reads the SAME artifact the backup wrote; there must not be a
 * second path resolver that can drift when `DATABASE_BACKUP_DIR` changes.
 */
export function databaseBackupRoot(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    const configured = process.env.DATABASE_BACKUP_DIR
    return resolve(configured ?? join(process.cwd(), 'storage', 'backups'))
}

function artifactKey(databaseId: string, executionId: string): string {
    return join(databaseId, `${executionId}.dbk`)
}

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/** Encrypted, retention-enforced backups (FEAT-012). */
export class DatabaseBackupServiceImpl {
    listSchedules(databaseId?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return { data: yield* store.listSchedules(databaseId) }
        })
    }

    createSchedule(
        input: DatabaseBackupScheduleCreateInput & { createdBy: string }
    ) {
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
     * Run one backup. Everything after the execution row exists — finding the
     * task, the secret, the dump, the encryption, the write — fails into the
     * SAME handler, so no failure path leaves a row "running" and none reports
     * success. The failed execution is returned, not thrown: the history is the
     * place an operator looks.
     */
    runBackup(input: { databaseId: string; scheduleId?: string }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const execution = yield* store.startExecution(input)

            const produced = yield* this.produce(
                input.databaseId,
                execution.id
            ).pipe(Effect.result)
            if (Result.isFailure(produced)) {
                return yield* store.finishExecution(execution.id, {
                    status: 'failed',
                    error: reasonOf(produced.failure),
                })
            }

            // The new artifact is part of the retention decision: the list this
            // reads holds the PREVIOUS successes only, so a count policy would
            // keep one too many. The run that produced it is never pruned.
            const prunedCount = yield* this.prune(
                input.databaseId,
                input.scheduleId,
                { id: execution.id, ...produced.success }
            ).pipe(Effect.catch(() => Effect.succeed(0)))

            return yield* store.finishExecution(execution.id, {
                status: 'succeeded',
                ...produced.success,
                prunedCount,
            })
        })
    }

    /** Dump, seal and write the artifact; what changed since the row was opened. */
    private produce(databaseId: string, executionId: string) {
        return Effect.gen(function* () {
            const docker = yield* DockerEngine
            const secretService = yield* PlatformSecret
            const dbService = yield* ManagedDatabaseService

            const { database, containerId } =
                yield* dbService.findRunningContainer(databaseId)
            const secret = yield* secretService.get().pipe(
                Effect.filterOrFail(
                    (value): value is string =>
                        value !== null && value.length > 0,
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
                                reason: `The ${database.engine} dump failed: ${reasonOf(cause)}`,
                            })
                    )
                )

            const plaintext = Buffer.from(dump.output.trim(), 'base64')
            if (plaintext.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'The dump command produced no output',
                    })
                )
            }

            const sealed = yield* Effect.try({
                try: () => sealBackup(plaintext, secret),
                catch: (cause) =>
                    new RuntimeInvalid({
                        reason: `The artifact could not be sealed: ${reasonOf(cause)}`,
                    }),
            })
            const storageKey = artifactKey(database.id, executionId)
            const target = join(databaseBackupRoot(), storageKey)
            yield* Effect.tryPromise({
                try: async () => {
                    await mkdir(dirname(target), {
                        recursive: true,
                        mode: 0o700,
                    })
                    const handle = await open(target, 'w', 0o600)
                    try {
                        await handle.writeFile(sealed)
                    } finally {
                        await handle.close()
                    }
                },
                catch: (cause) =>
                    new RuntimeInvalid({
                        reason: `The encrypted artifact could not be written: ${reasonOf(cause)}`,
                    }),
            })

            return {
                sizeBytes: sealed.length,
                storageKey,
                checksum: backupChecksum(sealed),
            }
        })
    }

    /** Retention across count, age and total size; artifacts and rows go together. */
    private prune(
        databaseId: string,
        scheduleId: string | undefined,
        current: { id: string; storageKey: string; sizeBytes: number }
    ) {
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
                [
                    ...artifacts.map((artifact: DatabaseBackupExecution) => ({
                        id: artifact.id,
                        storageKey: artifact.storageKey,
                        startedAt: artifact.startedAt,
                        sizeBytes: artifact.sizeBytes,
                    })),
                    { ...current, startedAt: new Date() },
                ],
                policy,
                new Date()
            ).filter((artifact) => artifact.id !== current.id)
            if (doomed.length === 0) return 0

            for (const artifact of doomed) {
                const key = artifact.storageKey
                if (key === null) continue
                yield* Effect.promise(() =>
                    unlink(join(databaseBackupRoot(), key)).catch(
                        () => undefined
                    )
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
                // One broken schedule must not stall the others, and a failure
                // to re-arm is retried on the next sweep.
                yield* this.runBackup({
                    databaseId: schedule.databaseId,
                    scheduleId: schedule.id,
                }).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `backup for database ${schedule.databaseId} failed: ${String(cause)}`
                        )
                    )
                )
                yield* store
                    .markScheduleRun(
                        schedule.id,
                        now,
                        nextCronRun(now, schedule.cron)
                    )
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `backup schedule ${schedule.id} could not be re-armed: ${String(cause)}`
                            )
                        )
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
