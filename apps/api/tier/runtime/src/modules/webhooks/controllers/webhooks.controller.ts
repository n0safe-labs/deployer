import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { webhookContract } from '@deployer/runtime-contracts/modules/webhooks'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { WebhookService } from '../webhooks.service'

/** Writes are platform configuration: only a platform administrator may change one. */
const WEBHOOK_WRITE_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the subscription rows, the sealed HMAC secret, the event consumer, the retry engine and the delivery ledger; the BFF forwards the caller and re-checks the role on writes'

/**
 * `/settings/webhooks`.
 *
 * The subscription rows carry full destination URLs and the ledger carries
 * payloads, so every read is a platform-administrator action too. Every write,
 * test and secret rotation is likewise administrator work. The runtime
 * re-validates the URL (including the SSRF guard), headers and event selection;
 * the controller adds no rule.
 */
@Controller()
export class WebhooksController {
    @Implement(webhookContract.list)
    list() {
        return procedure(webhookContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const webhooks = yield* WebhookService
                return yield* webhooks.list()
            })
    }

    @Implement(webhookContract.create)
    create() {
        return procedure(webhookContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.create(input)
            })
    }

    @Implement(webhookContract.update)
    update() {
        return procedure(webhookContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(webhookContract.delete)
    delete() {
        return procedure(webhookContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.remove(input.params.id)
            })
    }

    @Implement(webhookContract.test)
    test() {
        return procedure(webhookContract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.test(input.params.id)
            })
    }

    @Implement(webhookContract.rotateSecret)
    rotateSecret() {
        return procedure(webhookContract.rotateSecret)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.rotateSecret(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(webhookContract.deliveries)
    deliveries() {
        return procedure(webhookContract.deliveries)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.deliveries(input.query)
            })
    }

    @Implement(webhookContract.delivery)
    delivery() {
        return procedure(webhookContract.delivery)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.delivery(input.params.id)
            })
    }

    @Implement(webhookContract.redeliver)
    redeliver() {
        return procedure(webhookContract.redeliver)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhookService
                return yield* webhooks.redeliver(input.params.id)
            })
    }
}
