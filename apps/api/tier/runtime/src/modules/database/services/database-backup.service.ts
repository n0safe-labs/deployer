import { mkdir, open, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { Cause, Context, Effect, Result } from 'effect'

import type { DatabaseBackupExecution } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    backupRemoteCopyPresent,
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupRemoteState,
    type DatabaseBackupDestinationStatus,
    type DatabaseBackupLocalDestinationStatus,
    type DatabaseBackupScheduleDestination,
    type DatabaseBackupScheduleEventList,
    type DatabaseBackupScheduleUpdateInput,
} from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { BackupDestinationNotConfigured } from '../../../core/backup/backup-destination/backup-destination.errors'
import { safeBackupRemoteError } from '../../../core/backup/backup-destination/backup-destination.rules'
import {
    BackupDestination,
    type BackupDestinationKind,
    type BackupDestinationShape,
} from '../../../core/backup/backup-destination/backup-destination.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { DatabaseBackupDestinationNotConfigured } from '../backup/backup-destination.error'
import {
    backupChecksum,
    nextCronRun,
    planRetention,
    sealBackup,
} from '../backup/backup.rules'
import { databaseDumpCommand } from '../managed-database/managed-database.rules'
import {
    ManagedDatabaseStore,
    type ManagedDatabaseStoreShape,
} from '../repositories/managed-database.repository'

import { ManagedDatabaseService } from './managed-database/managed-database.service'

export type DatabaseBackupServiceShape = DatabaseBackupServiceImpl

const DEFAULT_RETENTION = { count: 7, days: 0, maxStorageBytes: 0 }
const AUDIT_SUMMARY_LIMIT = 400
const PAUSE_REASON_LIMIT = 200
const DEFAULT_S3_REASON =
    'The S3-compatible backup destination is not configured (BACKUP_S3_* are unset). Local backups continue.'
const DEFAULT_S3_SECONDARY_REASON =
    'The secondary S3-compatible backup destination is not configured (BACKUP_S3_SECONDARY_* are unset). Local backups continue.'

type LocalBackupDestinationStatus = DatabaseBackupLocalDestinationStatus

type CreateScheduleInput = {
    readonly databaseId: string
    readonly cron: string
    readonly enabled?: boolean
    readonly retentionCount?: number
    readonly retentionDays?: number
    readonly maxStorageBytes?: number
    readonly destination?: DatabaseBackupScheduleDestination
    readonly createdBy: string
}

/**
 * The directory the encrypted artifacts are written under. Exported because a
 * restore drill reads the SAME artifact the backup wrote; there must not be a
 * second path resolver that can drift when `DATABASE_BACKUP_DIR` changes.
 *
 * `DATABASE_BACKUP_DIR` is REQUIRED: artifacts must land on a mounted durable
 * directory, never the container's writable layer. When it is unset the
 * refusal is typed (`backup_destination_not_configured`), names the variable,
 * and points at the manual export/restore path.
 */
export function databaseBackupDestinationStatus(): LocalBackupDestinationStatus {
    // eslint-disable-next-line turbo/no-undeclared-env-vars
    const configured = process.env.DATABASE_BACKUP_DIR
    const checkedAt = new Date()
    if (configured === undefined || configured.trim() === '') {
        return {
            configured: false,
            envVar: 'DATABASE_BACKUP_DIR',
            path: null,
            reason: 'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set. Set it to a mounted durable directory before taking, verifying or restoring managed-database backups; for a manual path use an operator copy/restore of that mounted directory.',
            checkedAt,
        }
    }
    return {
        configured: true,
        envVar: 'DATABASE_BACKUP_DIR',
        path: resolve(configured.trim()),
        reason: null,
        checkedAt,
    }
}

export function requireDatabaseBackupRoot(): string {
    const status = databaseBackupDestinationStatus()
    if (!status.configured || status.path === null) {
        throw new DatabaseBackupDestinationNotConfigured({
            code: 'backup_destination_not_configured',
            reason:
                status.reason ??
                'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set',
        })
    }
    return status.path
}

export function databaseBackupRoot(): string {
    return requireDatabaseBackupRoot()
}

function artifactKey(databaseId: string, executionId: string): string {
    return join(databaseId, `${executionId}.dbk`)
}

/**
 * Persist the last observed local destination state so the API/UI can report
 * an honest configuration status even before the next backup attempt. The
 * store may be an older test double without the writer; absence is ignored.
 */
function persistLocalDestinationState(
    store: ManagedDatabaseStoreShape,
    databaseId: string,
    local: LocalBackupDestinationStatus
): Effect.Effect<void> {
    const upsert = (store as Partial<ManagedDatabaseStoreShape>)
        .upsertBackupDestinationState as
        | ((input: {
              readonly databaseId: string
              readonly localConfigured: boolean
              readonly localRoot: string | null
              readonly reason: string | null
              readonly checkedAt: Date
          }) => Effect.Effect<unknown, unknown>)
        | undefined
    if (typeof upsert !== 'function') return Effect.void
    return upsert({
        databaseId,
        localConfigured: local.configured,
        localRoot: local.path,
        reason: local.reason,
        checkedAt: local.checkedAt,
    }).pipe(Effect.catchCause(() => Effect.void))
}

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

function bounded(value: string, limit = AUDIT_SUMMARY_LIMIT): string {
    const clean = value.replaceAll(/\s+/g, ' ').trim()
    return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean
}

function safeDestinationReason(
    primary: BackupDestinationStatus,
    secondary: BackupDestinationStatus
): string {
    const reasons = [primary.reason, secondary.reason].filter(
        (reason): reason is string => reason !== null && reason.trim() !== ''
    )
    return bounded(reasons.length > 0 ? reasons.join('; ') : DEFAULT_S3_REASON)
}

/** Validate a cron expression and resolve its next minute, typed on failure. */
function nextRunAtFor(cron: string, after: Date) {
    return Effect.suspend(() => {
        try {
            const next = nextCronRun(after, cron)
            if (next === null) {
                return Effect.fail(
                    new RuntimeInvalid({
                        reason: `The cron expression "${cron}" never fires`,
                    })
                )
            }
            return Effect.succeed(next)
        } catch (cause) {
            return Effect.fail(
                new RuntimeInvalid({
                    reason: `The cron expression "${cron}" is invalid: ${reasonOf(cause)}`,
                })
            )
        }
    })
}

function failedRemoteState(reason: string): BackupRemoteState {
    return {
        status: 'failed',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: bounded(reason),
    }
}

function remoteStateOfStatus(
    kind: BackupDestinationKind,
    status: BackupDestinationStatus
): BackupRemoteState {
    if (status.configured) return notConfiguredRemote()
    if (status.misconfigured && status.reason !== null) {
        return {
            ...notConfiguredRemote(),
            error: bounded(status.reason),
        }
    }
    return {
        ...notConfiguredRemote(),
        error:
            kind === 'primary'
                ? DEFAULT_S3_REASON
                : DEFAULT_S3_SECONDARY_REASON,
    }
}

/** Encrypted, retention-enforced backups (FEAT-012) plus F09 controls. */
export class DatabaseBackupServiceImpl {
    listSchedules(databaseId?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return { data: yield* store.listSchedules(databaseId) }
        })
    }

    createSchedule(input: CreateScheduleInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const database = yield* store.findById(input.databaseId)
            if (database === null)
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${input.databaseId}" was not found`,
                    })
                )
            const destination = input.destination ?? 'local'
            if (destination === 's3') {
                yield* this.assertDestinationAvailable()
            }
            const nextRunAt = yield* nextRunAtFor(input.cron, new Date())
            const created = yield* store.createSchedule({
                databaseId: input.databaseId,
                cron: input.cron,
                enabled: input.enabled ?? true,
                retentionCount: input.retentionCount ?? 7,
                retentionDays: input.retentionDays ?? 0,
                maxStorageBytes: input.maxStorageBytes ?? 0,
                destination,
                createdBy: input.createdBy,
                nextRunAt,
            })
            yield* store.insertScheduleEvent({
                scheduleId: created.id,
                databaseId: created.databaseId,
                cron: created.cron,
                kind: 'created',
                actor: input.createdBy,
                summary: bounded(
                    `Backup schedule created for cron "${created.cron}" on the ${created.destination} destination`
                ),
                changes: {
                    cron: created.cron,
                    enabled: created.enabled,
                    retentionCount: created.retentionCount,
                    retentionDays: created.retentionDays,
                    maxStorageBytes: created.maxStorageBytes,
                    destination: created.destination,
                },
            })
            return created
        })
    }

    updateSchedule(
        id: string,
        input: DatabaseBackupScheduleUpdateInput,
        actor: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const schedule = yield* store.findScheduleById(id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            if (
                input.cron === undefined &&
                input.enabled === undefined &&
                input.retentionCount === undefined &&
                input.retentionDays === undefined &&
                input.maxStorageBytes === undefined &&
                input.destination === undefined
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'No backup schedule fields were provided to update',
                    })
                )
            }

            if (input.destination === 's3') {
                yield* this.assertDestinationAvailable()
            }

            const now = new Date()
            if (input.cron !== undefined) {
                // Validate even when the schedule is disabled or paused: a
                // stored expression must stay schedulable.
                yield* nextRunAtFor(input.cron, now)
            }
            const resultingCron = input.cron ?? schedule.cron
            const resultingEnabled = input.enabled ?? schedule.enabled
            let nextRunAt: Date | null = null
            if (schedule.pausedAt !== null) {
                nextRunAt = null
            } else if (resultingEnabled) {
                nextRunAt = yield* nextRunAtFor(resultingCron, now)
            }

            const changes: Record<string, unknown> = {}
            const record = (
                field: string,
                from: string | number | boolean,
                to: string | number | boolean
            ) => {
                if (from !== to) changes[field] = { from, to }
            }
            record('cron', schedule.cron, resultingCron)
            record('enabled', schedule.enabled, resultingEnabled)
            const retentionCount =
                input.retentionCount ?? schedule.retentionCount
            record('retentionCount', schedule.retentionCount, retentionCount)
            const retentionDays = input.retentionDays ?? schedule.retentionDays
            record('retentionDays', schedule.retentionDays, retentionDays)
            const maxStorageBytes =
                input.maxStorageBytes ?? schedule.maxStorageBytes
            record('maxStorageBytes', schedule.maxStorageBytes, maxStorageBytes)
            const destination = input.destination ?? schedule.destination
            record('destination', schedule.destination, destination)

            const updated = yield* store.updateSchedule(id, {
                ...(input.cron === undefined ? {} : { cron: input.cron }),
                ...(input.enabled === undefined
                    ? {}
                    : { enabled: input.enabled }),
                ...(input.retentionCount === undefined
                    ? {}
                    : { retentionCount: input.retentionCount }),
                ...(input.retentionDays === undefined
                    ? {}
                    : { retentionDays: input.retentionDays }),
                ...(input.maxStorageBytes === undefined
                    ? {}
                    : { maxStorageBytes: input.maxStorageBytes }),
                ...(input.destination === undefined
                    ? {}
                    : { destination: input.destination }),
                nextRunAt,
            })
            const changedFields = Object.keys(changes)
            yield* store.insertScheduleEvent({
                scheduleId: id,
                databaseId: schedule.databaseId,
                cron: updated.cron,
                kind: 'updated',
                actor,
                summary: bounded(
                    changedFields.length === 0
                        ? 'Backup schedule updated (no field changed)'
                        : `Backup schedule updated: ${changedFields.join(', ')}`
                ),
                changes: changedFields.length === 0 ? null : changes,
            })
            return updated
        })
    }

    pauseSchedule(id: string, actor: string, reason?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const schedule = yield* store.findScheduleById(id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            if (schedule.pausedAt !== null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Backup schedule "${id}" is already paused`,
                    })
                )
            }
            const pausedAt = new Date()
            const updated = yield* store.updateSchedule(id, {
                pausedAt,
                pausedBy: actor,
                nextRunAt: null,
            })
            const boundedReason =
                reason === undefined
                    ? null
                    : bounded(reason, PAUSE_REASON_LIMIT)
            yield* store.insertScheduleEvent({
                scheduleId: id,
                databaseId: schedule.databaseId,
                cron: schedule.cron,
                kind: 'paused',
                actor,
                summary: bounded(
                    `Backup schedule paused${boundedReason === null || boundedReason === '' ? '' : `: ${boundedReason}`}`
                ),
                changes: {
                    pausedAt: { from: null, to: pausedAt.toISOString() },
                    pausedBy: actor,
                    ...(boundedReason === null || boundedReason === ''
                        ? {}
                        : { reason: boundedReason }),
                },
            })
            return updated
        })
    }

    resumeSchedule(id: string, actor: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const schedule = yield* store.findScheduleById(id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            const pausedAt = schedule.pausedAt
            if (pausedAt === null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `Backup schedule "${id}" is not paused`,
                    })
                )
            }
            const now = new Date()
            const nextRunAt = schedule.enabled
                ? yield* nextRunAtFor(schedule.cron, now)
                : null
            const updated = yield* store.updateSchedule(id, {
                pausedAt: null,
                pausedBy: null,
                nextRunAt,
            })
            yield* store.insertScheduleEvent({
                scheduleId: id,
                databaseId: schedule.databaseId,
                cron: schedule.cron,
                kind: 'resumed',
                actor,
                summary: bounded('Backup schedule resumed'),
                changes: {
                    pausedAt: { from: pausedAt.toISOString(), to: null },
                    pausedBy: { from: schedule.pausedBy, to: null },
                    nextRunAt: {
                        from: null,
                        to: nextRunAt === null ? null : nextRunAt.toISOString(),
                    },
                },
            })
            return updated
        })
    }

    deleteSchedule(id: string, actor?: string) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            const schedule = yield* store.findScheduleById(id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Backup schedule "${id}" was not found`,
                    })
                )
            }
            // Recorded BEFORE the delete: the FK then nulls `schedule_id` and
            // the snapshot columns keep the history readable.
            yield* store.insertScheduleEvent({
                scheduleId: schedule.id,
                databaseId: schedule.databaseId,
                cron: schedule.cron,
                kind: 'deleted',
                actor: actor ?? null,
                summary: bounded(
                    `Backup schedule deleted for cron "${schedule.cron}" on the ${schedule.destination} destination`
                ),
                changes: {
                    cron: schedule.cron,
                    enabled: schedule.enabled,
                    retentionCount: schedule.retentionCount,
                    retentionDays: schedule.retentionDays,
                    maxStorageBytes: schedule.maxStorageBytes,
                    destination: schedule.destination,
                    pausedAt:
                        schedule.pausedAt === null
                            ? null
                            : schedule.pausedAt.toISOString(),
                },
            })
            return yield* store.deleteSchedule(id)
        })
    }

    scheduleEvents(databaseId: string, limit: number) {
        return Effect.gen(function* () {
            const store = yield* ManagedDatabaseStore
            return {
                data: yield* store.listScheduleEvents(databaseId, limit),
            } satisfies DatabaseBackupScheduleEventList
        })
    }

    destinationStatus(databaseId: string) {
        return Effect.gen(function* () {
            const destination = yield* BackupDestination
            const store = yield* ManagedDatabaseStore
            const primary = yield* destination.status()
            const secondary = yield* destination.secondaryStatus()
            const local = databaseBackupDestinationStatus()
            yield* persistLocalDestinationState(store, databaseId, local)
            const configured = primary.configured || secondary.configured
            const misconfigured =
                primary.misconfigured || secondary.misconfigured
            return {
                databaseId,
                configured,
                misconfigured,
                primary,
                secondary,
                local,
                reason: configured
                    ? null
                    : safeDestinationReason(primary, secondary),
            } satisfies DatabaseBackupDestinationStatus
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
     *
     * An S3 upload failure never fails the successful local backup: the
     * execution finishes `succeeded` with `remote`/`secondary` recording the
     * exact copy state (`ok` only after HEAD verification).
     */
    runBackup(input: {
        databaseId: string
        scheduleId?: string
        destination?: DatabaseBackupScheduleDestination
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ManagedDatabaseStore
            const local = databaseBackupDestinationStatus()
            if (!local.configured || local.path === null) {
                return yield* Effect.fail(
                    new DatabaseBackupDestinationNotConfigured({
                        code: 'backup_destination_not_configured',
                        reason:
                            local.reason ??
                            'backup_destination_not_configured: DATABASE_BACKUP_DIR is not set',
                    })
                )
            }
            let destination = input.destination
            if (destination === undefined && input.scheduleId !== undefined) {
                const schedule = yield* store.findScheduleById(input.scheduleId)
                destination = schedule?.destination ?? 'local'
            }
            const target = destination ?? 'local'
            yield* persistLocalDestinationState(store, input.databaseId, local)
            const execution = yield* store.startExecution({
                databaseId: input.databaseId,
                ...(input.scheduleId === undefined
                    ? {}
                    : { scheduleId: input.scheduleId }),
                destination: target,
            })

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

            const copied =
                target === 's3'
                    ? yield* this.copyOffsite({
                          databaseId: input.databaseId,
                          executionId: execution.id,
                          checksum: produced.success.checksum,
                          sealed: produced.success.sealed,
                      }).pipe(
                          Effect.catchCause((cause) => {
                              const reason = safeBackupRemoteError(
                                  Cause.squash(cause)
                              )
                              return Effect.succeed({
                                  remote: failedRemoteState(reason),
                                  secondary: failedRemoteState(reason),
                              })
                          })
                      )
                    : {
                          remote: notConfiguredRemote(),
                          secondary: notConfiguredRemote(),
                      }

            // The new artifact is part of the retention decision: the list this
            // reads holds the PREVIOUS successes only, so a count policy would
            // keep one too many. The run that produced it is never pruned.
            const prunedCount = yield* this.prune(
                input.databaseId,
                input.scheduleId,
                {
                    id: execution.id,
                    storageKey: produced.success.storageKey,
                    sizeBytes: produced.success.sizeBytes,
                }
            ).pipe(Effect.catch(() => Effect.succeed(0)))

            return yield* store.finishExecution(execution.id, {
                status: 'succeeded',
                sizeBytes: produced.success.sizeBytes,
                storageKey: produced.success.storageKey,
                checksum: produced.success.checksum,
                remote: copied.remote,
                secondary: copied.secondary,
                prunedCount,
            })
        })
    }

    /** Dump, seal and write the artifact; sealed bytes stay internal for the copy. */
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
            const root = yield* Effect.try({
                try: () => requireDatabaseBackupRoot(),
                catch: (cause) =>
                    cause instanceof DatabaseBackupDestinationNotConfigured
                        ? cause
                        : new RuntimeInvalid({
                              reason: `The backup destination is unavailable: ${reasonOf(cause)}`,
                          }),
            })
            const target = join(root, storageKey)
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    await mkdir(dirname(target), {
                        recursive: true,
                        mode: 0o700,
                    })
                    signal.throwIfAborted()
                    const handle = await open(target, 'w', 0o600)
                    try {
                        await handle.writeFile(sealed)
                        signal.throwIfAborted()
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
                // Internal only: never part of the execution DTO.
                sealed,
            }
        })
    }

    /**
     * Copy the sealed artifact to the configured S3-compatible destinations.
     * The local backup already exists, so every outcome here is DATA: a
     * disabled/misconfigured destination is `not-configured` with a safe
     * reason, a failed upload is `failed`, and only a HEAD-verified upload is
     * `ok`. No state is ever fabricated.
     */
    private copyOffsite(input: {
        readonly databaseId: string
        readonly executionId: string
        readonly checksum: string
        readonly sealed: Buffer
    }) {
        return Effect.gen({ self: this }, function* () {
            const destination = yield* BackupDestination
            const primary = yield* destination.status()
            const secondary = yield* destination.secondaryStatus()
            const remote = yield* this.copyToKind(
                destination,
                'primary',
                primary,
                input
            )
            const secondaryState = yield* this.copyToKind(
                destination,
                'secondary',
                secondary,
                input
            )
            return { remote, secondary: secondaryState }
        })
    }

    private copyToKind(
        destination: BackupDestinationShape,
        kind: BackupDestinationKind,
        status: BackupDestinationStatus,
        input: {
            readonly databaseId: string
            readonly executionId: string
            readonly checksum: string
            readonly sealed: Buffer
        }
    ): Effect.Effect<BackupRemoteState> {
        if (!status.configured) {
            return Effect.succeed(remoteStateOfStatus(kind, status))
        }
        const key = `managed-databases/${input.databaseId}/${input.executionId}.dbk`
        return destination
            .upload(
                {
                    key,
                    body: input.sealed,
                    sha256: input.checksum,
                    contentType: 'application/octet-stream',
                    metadata: {
                        sha256: input.checksum,
                        databaseId: input.databaseId,
                        executionId: input.executionId,
                    },
                },
                kind
            )
            .pipe(
                Effect.map((result): BackupRemoteState => ({
                    status: result.verification.status,
                    destination: result.destination,
                    objectKey: result.objectKey,
                    uploadedAt: result.uploadedAt,
                    sizeBytes: result.sizeBytes,
                    etag: result.etag,
                    error:
                        result.verification.status === 'ok'
                            ? null
                            : (result.verification.reason ??
                              'The destination did not confirm the uploaded archive checksum'),
                })),
                Effect.catchCause((cause) =>
                    Effect.succeed(
                        failedRemoteState(
                            safeBackupRemoteError(Cause.squash(cause))
                        )
                    )
                )
            )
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

            const doomedIds = new Set(doomed.map((artifact) => artifact.id))
            const doomedArtifacts = artifacts.filter((artifact) =>
                doomedIds.has(artifact.id)
            )
            const remoteCopies = doomedArtifacts.flatMap((artifact) => [
                ...(backupRemoteCopyPresent(artifact.remote) &&
                artifact.remote.objectKey !== null
                    ? [
                          {
                              id: artifact.id,
                              kind: 'primary' as const,
                              key: artifact.remote.objectKey,
                          },
                      ]
                    : []),
                ...(backupRemoteCopyPresent(artifact.secondary) &&
                artifact.secondary.objectKey !== null
                    ? [
                          {
                              id: artifact.id,
                              kind: 'secondary' as const,
                              key: artifact.secondary.objectKey,
                          },
                      ]
                    : []),
            ])
            if (remoteCopies.length > 0) {
                const destination = yield* BackupDestination
                for (const copy of remoteCopies) {
                    yield* destination
                        .delete(copy.key, copy.kind)
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `The ${copy.kind} copy of pruned backup artifact "${copy.id}" could not be deleted: ${safeBackupRemoteError(Cause.squash(cause))}`
                                )
                            )
                        )
                }
            }

            const root = databaseBackupDestinationStatus().path
            for (const artifact of doomed) {
                const key = artifact.storageKey
                if (key === null || root === null) continue
                yield* Effect.promise(() =>
                    unlink(join(root, key)).catch(() => undefined)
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

    /**
     * Refuse a schedule that asks for `s3` while NEITHER destination is
     * configured. The absence is a typed `dependency_missing`, not a silent
     * local-only fallback; a local schedule continues to be created.
     */
    private assertDestinationAvailable() {
        return Effect.gen(function* () {
            const destination = yield* BackupDestination
            const primary = yield* destination.status()
            const secondary = yield* destination.secondaryStatus()
            if (primary.configured || secondary.configured) return
            return yield* Effect.fail(
                new BackupDestinationNotConfigured({
                    code: 'not_configured',
                    reason: safeDestinationReason(primary, secondary),
                })
            )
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
