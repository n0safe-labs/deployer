import { Context, Effect } from 'effect'

import type {
    LogDrain,
    LogDrainCreateBody,
    LogDrainDeliveries,
    LogDrainFlushResult,
    LogDrainList,
    LogDrainStatus,
    LogDrainTestResult,
    LogDrainUpdateBody,
} from '@deployer/bff-contracts'
import { logDrainContract } from '@deployer/runtime-contracts'

import { LogDrainsClientsPort } from '../log-drains.clients.port'

/**
 * `/settings/log-drains`: the runtime's drain rows, queue stats and delivery history.
 *
 * The runtime owns every rule (URL validation, header/token encryption, batching,
 * retries, dead-lettering, the live test). This service only forwards the caller's
 * credentials through the service client; a refusal arrives unchanged.
 */
class LogDrainsServiceImpl {
    private runtime() {
        return Effect.gen(function* () {
            const clients = yield* LogDrainsClientsPort
            return clients.effectFor('runtime', logDrainContract)
        })
    }

    list() {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.list({})) satisfies LogDrainList
        })
    }

    status() {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.status({})) satisfies LogDrainStatus
        })
    }

    create(input: LogDrainCreateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.create(input)) satisfies LogDrain
        })
    }

    update(id: string, input: LogDrainUpdateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.update({
                params: { id },
                body: input,
            })) satisfies LogDrain
        })
    }

    remove(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return yield* runtime.delete({ params: { id } })
        })
    }

    test(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.test({
                params: { id },
            })) satisfies LogDrainTestResult
        })
    }

    flush() {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.flush({})) satisfies LogDrainFlushResult
        })
    }

    deliveries(input: {
        drainId?: string | undefined
        status?: 'retrying' | 'delivered' | 'failed' | 'dead-letter' | undefined
        limit?: number | undefined
        cursor?: string | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.deliveries({
                query: input,
            })) satisfies LogDrainDeliveries
        })
    }
}

export type LogDrainsServiceShape = LogDrainsServiceImpl

export class LogDrainsService extends Context.Service<
    LogDrainsService,
    LogDrainsServiceShape
>()('bff/LogDrainsService') {
    static readonly live = LogDrainsServiceImpl
}
