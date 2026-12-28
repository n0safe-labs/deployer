import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { runtimeInternalContract } from '@deployer/runtime-contracts'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { DeploymentInternalRepository } from '../repositories/deployment-internal.repository'

/**
 * Runtime owns `deployments`, `deployment_queue_jobs` and
 * `deployment_dead_letter_jobs`. The BFF platform metrics reads them through
 * this peer contract instead of opening the runtime tables; the signed system
 * actor claim has audience `runtime`, so a token minted for another service
 * cannot be replayed here.
 */
const DELEGATED_REASON =
    'runtime owns deployment rows and the deployment queue; platform metrics reads them through this peer contract, and the system actor audience is runtime'

@Controller()
export class DeploymentInternalController {
    @Implement(runtimeInternalContract.deploymentCountsByStatus)
    deploymentCountsByStatus() {
        return procedure(runtimeInternalContract.deploymentCountsByStatus)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const deployments = yield* DeploymentInternalRepository
                return yield* deployments
                    .deploymentCountsByStatus()
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalContract.recentDeployments)
    recentDeployments() {
        return procedure(runtimeInternalContract.recentDeployments)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentInternalRepository
                return yield* deployments
                    .recentDeployments(input.limit)
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalContract.deploymentQueueSummary)
    deploymentQueueSummary() {
        return procedure(runtimeInternalContract.deploymentQueueSummary)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const deployments = yield* DeploymentInternalRepository
                return yield* deployments
                    .deploymentQueueSummary()
                    .pipe(Effect.orDie)
            })
    }

    @Implement(runtimeInternalContract.deploymentSlo)
    deploymentSlo() {
        return procedure(runtimeInternalContract.deploymentSlo)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const deployments = yield* DeploymentInternalRepository
                return yield* deployments
                    .deploymentSlo(input.now)
                    .pipe(Effect.orDie)
            })
    }
}
