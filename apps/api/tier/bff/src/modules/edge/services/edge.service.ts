import { Context, Effect } from 'effect'

import type {
    EdgeFunction,
    EdgeFunctionCreateBody,
    EdgeFunctionDeploymentResult,
    EdgeFunctionDeployments,
    EdgeFunctionList,
    EdgeFunctionUpdateBody,
    EdgeFunctionVersions,
} from '@deployer/bff-contracts/modules/edge'
import { edgeFunctionContract } from '@deployer/runtime-contracts/modules/edge'

import { EdgeClientsPort } from '../edge.clients.port'

/**
 * `/edge`: the runtime's edge-function definitions, versions and deploy ledger.
 *
 * The runtime owns every rule (project access, version snapshots, the provider
 * call, typed outcomes). This service forwards the caller's credentials through
 * the service client; a refusal is returned unchanged and never reshaped into a
 * success.
 */
class EdgeServiceImpl {
    private runtime() {
        return Effect.gen(function* () {
            const clients = yield* EdgeClientsPort
            return clients.bindEffect('runtime', edgeFunctionContract)
        })
    }

    list(input: {
        projectId?: string | undefined
        serviceId?: string | undefined
        limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.list({
                query: input,
            })) satisfies EdgeFunctionList
        })
    }

    get(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.get({
                params: { id },
            })) satisfies EdgeFunction
        })
    }

    create(input: EdgeFunctionCreateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.create(input)) satisfies EdgeFunction
        })
    }

    update(id: string, input: EdgeFunctionUpdateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.update({
                params: { id },
                body: input,
            })) satisfies EdgeFunction
        })
    }

    remove(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return yield* runtime.delete({ params: { id } })
        })
    }

    versions(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.versions({
                params: { id },
            })) satisfies EdgeFunctionVersions
        })
    }

    deploy(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.deploy({
                params: { id },
            })) satisfies EdgeFunctionDeploymentResult
        })
    }

    rollback(id: string, version: number) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.rollback({
                params: { id },
                body: { version },
            })) satisfies EdgeFunctionDeploymentResult
        })
    }

    deployments(id: string, limit: number) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.deployments({
                params: { id },
                query: { limit },
            })) satisfies EdgeFunctionDeployments
        })
    }
}

export type EdgeServiceShape = EdgeServiceImpl

export class EdgeService extends Context.Service<
    EdgeService,
    EdgeServiceShape
>()('bff/EdgeService') {
    static readonly live = EdgeServiceImpl
}
