import { Context, Effect } from 'effect'

import type {
    CdnConfiguration,
    CdnConfigurationCreateBody,
    CdnConfigurationList,
    CdnConfigurationUpdateBody,
    CdnPurgeBody,
    CdnPurgeResult,
    CdnPurges,
    CdnStatus,
} from '@deployer/bff-contracts/modules/cdn'
import { cdnContract as cdnRuntimeContract } from '@deployer/runtime-contracts/modules/cdn'

import { CdnClientsPort } from '../cdn.clients.port'

/**
 * `/edge` CDN section: cache policy and the purge ledger.
 *
 * The runtime owns the rows, the published-host fact and the provider call.
 * This service forwards the caller's credentials; a `refused` purge is passed
 * through unchanged so the screen can say "not sent".
 */
class CdnServiceImpl {
    private runtime() {
        return Effect.gen(function* () {
            const clients = yield* CdnClientsPort
            return clients.bindEffect('runtime', cdnRuntimeContract)
        })
    }

    list(input: {
        projectId?: string | undefined
        limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.list({
                query: input,
            })) satisfies CdnConfigurationList
        })
    }

    get(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.get({
                params: { id },
            })) satisfies CdnConfiguration
        })
    }

    create(input: CdnConfigurationCreateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.create(input)) satisfies CdnConfiguration
        })
    }

    update(id: string, input: CdnConfigurationUpdateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.update({
                params: { id },
                body: input,
            })) satisfies CdnConfiguration
        })
    }

    remove(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return yield* runtime.delete({ params: { id } })
        })
    }

    purge(id: string, input: CdnPurgeBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.purge({
                params: { id },
                body: input,
            })) satisfies CdnPurgeResult
        })
    }

    purges(id: string, limit: number) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.purges({
                params: { id },
                query: { limit },
            })) satisfies CdnPurges
        })
    }

    status() {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.status({})) satisfies CdnStatus
        })
    }
}

export type CdnServiceShape = CdnServiceImpl

export class CdnService extends Context.Service<CdnService, CdnServiceShape>()(
    'bff/CdnService'
) {
    static readonly live = CdnServiceImpl
}
