import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import {
    databaseContract,
    serviceVolumeContract,
} from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { VolumeBackupScheduleService } from '../services/volume-backup/volume-backup-schedule.service'
import { VolumeBackupService } from '../services/volume-backup/volume-backup.service'

import { callerId, platformRoleOf } from './requester'

const READ_SCOPE_REASON =
    'the volume backup service requires project membership for the stored service before listing its volumes or backups'

const WRITE_SCOPE_REASON =
    'the volume backup service requires project write access for the stored service before changing its volumes or backups'

/** Named-volume backup and restore for one service (the Runtime tab's Persistent volumes panel). */
@Controller()
export class VolumeBackupController {
    @Implement(serviceVolumeContract.listVolumes)
    listVolumes() {
        return procedure(serviceVolumeContract.listVolumes)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.listVolumes({
                    serviceId: input.params.serviceId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.listBackups)
    listBackups() {
        return procedure(serviceVolumeContract.listBackups)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.listBackups({
                    serviceId: input.params.serviceId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.createBackup)
    createBackup() {
        return procedure(serviceVolumeContract.createBackup)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.createBackup({
                    serviceId: input.params.serviceId,
                    volumeName: input.body.volumeName,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.downloadBackup)
    downloadBackup() {
        return procedure(serviceVolumeContract.downloadBackup)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.downloadBackup({
                    serviceId: input.params.serviceId,
                    backupId: input.params.backupId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.restoreBackup)
    restoreBackup() {
        return procedure(serviceVolumeContract.restoreBackup)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.restoreBackup({
                    serviceId: input.params.serviceId,
                    backupId: input.params.backupId,
                    confirm: input.body.confirm,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.copyBackup)
    copyBackup() {
        return procedure(serviceVolumeContract.copyBackup)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.copyToDestination({
                    serviceId: input.params.serviceId,
                    backupId: input.params.backupId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.drillBackup)
    drillBackup() {
        return procedure(serviceVolumeContract.drillBackup)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.drillBackup({
                    serviceId: input.params.serviceId,
                    backupId: input.params.backupId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(serviceVolumeContract.deleteBackup)
    deleteBackup() {
        return procedure(serviceVolumeContract.deleteBackup)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const volumes = yield* VolumeBackupService
                return yield* volumes.deleteBackup({
                    serviceId: input.params.serviceId,
                    backupId: input.params.backupId,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    // ── Persisted service-volume backup schedules (G09 F4) ─────────────────

    @Implement(databaseContract.volumeBackupScheduleList)
    listSchedules() {
        return procedure(databaseContract.volumeBackupScheduleList)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.list({
                    ...(input.query.serviceId === undefined
                        ? {}
                        : { serviceId: input.query.serviceId }),
                    limit: input.query.limit,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(databaseContract.volumeBackupScheduleCreate)
    createSchedule() {
        return procedure(databaseContract.volumeBackupScheduleCreate)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.create({
                    ...input,
                    actor: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(databaseContract.volumeBackupScheduleUpdate)
    updateSchedule() {
        return procedure(databaseContract.volumeBackupScheduleUpdate)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.update({
                    id: input.params.id,
                    patch: input.body ?? {},
                    actor: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(databaseContract.volumeBackupScheduleDelete)
    deleteSchedule() {
        return procedure(databaseContract.volumeBackupScheduleDelete)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.delete({
                    id: input.params.id,
                    actor: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(databaseContract.volumeBackupScheduleRun)
    runSchedule() {
        return procedure(databaseContract.volumeBackupScheduleRun)
            .use(requireAuth())
            .use(accessDeferred(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.runNow({
                    scheduleId: input.params.id,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }

    @Implement(databaseContract.volumeBackupScheduleRuns)
    scheduleRuns() {
        return procedure(databaseContract.volumeBackupScheduleRuns)
            .use(requireAuth())
            .use(accessDeferred(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* VolumeBackupScheduleService
                return yield* schedules.runs({
                    scheduleId: input.params.id,
                    limit: input.query.limit,
                    requesterId: callerId(context),
                    requesterPlatformRole: platformRoleOf(context),
                })
            })
    }
}
