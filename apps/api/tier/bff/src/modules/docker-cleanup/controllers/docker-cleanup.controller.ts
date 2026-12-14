import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DockerCleanupService } from '../services/docker-cleanup.service'

/** Editing the policy and starting a sweep are operational acts. */
const CLEANUP_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the runtime owns the cleanup policy, the engine scopes and the run history and decides what this caller may read; the BFF forwards the credentials'

const WRITE_DELEGATED =
    'the runtime owns the cleanup policy, the protected resources and the run gate; the BFF forwards the credentials and re-checks the platform role'

const contract = bffContract.dockerCleanup

/**
 * Docker cleanup (`/cleanup/*`) — the node's disk-reclamation policy and history.
 *
 * Reads are delegated: the runtime answers what it recorded and re-checks the
 * caller. Policy replacement and a manual run additionally gate on the same
 * platform-operator roles the runtime's capability expects, so a viewer cannot
 * start a sweep even if the service call were misconfigured.
 */
@Controller()
export class DockerCleanupController {
    @Implement(contract.policy)
    policy() {
        return procedure(contract.policy)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.policy(input)
            })
    }

    @Implement(contract.updatePolicy)
    updatePolicy() {
        return procedure(contract.updatePolicy)
            .use(requireAuth())
            .use(requirePlatformRole([...CLEANUP_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.updatePolicy(input.nodeId, input)
            })
    }

    @Implement(contract.status)
    status() {
        return procedure(contract.status)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.status(input)
            })
    }

    @Implement(contract.run)
    run() {
        return procedure(contract.run)
            .use(requireAuth())
            .use(requirePlatformRole([...CLEANUP_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.run(input.nodeId, input)
            })
    }

    @Implement(contract.runs)
    runs() {
        return procedure(contract.runs)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.runs(input)
            })
    }

    @Implement(contract.runDetail)
    runDetail() {
        return procedure(contract.runDetail)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const cleanup = yield* DockerCleanupService
                return yield* cleanup.runDetail(input)
            })
    }
}
