import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { kubernetesClusterContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { KubernetesClusterRegistry } from '../kubernetes/registry/kubernetes-cluster-registry.service'

import { KubernetesCluster } from './kubernetes-clusters.resources'

/**
 * The Kubernetes cluster registry: list/create/update/remove and one live probe.
 *
 * The registry owns the sealed credentials and every rule; these procedures are
 * the contract binding. Reads never carry `token`/`caCert`, and the probe records
 * `ready`/`unreachable` instead of raising a reachability failure.
 *
 * The decorators bind the ROUTER's members (`kubernetesClusterContract.list`, …),
 * not the standalone procedure exports: the router's OpenAPI prefix is what turns
 * the paths into `/kubernetes/clusters/…` on the wire.
 */
@Controller()
export class KubernetesClustersController {
    @Implement(kubernetesClusterContract.list)
    list() {
        return procedure(kubernetesClusterContract.list)
            .use(requireAuth())
            .use(accessRequired(KubernetesCluster.can('read')))
            .effect(function* () {
                const registry = yield* KubernetesClusterRegistry
                return yield* registry.list()
            })
    }

    @Implement(kubernetesClusterContract.create)
    create() {
        return procedure(kubernetesClusterContract.create)
            .use(requireAuth())
            .use(accessRequired(KubernetesCluster.can('operate')))
            .effect(function* ({ input }) {
                const registry = yield* KubernetesClusterRegistry
                return yield* registry.create(input)
            })
    }

    @Implement(kubernetesClusterContract.update)
    update() {
        return procedure(kubernetesClusterContract.update)
            .use(requireAuth())
            .use(accessRequired(KubernetesCluster.can('operate')))
            .effect(function* ({ input }) {
                const registry = yield* KubernetesClusterRegistry
                return yield* registry.update(
                    input.params.clusterId,
                    input.body ?? {}
                )
            })
    }

    @Implement(kubernetesClusterContract.remove)
    remove() {
        return procedure(kubernetesClusterContract.remove)
            .use(requireAuth())
            .use(accessRequired(KubernetesCluster.can('operate')))
            .effect(function* ({ input }) {
                const registry = yield* KubernetesClusterRegistry
                yield* registry.remove(input.params.clusterId)
                return { success: true }
            })
    }

    @Implement(kubernetesClusterContract.probe)
    probe() {
        return procedure(kubernetesClusterContract.probe)
            .use(requireAuth())
            .use(accessRequired(KubernetesCluster.can('operate')))
            .effect(function* ({ input }) {
                const registry = yield* KubernetesClusterRegistry
                return yield* registry.probe(input.params.clusterId)
            })
    }
}
