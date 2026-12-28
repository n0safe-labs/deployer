import { Context, Effect } from 'effect'

import { runtimeContract } from '@deployer/runtime-contracts'
import type {
    KubernetesClusterCreateInput,
    KubernetesClusterUpdateInput,
} from '@deployer/runtime-contracts'

import { KubernetesClientsPort } from '../kubernetes.clients.port'

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* KubernetesClientsPort
        return clients.bindEffect('runtime', runtimeContract).kubernetesClusters
    })
}

/**
 * The runtime's Kubernetes cluster registry, as the screen renders it.
 *
 * The runtime owns the sealed `token`/`ca_cert`, the partial-unique default rule
 * and the live probe. This service forwards the caller's credentials and the
 * exact input; a read never carries a secret, and a removal answers only what
 * the contract promises.
 */
class KubernetesServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clusters = yield* runtime()
            return yield* clusters.list({})
        })
    }

    create(input: KubernetesClusterCreateInput) {
        return Effect.gen(function* () {
            const clusters = yield* runtime()
            return yield* clusters.create(input)
        })
    }

    update(clusterId: string, input: KubernetesClusterUpdateInput) {
        return Effect.gen(function* () {
            const clusters = yield* runtime()
            return yield* clusters.update({
                params: { clusterId },
                body: input,
            })
        })
    }

    remove(clusterId: string) {
        return Effect.gen(function* () {
            const clusters = yield* runtime()
            yield* clusters.remove({ params: { clusterId } })
            return { success: true }
        })
    }

    probe(clusterId: string) {
        return Effect.gen(function* () {
            const clusters = yield* runtime()
            return yield* clusters.probe({ params: { clusterId } })
        })
    }
}

export type KubernetesServiceShape = KubernetesServiceImpl

export class KubernetesService extends Context.Service<
    KubernetesService,
    KubernetesServiceShape
>()('bff/KubernetesService') {
    static readonly live = KubernetesServiceImpl
}
