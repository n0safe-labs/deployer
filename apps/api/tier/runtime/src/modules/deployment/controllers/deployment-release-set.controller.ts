import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { deploymentContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { DeploymentReleaseSetService } from '../services/deployment-release-set/deployment-release-set.service'

import { callerId, platformRoleOf } from './requester'

/**
 * A release set names services and the service resolves their project before acting, so the
 * decision cannot be made from the payload alone (`SEC-010`, `AUTHZ-012`).
 */
const READ_SCOPE_REASON =
    'the release-set service requires project membership for the stored set before listing or reading it'

const WRITE_SCOPE_REASON =
    'the release-set service checks project membership against every stored service the set deploys before creating it'

/** Multi-service release sets: one project, dependency-ordered waves, one set-level verdict. */
@Controller()
export class DeploymentReleaseSetController {
    @Implement(deploymentContract.createReleaseSet)
    createReleaseSet() {
        return procedure(deploymentContract.createReleaseSet)
            .use(requireAuth())
            .use(accessDelegated(WRITE_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sets = yield* DeploymentReleaseSetService
                return yield* sets.create(
                    input,
                    callerId(context),
                    platformRoleOf(context)
                )
            })
    }

    @Implement(deploymentContract.getReleaseSet)
    getReleaseSet() {
        return procedure(deploymentContract.getReleaseSet)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sets = yield* DeploymentReleaseSetService
                return yield* sets.get(
                    input.params.releaseSetId,
                    callerId(context),
                    platformRoleOf(context)
                )
            })
    }

    @Implement(deploymentContract.listReleaseSets)
    listReleaseSets() {
        return procedure(deploymentContract.listReleaseSets)
            .use(requireAuth())
            .use(accessDelegated(READ_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const sets = yield* DeploymentReleaseSetService
                return yield* sets.list(
                    input.query,
                    callerId(context),
                    platformRoleOf(context)
                )
            })
    }
}
