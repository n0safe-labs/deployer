import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { runtimeInternalReadsContract } from '@deployer/runtime-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { InternalReadsRepository } from '../repositories/internal-reads.repository'

/**
 * Runtime owns `deployments`, `deployment_rollbacks` and `service_schedules`.
 * Peers read those rows through this peer contract instead of opening runtime
 * tables; the signed system actor audience is `runtime`.
 */
const DELEGATED_REASON =
    'runtime owns deployments, deployment rollbacks and service schedules; peers read them through this peer contract, and the system actor audience is runtime'

@Controller()
export class InternalReadsInternalController {
    @Implement(runtimeInternalReadsContract.deploymentsByIds)
    deploymentsByIds() {
        return procedure(runtimeInternalReadsContract.deploymentsByIds)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentsByIds(input.ids)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.latestDeploymentsByService)
    latestDeploymentsByService() {
        return procedure(
            runtimeInternalReadsContract.latestDeploymentsByService
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .latestDeploymentsByService(input.serviceIds)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.deploymentsInRange)
    deploymentsInRange() {
        return procedure(runtimeInternalReadsContract.deploymentsInRange)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentsInRange(
                        input.start,
                        input.end,
                        input.serviceIds
                    )
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.rollbacksInRange)
    rollbacksInRange() {
        return procedure(runtimeInternalReadsContract.rollbacksInRange)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .rollbacksInRange(input.start, input.end)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.deploymentStatsByService)
    deploymentStatsByService() {
        return procedure(runtimeInternalReadsContract.deploymentStatsByService)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentStatsByService(
                        input.serviceIds,
                        input.monthStart
                    )
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.latestSuccessfulDeploymentAt)
    latestSuccessfulDeploymentAt() {
        return procedure(
            runtimeInternalReadsContract.latestSuccessfulDeploymentAt
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .latestSuccessfulDeploymentAt(
                        input.environmentId,
                        input.serviceId,
                        input.organizationId
                    )
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.environmentDeploymentStatuses)
    environmentDeploymentStatuses() {
        return procedure(
            runtimeInternalReadsContract.environmentDeploymentStatuses
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .environmentDeploymentStatuses(
                        input.environmentId,
                        input.serviceIds
                    )
                    .pipe(Effect.orDie)
            })
    }

    @Implement(
        runtimeInternalReadsContract.latestSuccessfulEnvironmentByService
    )
    latestSuccessfulEnvironmentByService() {
        return procedure(
            runtimeInternalReadsContract.latestSuccessfulEnvironmentByService
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .latestSuccessfulEnvironmentByService(input.serviceIds)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.containerServiceMap)
    containerServiceMap() {
        return procedure(runtimeInternalReadsContract.containerServiceMap)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository.containerServiceMap().pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.deploymentRouteFacts)
    deploymentRouteFacts() {
        return procedure(runtimeInternalReadsContract.deploymentRouteFacts)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentRouteFacts()
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.deploymentAccessRouteFacts)
    deploymentAccessRouteFacts() {
        return procedure(
            runtimeInternalReadsContract.deploymentAccessRouteFacts
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentAccessRouteFacts()
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.deploymentEventContext)
    deploymentEventContext() {
        return procedure(runtimeInternalReadsContract.deploymentEventContext)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .deploymentEventContext(input.deploymentId)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.schedulesByServiceIds)
    schedulesByServiceIds() {
        return procedure(runtimeInternalReadsContract.schedulesByServiceIds)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .schedulesByServiceIds(input.serviceIds)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalReadsContract.encryptedColumnKeyCounts)
    encryptedColumnKeyCounts() {
        return procedure(
            runtimeInternalReadsContract.encryptedColumnKeyCounts
        )
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* InternalReadsRepository
                return yield* repository
                    .encryptedColumnKeyCounts()
                    .pipe(Effect.orDie)
            })
    }
}
