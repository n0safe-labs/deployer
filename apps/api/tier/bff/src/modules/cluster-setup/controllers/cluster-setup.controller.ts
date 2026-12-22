import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffClusterSetupContract } from '@deployer/bff-contracts/modules/cluster-setup/contract'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ClusterSetupService } from '../cluster-setup.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the fleet service owns cluster setup spec revisions, signed join codes and preview state, enforces platform cluster read access, and derives tenant scope from the authenticated context; the BFF forwards credentials and inputs unchanged'

const WRITE_DELEGATED =
    'the fleet service owns cluster setup spec revisions and signed join codes, enforces the cluster operator role, and derives actor and tenant scope from the authenticated context; the BFF forwards credentials and inputs unchanged'

/**
 * I06 F1 BFF forwarding surface.
 *
 * Every handler has exactly one access middleware (`accessDelegated`), an
 * authenticated session, and mutations re-check the cluster operator role
 * ceiling before forwarding to the fleet service. Inputs are forwarded
 * unchanged; no actor/organization ids are accepted from the caller.
 */
@Controller()
export class ClusterSetupController {
    @Implement(bffClusterSetupContract.getSpec)
    getSpec() {
        return procedure(bffClusterSetupContract.getSpec)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.getSpec(input.query ?? {})
            })
    }

    @Implement(bffClusterSetupContract.reviseSpec)
    reviseSpec() {
        return procedure(bffClusterSetupContract.reviseSpec)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.reviseSpec(input)
            })
    }

    @Implement(bffClusterSetupContract.listRevisions)
    listRevisions() {
        return procedure(bffClusterSetupContract.listRevisions)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.listRevisions(input.query ?? {})
            })
    }

    @Implement(bffClusterSetupContract.issueJoinCode)
    issueJoinCode() {
        return procedure(bffClusterSetupContract.issueJoinCode)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.issueJoinCode(input)
            })
    }

    @Implement(bffClusterSetupContract.previewJoinCode)
    previewJoinCode() {
        return procedure(bffClusterSetupContract.previewJoinCode)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.previewJoinCode(input)
            })
    }

    @Implement(bffClusterSetupContract.redeemJoinCode)
    redeemJoinCode() {
        return procedure(bffClusterSetupContract.redeemJoinCode)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.redeemJoinCode(input)
            })
    }

    @Implement(bffClusterSetupContract.revokeJoinCode)
    revokeJoinCode() {
        return procedure(bffClusterSetupContract.revokeJoinCode)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ClusterSetupService
                return yield* service.revokeJoinCode(input)
            })
    }
}
