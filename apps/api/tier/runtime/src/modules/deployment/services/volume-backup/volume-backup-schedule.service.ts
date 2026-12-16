import { Context, Effect, Result } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import type {
    ServiceVolumeBackupRun,
    ServiceVolumeBackupRunList,
    ServiceVolumeBackupSchedule,
    ServiceVolumeBackupScheduleCreateInput,
    ServiceVolumeBackupScheduleDeleteResult,
    ServiceVolumeBackupScheduleList,
    ServiceVolumeBackupScheduleRunResult,
    ServiceVolumeBackupScheduleUpdateInput,
} from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { nextCronRun } from '../../../database/backup/backup.rules'
import { ServiceVolumeAccessPort } from '../../ports/deployment.ports'

import {
    ServiceVolumeBackupScheduleStore,
    type ServiceVolumeBackupScheduleStoreShape,
} from './volume-backup-schedule.store'
import { VolumeBackupService } from './volume-backup.service'
import { isSafeVolumeName } from './volume-backup.rules'

export type VolumeBackupScheduleServiceShape = VolumeBackupScheduleServiceImpl

const SYSTEM_ACTOR = 'system:volume-backup-scheduler'
const OPERATOR_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

function reasonOf(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return (cause as { reason: string }).reason
    }
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'publicMessage' in cause &&
        typeof (cause as { publicMessage?: unknown }).publicMessage ===
            'function'
    ) {
        const message = (
            cause as { publicMessage: () => unknown }
        ).publicMessage()
        if (typeof message === 'string' && message.length > 0) return message
    }
    return cause instanceof Error ? cause.message : String(cause)
}

export function scheduleNextRunAt(
    cron: string,
    enabled: boolean,
    after: Date
): Effect.Effect<Date | null, RuntimeInvalid> {
    return Effect.suspend(() => {
        if (!enabled) return Effect.succeed(null)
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

/**
 * Persisted service-volume backup schedules (G09 F4).
 *
 * Every schedule is a row keyed by (serviceId, volumeName); the due sweep
 * claims a schedule atomically, writes a run ledger row BEFORE invoking the
 * existing VolumeBackup service, and closes it succeeded/failed with the safe
 * failure sentence. No success is fabricated: a failed backup marks both the
 * run and the schedule failed and rethrows the typed refusal.
 */
export class VolumeBackupScheduleServiceImpl {
    list(input: {
        readonly serviceId?: string
        readonly limit: number
        readonly requesterId: string
        readonly requesterPlatformRole: PlatformRole | null
    }) {
        return Effect.gen(function* () {
            if (
                input.serviceId === undefined &&
                (input.requesterPlatformRole === null ||
                    !OPERATOR_ROLES.includes(input.requesterPlatformRole))
            ) {
                return yield* Effect.fail(
                    new RuntimeForbidden({
                        reason: 'Name a service, or ask an operator: service-volume backup schedules are not tenant-wide',
                    })
                )
            }
            if (input.serviceId !== undefined) {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )
            }
            const store = yield* ServiceVolumeBackupScheduleStore
            return {
                data: yield* store.list({
                    ...(input.serviceId === undefined
                        ? {}
                        : { serviceId: input.serviceId }),
                    limit: input.limit,
                }),
            } satisfies ServiceVolumeBackupScheduleList
        })
    }

    create(
        input: ServiceVolumeBackupScheduleCreateInput & {
            readonly actor: string
            readonly requesterPlatformRole: PlatformRole | null
        }
    ) {
        return Effect.gen(function* () {
            const access = yield* ServiceVolumeAccessPort
            yield* access.assertServiceWriteAccess(
                input.serviceId,
                input.actor,
                input.requesterPlatformRole
            )
            if (!isSafeVolumeName(input.volumeName)) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `'${input.volumeName}' is not a valid Docker volume name`,
                    })
                )
            }
            const cron = input.cron.trim()
            if (cron.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'A backup schedule needs a 5-field cron expression',
                    })
                )
            }
            const retention = input.retention ?? 7
            if (
                !Number.isInteger(retention) ||
                retention < 1 ||
                retention > 100
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Retention must be a whole number between 1 and 100',
                    })
                )
            }
            const enabled = input.enabled ?? true
            const nextRunAt = yield* scheduleNextRunAt(
                cron,
                enabled,
                new Date()
            )
            const volumes = yield* (yield* VolumeBackupService).listVolumes({
                serviceId: input.serviceId,
                requesterId: input.actor,
                requesterPlatformRole: input.requesterPlatformRole,
            })
            if (
                !volumes.volumes.some(
                    (volume) => volume.name === input.volumeName
                )
            ) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Volume '${input.volumeName}' was not found for service '${input.serviceId}'; refusing to schedule a backup of a volume this service does not own`,
                    })
                )
            }
            const store = yield* ServiceVolumeBackupScheduleStore
            const existing = yield* store.findByServiceVolume(
                input.serviceId,
                input.volumeName
            )
            if (existing !== null) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `A backup schedule already exists for volume '${input.volumeName}' of this service`,
                    })
                )
            }
            return yield* store.create({
                serviceId: input.serviceId,
                volumeName: input.volumeName,
                cron,
                enabled,
                retention,
                nextRunAt,
                actor: input.actor,
            })
        })
    }

    update(input: {
        readonly id: string
        readonly patch: ServiceVolumeBackupScheduleUpdateInput
        readonly actor: string
        readonly requesterPlatformRole: PlatformRole | null
    }) {
        return Effect.gen(function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const schedule = yield* store.findById(input.id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service-volume backup schedule "${input.id}" was not found`,
                    })
                )
            }
            const access = yield* ServiceVolumeAccessPort
            yield* access.assertServiceWriteAccess(
                schedule.serviceId,
                input.actor,
                input.requesterPlatformRole
            )
            const patch = input.patch
            if (
                patch.cron === undefined &&
                patch.enabled === undefined &&
                patch.retention === undefined
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'No service-volume backup schedule fields were provided to update',
                    })
                )
            }
            const cron = (patch.cron ?? schedule.cron).trim()
            if (cron.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'A backup schedule needs a 5-field cron expression',
                    })
                )
            }
            const retention = patch.retention ?? schedule.retention
            if (
                !Number.isInteger(retention) ||
                retention < 1 ||
                retention > 100
            ) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Retention must be a whole number between 1 and 100',
                    })
                )
            }
            const enabled = patch.enabled ?? schedule.enabled
            const nextRunAt = yield* scheduleNextRunAt(
                cron,
                enabled,
                new Date()
            )
            const updated = yield* store.update(schedule.id, {
                ...(patch.cron === undefined ? {} : { cron }),
                ...(patch.enabled === undefined ? {} : { enabled }),
                ...(patch.retention === undefined ? {} : { retention }),
                nextRunAt,
                actor: input.actor,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service-volume backup schedule "${input.id}" was not found`,
                    })
                )
            }
            return updated
        })
    }

    delete(input: {
        readonly id: string
        readonly actor: string
        readonly requesterPlatformRole: PlatformRole | null
    }) {
        return Effect.gen(function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const schedule = yield* store.findById(input.id)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service-volume backup schedule "${input.id}" was not found`,
                    })
                )
            }
            const access = yield* ServiceVolumeAccessPort
            yield* access.assertServiceWriteAccess(
                schedule.serviceId,
                input.actor,
                input.requesterPlatformRole
            )
            yield* store.delete(schedule.id)
            return {
                success: true as const,
                id: schedule.id,
                message: `Service-volume backup schedule deleted for volume '${schedule.volumeName}'`,
            } satisfies ServiceVolumeBackupScheduleDeleteResult
        })
    }

    runs(input: {
        readonly scheduleId: string
        readonly limit: number
        readonly requesterId: string
        readonly requesterPlatformRole: PlatformRole | null
    }) {
        return Effect.gen(function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const schedule = yield* store.findById(input.scheduleId)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service-volume backup schedule "${input.scheduleId}" was not found`,
                    })
                )
            }
            const access = yield* ServiceVolumeAccessPort
            yield* access.assertReadAccess(
                { serviceId: schedule.serviceId },
                input.requesterId,
                input.requesterPlatformRole
            )
            return {
                data: yield* store.listRuns(schedule.id, input.limit),
            } satisfies ServiceVolumeBackupRunList
        })
    }

    runNow(input: {
        readonly scheduleId: string
        readonly requesterId: string
        readonly requesterPlatformRole: PlatformRole | null
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const schedule = yield* store.findById(input.scheduleId)
            if (schedule === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Service-volume backup schedule "${input.scheduleId}" was not found`,
                    })
                )
            }
            const access = yield* ServiceVolumeAccessPort
            yield* access.assertServiceWriteAccess(
                schedule.serviceId,
                input.requesterId,
                input.requesterPlatformRole
            )
            return yield* this.executeRun({
                schedule,
                trigger: 'manual',
                requesterId: input.requesterId,
                requesterPlatformRole: input.requesterPlatformRole,
                advanceNextRun: false,
            })
        })
    }

    /** Run every due schedule; each claim is atomic across replicas. */
    runDueSchedules(now = new Date()) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const due = yield* store.due(now)
            let ran = 0
            for (const schedule of due) {
                let nextRunAt: Date | null
                try {
                    nextRunAt = nextCronRun(now, schedule.cron)
                } catch (cause) {
                    yield* Effect.logWarning(
                        `service-volume backup schedule '${schedule.id}' has an invalid cron: ${reasonOf(cause)}`
                    )
                    continue
                }
                const claimed = yield* store
                    .claimDue(schedule.id, now, nextRunAt)
                    .pipe(Effect.catch(() => Effect.succeed(false)))
                if (!claimed) continue
                yield* this.executeRun({
                    schedule,
                    trigger: 'scheduled',
                    requesterId: SYSTEM_ACTOR,
                    requesterPlatformRole: 'superAdmin',
                    advanceNextRun: false,
                })
                    .pipe(
                        Effect.as(1),
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `service-volume backup for schedule '${schedule.id}' failed: ${reasonOf(cause)}`
                            ).pipe(Effect.as(0))
                        )
                    )
                    .pipe(Effect.map((count) => (ran += count)))
            }
            return ran
        })
    }

    private executeRun(input: {
        readonly schedule: ServiceVolumeBackupSchedule
        readonly trigger: 'scheduled' | 'manual'
        readonly requesterId: string
        readonly requesterPlatformRole: PlatformRole | null
        readonly advanceNextRun: boolean
    }) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* ServiceVolumeBackupScheduleStore
            const volumesService = yield* VolumeBackupService
            const startedAt = new Date()
            const run = yield* store.startRun({
                scheduleId: input.schedule.id,
                serviceId: input.schedule.serviceId,
                volumeName: input.schedule.volumeName,
                trigger: input.trigger,
            })
            // Validate ownership/existence before the backup side effect so a
            // missing service/volume yields a typed refusal recorded on the run.
            const listed = yield* volumesService
                .listVolumes({
                    serviceId: input.schedule.serviceId,
                    requesterId: input.requesterId,
                    requesterPlatformRole: input.requesterPlatformRole,
                })
                .pipe(Effect.result)
            if (Result.isFailure(listed)) {
                const sentence = reasonOf(listed.failure)
                yield* this.recordFailure(
                    store,
                    input.schedule,
                    run,
                    startedAt,
                    listed.failure,
                    sentence
                )
                return yield* Effect.fail(listed.failure)
            }
            if (
                !listed.success.volumes.some(
                    (volume) => volume.name === input.schedule.volumeName
                )
            ) {
                const failure = new RuntimeNotFound({
                    reason: `Volume '${input.schedule.volumeName}' was not found for service '${input.schedule.serviceId}'; the scheduled backup was not run`,
                })
                yield* this.recordFailure(
                    store,
                    input.schedule,
                    run,
                    startedAt,
                    failure,
                    failure.reason
                )
                return yield* Effect.fail(failure)
            }
            const backup = yield* volumesService
                .createBackup({
                    serviceId: input.schedule.serviceId,
                    volumeName: input.schedule.volumeName,
                    requesterId: input.requesterId,
                    requesterPlatformRole: input.requesterPlatformRole,
                })
                .pipe(Effect.result)
            if (Result.isFailure(backup)) {
                const sentence = reasonOf(backup.failure)
                yield* this.recordFailure(
                    store,
                    input.schedule,
                    run,
                    startedAt,
                    backup.failure,
                    sentence
                )
                return yield* Effect.fail(backup.failure)
            }
            const runFinished = yield* store.finishRun(run.id, {
                status: 'succeeded',
                backupId: backup.success.id,
                sizeBytes: backup.success.sizeBytes,
                error: null,
            })
            const nextRunAt = input.advanceNextRun
                ? yield* scheduleNextRunAt(
                      input.schedule.cron,
                      input.schedule.enabled,
                      new Date()
                  )
                : undefined
            const updated = yield* store.markRunResult(input.schedule.id, {
                lastRunAt: startedAt,
                ...(nextRunAt === undefined ? {} : { nextRunAt }),
                status: 'succeeded',
                error: null,
            })
            return {
                schedule: updated,
                run: runFinished,
            } satisfies ServiceVolumeBackupScheduleRunResult
        })
    }

    private recordFailure(
        store: ServiceVolumeBackupScheduleStoreShape,
        schedule: ServiceVolumeBackupSchedule,
        run: ServiceVolumeBackupRun,
        startedAt: Date,
        cause: unknown,
        sentence: string
    ) {
        return Effect.gen(function* () {
            yield* store
                .finishRun(run.id, {
                    status: 'failed',
                    error: sentence,
                    backupId: null,
                    sizeBytes: 0,
                })
                .pipe(Effect.ignore)
            yield* store
                .markRunResult(schedule.id, {
                    lastRunAt: startedAt,
                    status: 'failed',
                    error: sentence,
                })
                .pipe(Effect.ignore)
            yield* Effect.logWarning(
                `service-volume backup schedule ${schedule.id} failed: ${reasonOf(cause)}`
            )
        })
    }
}

export class VolumeBackupScheduleService extends Context.Service<
    VolumeBackupScheduleService,
    VolumeBackupScheduleServiceShape
>()('runtime/VolumeBackupScheduleService') {
    static readonly live = new VolumeBackupScheduleServiceImpl()
}

/** Periodic scheduler; wire as a `serviceLifecycle` provider (see report). */
export class VolumeBackupScheduleScheduler extends Context.Service<
    VolumeBackupScheduleScheduler,
    {
        readonly run: () => Effect.Effect<void>
    }
>()('runtime/VolumeBackupScheduleScheduler') {
    static readonly live = {
        run: () =>
            Effect.gen(function* () {
                const schedules = yield* VolumeBackupScheduleService
                yield* Effect.sleep('60 seconds')
                yield* schedules.runDueSchedules()
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `service-volume backup schedule sweep failed: ${reasonOf(cause)}`
                    )
                ),
                Effect.forever,
                Effect.asVoid
            ),
    }
}
