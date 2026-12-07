import { Context, Effect } from 'effect'

import {
    dockerCleanupContract,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts'

import { DockerCleanupClientsPort } from '../docker-cleanup.ports'

import type { ContractRouterClient } from '@orpc/contract'

type DockerCleanupClient = ContractRouterClient<typeof dockerCleanupContract>
type CleanupInput<K extends keyof DockerCleanupClient> = Parameters<
    DockerCleanupClient[K]
>[0]

function runtime() {
    return Effect.gen(function* () {
        const clients = yield* DockerCleanupClientsPort
        return clients.effectFor('runtime', dockerCleanupContract)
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
    policy(input: CleanupInput<'policy'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.policy(input)
        })
    }

    updatePolicy(input: DockerCleanupPolicy) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.updatePolicy(input)
        })
    }

    status(input: CleanupInput<'status'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.status(input)
        })
    }

    run(input: CleanupInput<'run'>) {
        return Effect.gen(function* () {
            const cleanup = yield* runtime()
            return yield* cleanup.run(input)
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
