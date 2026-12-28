import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { serviceVolumeContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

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
            .use(accessDelegated(READ_SCOPE_REASON))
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
            .use(accessDelegated(READ_SCOPE_REASON))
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
            .use(accessDelegated(WRITE_SCOPE_REASON))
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
            .use(accessDelegated(READ_SCOPE_REASON))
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
            .use(accessDelegated(WRITE_SCOPE_REASON))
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
            .use(accessDelegated(WRITE_SCOPE_REASON))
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
            .use(accessDelegated(WRITE_SCOPE_REASON))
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
            .use(accessDelegated(WRITE_SCOPE_REASON))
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
}
