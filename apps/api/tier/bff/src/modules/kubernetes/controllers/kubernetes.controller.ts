import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { KubernetesService } from '../services/kubernetes.service'

/** A cluster row carries a control-plane credential: registering one is an operator act. */
const KUBERNETES_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the runtime owns the cluster registry and answers for what this caller may read; the BFF forwards the credentials'

const WRITE_DELEGATED =
    'the runtime owns the sealed credentials, the default-cluster rule and the probe; the BFF forwards the credentials and re-checks the platform role'

const contract = bffContract.kubernetes

/**
 * `/settings/kubernetes` — the clusters the runtime deploys to.
 *
 * Reads are authenticated; registering, editing, removing and probing a cluster
 * require a platform operator role on both sides of the boundary. The list never
 * carries a token or a CA, and the probe records its answer instead of raising.
 */
@Controller()
export class KubernetesController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const kubernetes = yield* KubernetesService
                return yield* kubernetes.list()
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...KUBERNETES_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const kubernetes = yield* KubernetesService
                return yield* kubernetes.create(input)
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...KUBERNETES_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const kubernetes = yield* KubernetesService
                return yield* kubernetes.update(
                    input.params.clusterId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.remove)
    remove() {
        return procedure(contract.remove)
            .use(requireAuth())
            .use(requirePlatformRole([...KUBERNETES_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const kubernetes = yield* KubernetesService
                return yield* kubernetes.remove(input.params.clusterId)
            })
    }

    @Implement(contract.probe)
    probe() {
        return procedure(contract.probe)
            .use(requireAuth())
            .use(requirePlatformRole([...KUBERNETES_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const kubernetes = yield* KubernetesService
                return yield* kubernetes.probe(input.params.clusterId)
            })
    }
}
