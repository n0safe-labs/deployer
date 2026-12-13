import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { pushContract } from '@deployer/identity-contracts'
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PushService } from '../services/push.service'

/**
 * Why the caller-scoped procedures need no permission: each one acts on the session's own
 * subscription and cannot name another account (the service does not take a `userId`).
 */
const SELF_REASON = 'the caller manages their own push subscription'

/**
 * The push domain's oRPC surface.
 *
 * ── A CONTROLLER CONTAINS NO RULE ───────────────────────────────────────────
 * Each method binds a contract procedure, takes the actor from the context, and
 * delegates. Reading it tells you which procedures exist and what they call.
 *
 * ── WHY THE CONTRACT IS IMPORTED, NOT RE-DECLARED ───────────────────────────
 * `pushContract` is the SAME object the BFF composes, so the public URL cannot drift
 * from what this service serves.
 *
 * ── WHY EVERY PROCEDURE IS AUTHENTICATED ────────────────────────────────────
 * A subscription belongs to an account, and so do the VAPID keys it is delivered
 * with. There is no anonymous push operation: `getPublicKey` is scoped to the
 * CALLER's keypair, because a shared keypair would let any sender impersonate this
 * service to any subscriber.
 */
@Controller()
export class PushController {
    /** The VAPID public key this caller's browser should subscribe with. */
    @Implement(pushContract.getPublicKey)
    getPublicKey() {
        return procedure(pushContract.getPublicKey)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* () {
                const push = yield* PushService
                return yield* push.publicKey()
            })
    }

    /**
     * Register this caller's device.
     *
     * `userId` is NOT taken from the input: it comes from the authenticated actor,
     * because accepting it would let a caller register a device against somebody
     * else's account and receive their notifications.
     */
    @Implement(pushContract.subscribe)
    subscribe() {
        return procedure(pushContract.subscribe)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const push = yield* PushService
                return yield* push.subscribe(input)
            })
    }

    /** Remove this caller's device, by endpoint. */
    @Implement(pushContract.unsubscribe)
    unsubscribe() {
        return procedure(pushContract.unsubscribe)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const push = yield* PushService
                return yield* push.unsubscribe(input.endpoint)
            })
    }

    /** This caller's active devices. */
    @Implement(pushContract.getSubscriptions)
    getSubscriptions() {
        return procedure(pushContract.getSubscriptions)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* () {
                const push = yield* PushService
                const subscriptions = yield* push.list()
                return { subscriptions }
            })
    }

    /**
     * This caller's subscription statistics.
     *
     * SELF, not `push:stats`: the figures are counted per user (`countByUser`), so a
     * platform capability would 403 the only person the numbers describe — the settings
     * card would show no devices to anybody but a platform admin. The repository rows
     * carry more (keys, user agent) and are deliberately not forwarded, because key
     * material has no business in a stats response.
     */
    @Implement(pushContract.getStats)
    getStats() {
        return procedure(pushContract.getStats)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* () {
                const push = yield* PushService
                return yield* push.stats()
            })
    }

    /**
     * Send a test notification to the caller's devices and report what actually happened.
     *
     * ── WHY THIS IS A REAL SEND (`OBS-006`) ─────────────────────────────────
     * It used to return a fabricated "sent" count computed from the device rows. It
     * now goes through the same `sendToUsers` the notification consumer uses, so the
     * number the UI shows is the number of push services that accepted the message —
     * and with no VAPID keypair it says so instead of inventing a delivery.
     */
    @Implement(pushContract.sendTestNotification)
    sendTestNotification() {
        return procedure(pushContract.sendTestNotification)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const push = yield* PushService

                return yield* push.sendToUsers([context.auth.user.id], {
                    title: 'Test notification',
                    body: 'Push delivery from Deployer is working.',
                    url: '/dashboard/settings/notifications',
                })
            })
    }
}
