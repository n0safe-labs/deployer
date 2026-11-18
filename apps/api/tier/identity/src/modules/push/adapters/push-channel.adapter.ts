import { Effect } from 'effect'

import type {
    ChannelAdapter,
    DeliveryOutcome,
} from '@deployer/shared/core/modules/notifications/index'

import type { DeliveryReport } from '../domain/push.types'
import type { PushNotification, PushFailure } from '../services/push.service'

/**
 * Web push as a notification channel.
 *
 * The dispatcher is channel-neutral; this adapter is the only place that knows push
 * needs VAPID keys and device rows. Recipients come from the channel's `userIds`
 * config, so a push channel is explicit about whose devices it rings.
 *
 * A partial success is a FAILED delivery: the outbox must retry the accounts that did
 * not get it, and the delivery memo skips the ones that did only when the event as a
 * whole succeeded. `report.reason` explains "nothing to send" (no keypair, no device)
 * without pretending the transport broke.
 *
 * ── WHY "NOTHING TO SEND" IS TERMINAL ────────────────────────────────────────
 * `total === 0` means the transport was never reached: the account has no keypair, or
 * every device was already retired. A retry cannot change either, so the outcome is
 * marked `gone` and the dispatcher records it as failed WITHOUT re-queuing the event.
 * Otherwise a dead subscription would make every future notification retry forever.
 */
export function makePushChannelAdapter(push: {
    readonly sendToUsers: (
        userIds: readonly string[],
        notification: PushNotification
    ) => Effect.Effect<DeliveryReport, PushFailure>
}): ChannelAdapter {
    return {
        kind: 'push',
        send: (target, message): Effect.Effect<DeliveryOutcome> =>
            Effect.gen(function* () {
                if (target.userIds.length === 0)
                    return {
                        delivered: false,
                        error: 'push channel has no recipients',
                    } satisfies DeliveryOutcome

                const report = yield* push
                    .sendToUsers(target.userIds, {
                        title: message.title,
                        body: message.body,
                        ...(message.link === null ? {} : { url: message.link }),
                    })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.succeed({
                                success: 0,
                                failed: target.userIds.length,
                                // An unexpected failure (the store, not the push service) is
                                // retryable: reporting `total: 0` here would mark it `gone`
                                // and stop the outbox from ever trying again.
                                total: target.userIds.length,
                                configured: false,
                                reason:
                                    error instanceof Error
                                        ? error.message
                                        : 'push delivery failed',
                            })
                        )
                    )

                if (report.total > 0 && report.failed === 0)
                    return { delivered: true } satisfies DeliveryOutcome
                return {
                    delivered: false,
                    // Nothing was attempted, so nothing can be retried successfully: no
                    // keypair or no live device is permanent until the user re-subscribes.
                    ...(report.total === 0 ? { gone: true } : {}),
                    error:
                        report.reason ??
                        `${String(report.failed)} of ${String(report.total)} deliveries failed`,
                } satisfies DeliveryOutcome
            }),
    }
}
