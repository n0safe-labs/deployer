import { Context, Effect } from 'effect'

import { meshContract } from '@deployer/fleet-contracts'
import {
    dockerContract,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts'

import { assertNodeScope } from '../../../core/node-scope'
import { DockerCleanupClientsPort } from '../docker-cleanup.clients.port'

import type { ContractRouterClient } from '@orpc/contract'

type DockerCleanupClient = ContractRouterClient<
    typeof dockerContract
>['cleanup']
type CleanupInput<K extends keyof DockerCleanupClient> = Parameters<
    DockerCleanupClient[K]
>[0]
type PolicyUpdateInput = DockerCleanupPolicy & { nodeId: string }
type RunInput = CleanupInput<'run'> & { nodeId: string }

/** The local node id is stable; a minute of staleness is cheaper than a mesh call per action. */
const LOCAL_NODE_CACHE_MS = 30_000

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* DockerCleanupClientsPort
        return clients.bindEffect('runtime', dockerContract).cleanup
    })
}

/**
 * The runtime's Docker-cleanup policy, status and execution ledger.
 *
 * The runtime owns the policy store, the scheduler, the engine scopes, the
 * protected resources, the dry-run lock and the history rows. This service
 * forwards the caller's credentials and the exact input; it never decides what may
 * be pruned and never re-shapes a run.
 */
class DockerCleanupServiceImpl {
    private localNode: { nodeId: string; at: number } | null = null

    constructor(private readonly now: () => number = Date.now) {}

    /**
     * The node whose runtime this BFF reaches, as fleet's mesh reports it.
     *
     * An unresolved target is `null`; the caller refuses rather than guess which engine a
     * destructive action would hit.
     */
    private localNodeId() {
        return Effect.gen({ self: this }, function* () {
            const cached = this.localNode
            if (
                cached !== null &&
                this.now() - cached.at < LOCAL_NODE_CACHE_MS
            ) {
                return cached.nodeId
            }

            const clients = yield* DockerCleanupClientsPort
            const answer = yield* clients
                .bindEffect('fleet', meshContract)
                .getLocalNode({})
                .pipe(Effect.catch(() => Effect.succeed(null)))

            if (answer === null) return null

            this.localNode = { nodeId: answer.nodeId, at: this.now() }
            return answer.nodeId
        })
    }

    policy(input: CleanupInput<'policy'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.policy(input)
        })
    }

    updatePolicy(nodeId: string, input: PolicyUpdateInput) {
        return Effect.gen({ self: this }, function* () {
            const targetNodeId = yield* this.localNodeId()
            const scopeError = assertNodeScope(nodeId, targetNodeId)
            if (scopeError !== null) return yield* Effect.fail(scopeError)

            const { nodeId: _requestedNodeId, ...policy } = input
            const cleanup = yield* runtime()
            return yield* cleanup.updatePolicy(policy)
        })
    }

    status(input: CleanupInput<'status'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.status(input)
        })
    }

    run(nodeId: string, input: RunInput) {
        return Effect.gen({ self: this }, function* () {
            const targetNodeId = yield* this.localNodeId()
            const scopeError = assertNodeScope(nodeId, targetNodeId)
            if (scopeError !== null) return yield* Effect.fail(scopeError)

            const { nodeId: _requestedNodeId, ...body } = input
            const cleanup = yield* runtime()
            return yield* cleanup.run(body)
        })
    }

    runs(input: CleanupInput<'runs'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.runs(input)
        })
    }

    runDetail(input: CleanupInput<'runDetail'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.runDetail(input)
        })
    }
}

export type DockerCleanupServiceShape = DockerCleanupServiceImpl

export class DockerCleanupService extends Context.Service<
    DockerCleanupService,
    DockerCleanupServiceShape
>()('bff/DockerCleanupService') {
    static readonly live = DockerCleanupServiceImpl
}
