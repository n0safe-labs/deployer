import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceRuntimeService } from '../services/service-runtime.service'

const DELEGATED =
    'the project service decides what this caller may see or change; the BFF forwards the credentials'

const contract = bffContract.serviceRuntime

/** The service Runtime tab: desired config, live placement, save, scale and restart. */
@Controller()
export class ServiceRuntimeController {
    @Implement(contract.overview)
    overview() {
        return procedure(contract.overview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.overview(input.params.serviceId)
            })
    }

    @Implement(contract.placement)
    placement() {
        return procedure(contract.placement)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.placement(input.params.serviceId)
            })
    }

    @Implement(contract.save)
    save() {
        return procedure(contract.save)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.save(
                    input.params.serviceId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.scale)
    scale() {
        return procedure(contract.scale)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.scale(
                    input.params.serviceId,
                    input.body.replicas
                )
            })
    }

    @Implement(contract.sleepPreview)
    sleepPreview() {
        return procedure(contract.sleepPreview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.sleepPreview(
                    input.params.serviceId,
                    input.body.environment,
                    input.body.confirmProduction ?? false
                )
            })
    }

    @Implement(contract.wakePreview)
    wakePreview() {
        return procedure(contract.wakePreview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.wakePreview(
                    input.params.serviceId,
                    input.body?.environment
                )
            })
    }

    @Implement(contract.restart)
    restart() {
        return procedure(contract.restart)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.restart(input.params.serviceId)
            })
    }

    @Implement(contract.applyEnvironmentChanges)
    applyEnvironmentChanges() {
        return procedure(contract.applyEnvironmentChanges)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.applyEnvironmentChanges(
                    input.params.serviceId,
                    input.body.environmentId
                )
            })
    }

    @Implement(contract.checkImageUpdate)
    checkImageUpdate() {
        return procedure(contract.checkImageUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.checkImageUpdate(input.params.serviceId)
            })
    }

    @Implement(contract.imageUpdate)
    imageUpdate() {
        return procedure(contract.imageUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.imageUpdate(input.params.serviceId)
            })
    }

    @Implement(contract.volumes)
    volumes() {
        return procedure(contract.volumes)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.volumes(input.params.serviceId)
            })
    }

    @Implement(contract.backups)
    backups() {
        return procedure(contract.backups)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.backups(input.params.serviceId)
            })
    }

    @Implement(contract.createBackup)
    createBackup() {
        return procedure(contract.createBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.createBackup(
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(contract.downloadBackup)
    downloadBackup() {
        return procedure(contract.downloadBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.downloadBackup(
                    input.params.serviceId,
                    input.params.backupId
                )
            })
    }

    @Implement(contract.restoreBackup)
    restoreBackup() {
        return procedure(contract.restoreBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.restoreBackup(
                    input.params.serviceId,
                    input.params.backupId,
                    input.body.confirm
                )
            })
    }

    @Implement(contract.copyBackup)
    copyBackup() {
        return procedure(contract.copyBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.copyBackup(
                    input.params.serviceId,
                    input.params.backupId
                )
            })
    }

    @Implement(contract.drillBackup)
    drillBackup() {
        return procedure(contract.drillBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.drillBackup(
                    input.params.serviceId,
                    input.params.backupId
                )
            })
    }

    @Implement(contract.deleteBackup)
    deleteBackup() {
        return procedure(contract.deleteBackup)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.deleteBackup(
                    input.params.serviceId,
                    input.params.backupId
                )
            })
    }
}
