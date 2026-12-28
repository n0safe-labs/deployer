import { Context, Effect } from 'effect'

import type {
    FeatureFlagCreate,
    FeatureFlagDeleteQuery,
    FeatureFlagEvaluateInput,
    FeatureFlagListQuery,
    FeatureFlagUpdate,
} from '@deployer/bff-contracts/modules/flags'
import { runtimeFlagsContract } from '@deployer/runtime-contracts'

import { FlagsClientsPort } from '../flags.clients.port'

/** The typed runtime client, resolved per call so a restarted client is picked up. */
function runtimeFlags() {
    return Effect.gen(function* () {
        const clients = yield* FlagsClientsPort
        return clients.bindEffect('runtime', runtimeFlagsContract)
    })
}

/**
 * `/settings/flags`: the runtime's flag rows, audit trail and evaluation.
 *
 * The runtime owns every rule: tenant scoping, scope coherence, optimistic
 * versioning, key uniqueness, the evaluator and the audit events. This service
 * only forwards the caller's credentials and exact input through the service
 * client; a refusal arrives unchanged.
 */
class FeatureFlagServiceImpl {
    list(query: FeatureFlagListQuery) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.list({ query })
        })
    }

    get(id: string) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.get({ params: { id } })
        })
    }

    create(input: FeatureFlagCreate) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.create(input)
        })
    }

    update(id: string, input: FeatureFlagUpdate) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.update({ params: { id }, body: input })
        })
    }

    remove(id: string, query: FeatureFlagDeleteQuery) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.delete({ params: { id }, query })
        })
    }

    evaluate(input: FeatureFlagEvaluateInput) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.evaluate(input)
        })
    }

    events(flagId: string) {
        return Effect.gen(function* () {
            const runtime = yield* runtimeFlags()
            return yield* runtime.events({ params: { id: flagId } })
        })
    }
}

export type FeatureFlagServiceShape = FeatureFlagServiceImpl

export class FeatureFlagService extends Context.Service<
    FeatureFlagService,
    FeatureFlagServiceShape
>()('bff/FeatureFlagService') {
    static readonly live = FeatureFlagServiceImpl
}
