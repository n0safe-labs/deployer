import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { webhooksContract } from '@deployer/bff-contracts/modules/webhooks'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@/core/modules/auth/orpc/middlewares'

import { WebhooksService } from '../services/webhooks.service'

/** Writes are platform configuration: only a platform administrator may change one. */
const WEBHOOK_WRITE_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the subscription rows, the sealed HMAC secret, the event consumer, the retry engine and the delivery ledger; the BFF forwards the caller credentials and re-checks the role on writes'

/**
 * `/settings/webhooks`.
 *
 * Reads are available to any authenticated caller; every write, test and secret
 * rotation is a platform-administrator action. The runtime re-checks the role
 * and re-validates every value on the leg it receives.
 */
@Controller()
export class WebhooksController {
    @Implement(webhooksContract.list)
    list() {
        return procedure(webhooksContract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const webhooks = yield* WebhooksService
                return yield* webhooks.list()
            })
    }

    @Implement(webhooksContract.create)
    create() {
        return procedure(webhooksContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.create(input)
            })
    }

    @Implement(webhooksContract.update)
    update() {
        return procedure(webhooksContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(webhooksContract.delete)
    delete() {
        return procedure(webhooksContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.remove(input.params.id)
            })
    }

    @Implement(webhooksContract.test)
    test() {
        return procedure(webhooksContract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.test(input.params.id)
            })
    }

    @Implement(webhooksContract.rotateSecret)
    rotateSecret() {
        return procedure(webhooksContract.rotateSecret)
            .use(requireAuth())
            .use(requirePlatformRole([...WEBHOOK_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.rotateSecret(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(webhooksContract.deliveries)
    deliveries() {
        return procedure(webhooksContract.deliveries)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.deliveries(input.query)
            })
    }

    @Implement(webhooksContract.delivery)
    delivery() {
        return procedure(webhooksContract.delivery)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const webhooks = yield* WebhooksService
                return yield* webhooks.delivery(input.params.id)
            })
    }
}
