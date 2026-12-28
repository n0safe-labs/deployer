import { Context, Effect } from 'effect'

import type {
    Webhook,
    WebhookCreateBody,
    WebhookDeliveries,
    WebhookDelivery,
    WebhookDeliveryDetail,
    WebhookDeliveryStatus,
    WebhookList,
    WebhookRotateSecretBody,
    WebhookSecretReveal,
    WebhookTestResult,
    WebhookUpdateBody,
} from '@deployer/bff-contracts/modules/webhooks'
import { webhooksContract } from '@deployer/bff-contracts/modules/webhooks'

import { WebhooksClientsPort } from '../webhooks.clients.port'

/**
 * `/settings/webhooks`: the runtime's subscriptions, delivery engine and ledger.
 *
 * The runtime owns every rule (URL validation and the SSRF guard, secret
 * sealing and rotation, event matching, retries, dead-lettering and the live
 * test). This service only forwards the caller's credentials through the
 * service client; a refusal arrives unchanged.
 */
class WebhooksServiceImpl {
    private runtime() {
        return Effect.gen(function* () {
            const clients = yield* WebhooksClientsPort
            return clients.bindEffect('runtime', webhooksContract)
        })
    }

    list() {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.list({})) satisfies WebhookList
        })
    }

    create(input: WebhookCreateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.create(input)) satisfies WebhookSecretReveal
        })
    }

    update(id: string, input: WebhookUpdateBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.update({
                params: { id },
                body: input,
            })) satisfies Webhook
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
            })) satisfies WebhookTestResult
        })
    }

    rotateSecret(id: string, input: WebhookRotateSecretBody) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.rotateSecret({
                params: { id },
                body: input,
            })) satisfies WebhookSecretReveal
        })
    }

    deliveries(input: {
        subscriptionId?: string | undefined
        status?: WebhookDeliveryStatus | undefined
        cursor?: string | undefined
        search?: string | undefined
        limit?: number | undefined
    }) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.deliveries({
                query: input,
            })) satisfies WebhookDeliveries
        })
    }

    delivery(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.delivery({
                params: { id },
            })) satisfies WebhookDeliveryDetail
        })
    }

    redeliver(id: string) {
        return Effect.gen({ self: this }, function* () {
            const runtime = yield* this.runtime()
            return (yield* runtime.redeliver({
                params: { id },
            })) satisfies WebhookDelivery
        })
    }
}

export type WebhooksServiceShape = WebhooksServiceImpl

export class WebhooksService extends Context.Service<
    WebhooksService,
    WebhooksServiceShape
>()('bff/WebhooksService') {
    static readonly live = WebhooksServiceImpl
}
