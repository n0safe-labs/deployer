import { Context, Effect } from 'effect'
import { generateVAPIDKeys } from 'web-push'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import {
    PushSubscriptionNotFound,
    type PushInvalid,
} from '../domain/push.errors'
import { pushRules } from '../domain/push.rules'
import {
    PushRepository,
    type PushRepositoryShape,
} from '../repositories/push.repository'

import { rule } from './push.service.utils'
import {
    PushTransportError,
    WebPushTransport,
    type WebPushTransportShape,
} from './push.transport'

import type {
    PublicKey,
    DeliveryReport,
    PushStats,
    PushSubscription,
    SubscribeRequest,
    SubscribeResult,
} from '../domain/push.types'
import type { PushRepositoryFailure } from '../push.failures'
import type {
    StoredSubscription,
    VapidKeys,
} from '../repositories/push.repository.types'

/** What `recordDelivery` learns from the transport that actually sent. */
export type DeliveryOutcome = {
    readonly delivered: boolean
    readonly gone: boolean
}

/** The message a browser notification renders. Payload shape is the service worker's contract. */
export type PushNotification = {
    readonly title: string
    readonly body: string
    readonly url?: string
}

/** What a push use case can fail with: its own refusals, or the database. */
export type PushFailure =
    PushInvalid | PushSubscriptionNotFound | PushRepositoryFailure

/**
 * Methods about "my devices" read `CurrentActor` (left open as `Ambient`); the two that act for the
 * platform, not a user (`deliverableCount`, `recordDelivery`), need nothing from the request.
 */
export type PushServiceShape = {
    readonly publicKey: () => Effect.Effect<
        PublicKey,
        PushFailure,
        Ambient | PushRepository | DatabasePort
    >
    readonly subscribe: (
        request: SubscribeRequest
    ) => Effect.Effect<
        SubscribeResult,
        PushFailure,
        Ambient | PushRepository | DatabasePort
    >
    readonly unsubscribe: (
        endpoint: string
    ) => Effect.Effect<
        { readonly success: boolean },
        PushFailure,
        Ambient | PushRepository | DatabasePort
    >
    readonly list: () => Effect.Effect<
        PushSubscription[],
        PushFailure,
        Ambient | PushRepository | DatabasePort
    >
    /** DSAR admin read: one account's devices, safe fields only. */
    readonly dsarListForUser: (
        userId: string
    ) => Effect.Effect<PushSubscription[], PushFailure, DatabasePort>
    readonly stats: () => Effect.Effect<
        PushStats,
        PushFailure,
        Ambient | PushRepository | DatabasePort
    >
    readonly deliverableCount: () => Effect.Effect<
        number,
        PushFailure,
        PushRepository | DatabasePort
    >
    readonly recordDelivery: (
        id: string,
        outcome: DeliveryOutcome
    ) => Effect.Effect<void, PushFailure, PushRepository | DatabasePort>
    /**
     * Deliver a notification to every active device of the named accounts.
     *
     * This is the REAL transport (`OBS-008`): one bounded web-push request per
     * device, an outcome recorded for each, and a 404/410 retires the endpoint so the
     * next send does not waste a call on it. It is a platform action (the consumer
     * runs without a request), so it takes explicit user ids and reads no actor.
     */
    readonly sendToUsers: (
        userIds: readonly string[],
        notification: PushNotification
    ) => Effect.Effect<
        DeliveryReport,
        PushFailure,
        PushRepository | DatabasePort
    >
}

const actingUserId = Effect.gen(function* () {
    return actorFromCurrent(yield* CurrentActor).userId
})

/** The HTTP status a `WebPushError` carries; anything else is an unknown transport failure. */
const pushStatusCode = (error: unknown): number | undefined => {
    if (error === null || typeof error !== 'object') return undefined
    const status = (error as { statusCode?: unknown }).statusCode
    return typeof status === 'number' ? status : undefined
}

/**
 * What the push service said, in OUR words.
 *
 * A push service's error body is attacker-influenced read-back: an endpoint the caller
 * registered can make the platform copy an internal response into a report the caller
 * reads. The transport therefore returns only a status (and, for failures it created,
 * a safe sentence); the raw body is never surfaced.
 */
const pushFailureReason = (error: unknown): string => {
    if (error instanceof PushTransportError) return error.message
    const status = pushStatusCode(error)
    return status === undefined
        ? 'push delivery failed'
        : `push service answered ${String(status)}`
}

/**
 * The push domain's use cases, composed as Effects.
 *
 * Rules stay synchronous and are lifted with `rule`; database work is an Effect from the repository. Each refusal is a
 * tagged `DomainError` the boundary maps by kind; a repository failure is left unmapped on purpose.
 *
 * Not here: SQL (the repository), the HTTP shape (the controller), or the notification PAYLOAD — composing what a message
 * says is a caller's concern.
 *
 * The repository (and the web-push transport, which defaults to the real one) is a constructor argument, not something the
 * methods yield: the factory form this replaces settled it and the shape's channel says so, so yielding the tag would widen
 * every channel and ripple into every caller. The module wires it with `new PushService.live(repository)`.
 */
export class PushService extends Context.Service<
    PushService,
    PushServiceShape
>()('identity/PushService') {
    static readonly live = class PushServiceImpl implements PushServiceShape {
        private readonly subscriptions: PushRepositoryShape
        private readonly transport: WebPushTransportShape

        constructor(
            subscriptions: PushRepositoryShape,
            transport: WebPushTransportShape = new WebPushTransport.live()
        ) {
            this.subscriptions = subscriptions
            this.transport = transport
        }

        /**
         * The VAPID public key this user's browser should subscribe with, generating the keypair on first use.
         *
         * Lazy because a keypair is only needed once somebody subscribes: minting one at signup would put a row and a
         * keypair on every user for a feature most will not use.
         */
        private publicKeyEffect(): ReturnType<PushServiceShape['publicKey']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                const userId = yield* actingUserId
                const existing = yield* subscriptions.findVapidKeys(userId)
                if (existing !== null) return { publicKey: existing.publicKey }

                const generated = yield* rule(() => generateVAPIDKeys())
                const keys = yield* subscriptions.insertVapidKeys({
                    userId,
                    ...generated,
                    // The VAPID spec requires a contact so a push service can report a misbehaving sender. A `mailto:`
                    // with a local domain is deliberate: a valid, unique principal that leaks no real address.
                    subject: `mailto:user-${userId}@notifications.local`,
                })
                return { publicKey: keys.publicKey }
            })
        }

        publicKey(): ReturnType<PushServiceShape['publicKey']> {
            return this.publicKeyEffect()
        }

        /**
         * Register a device.
         *
         * The shapes are checked structurally (base64url, plausible length) rather than cryptographically: this guards
         * against a WRONG value, not a hostile one — the push service is the authority on whether a keypair works. A
         * malformed key would otherwise fail at DELIVERY time, days later, as an opaque 400.
         */
        subscribe(
            request: SubscribeRequest
        ): ReturnType<PushServiceShape['subscribe']> {
            const subscriptions = this.subscriptions
            const transport = this.transport
            const publicKey = () => this.publicKeyEffect()
            return Effect.gen(function* () {
                const userId = yield* actingUserId

                yield* rule(() => {
                    pushRules.assertUsableEndpoint(request.endpoint)
                    pushRules.assertUsableKey(request.keys.p256dh, 'p256dh', 60)
                    pushRules.assertUsableKey(request.keys.auth, 'auth', 12)
                })
                // The endpoint is where the platform POSTs later: resolve it now, and
                // refuse one that points at our own network before it becomes a row.
                yield* transport.validate(request.endpoint)

                // A subscription with no keypair cannot be delivered to, so storing one first would create a row that looks
                // live and silently cannot be used.
                yield* publicKey()

                const stored = yield* subscriptions.upsert({
                    userId,
                    endpoint: request.endpoint,
                    p256dh: request.keys.p256dh,
                    auth: request.keys.auth,
                    deviceName: request.deviceName,
                    userAgent: request.userAgent,
                })

                return {
                    id: stored.id,
                    deviceName: stored.deviceName,
                    createdAt: stored.createdAt,
                }
            })
        }

        /**
         * Remove a device.
         *
         * The lookup and the delete are both keyed on the actor: checking in one then deleting in the other would leave a
         * window where a re-owned endpoint is deleted by the previous holder, so the repository's delete carries the
         * `userId` too.
         *
         * "Not yours" and "not found" return the SAME error, because distinguishing them would confirm that an endpoint
         * belongs to somebody else.
         */
        unsubscribe(
            endpoint: string
        ): ReturnType<PushServiceShape['unsubscribe']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                const userId = yield* actingUserId

                const existing = yield* subscriptions.findByEndpoint(endpoint)
                if (existing?.userId !== userId) {
                    return yield* new PushSubscriptionNotFound({ endpoint })
                }

                const deleted = yield* subscriptions.deleteByEndpointForUser(
                    userId,
                    endpoint
                )
                if (!deleted)
                    return yield* new PushSubscriptionNotFound({ endpoint })
                return { success: true }
            })
        }

        /** This user's devices — active only, because a retired endpoint is not deliverable. */
        list(): ReturnType<PushServiceShape['list']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                const userId = yield* actingUserId
                return yield* subscriptions.listByUser(userId, true)
            })
        }

        dsarListForUser(
            userId: string
        ): ReturnType<PushServiceShape['dsarListForUser']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                const rows = yield* subscriptions.listByUser(userId, false)
                // Never include p256dh/auth: they are delivery keys, not export data.
                return rows.map((row) => ({
                    id: row.id,
                    endpoint: row.endpoint,
                    deviceName: row.deviceName,
                    userAgent: row.userAgent,
                    isActive: row.isActive,
                    createdAt: row.createdAt,
                    lastUsedAt: row.lastUsedAt,
                }))
            })
        }

        /**
         * This user's subscription statistics.
         *
         * Each figure is asked of the database for exactly the set it describes: `total` counts every row while `devices`
         * lists only active ones, so deriving the total from the list would report a number that disagrees with the table.
         */
        stats(): ReturnType<PushServiceShape['stats']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                const userId = yield* actingUserId

                const total = yield* subscriptions.countByUser(userId, false)
                const active = yield* subscriptions.countByUser(userId, true)
                const rows = yield* subscriptions.listByUser(userId, true)

                return {
                    totalSubscriptions: total,
                    activeSubscriptions: active,
                    // `lastUsedAt ?? createdAt` rather than a null: the contract declares a required date, and "never
                    // used" means "not used since registration". `now()` would make an unused device look like the most
                    // recent one.
                    devices: rows.map((row) => ({
                        deviceName: row.deviceName ?? 'Unknown Device',
                        lastUsed: row.lastUsedAt ?? row.createdAt,
                    })),
                }
            })
        }

        /**
         * How many subscriptions could actually receive a notification right now.
         *
         * Activity is necessary and not sufficient: a subscription belonging to a banned account must not be delivered
         * to, and a ban does not flip the device rows.
         */
        deliverableCount(): ReturnType<PushServiceShape['deliverableCount']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                return yield* subscriptions.countDeliverable()
            })
        }

        /**
         * Deliver to every active device of the given accounts, recording each attempt.
         *
         * ── WHY A FAILED ENDPOINT IS RETIRED HERE ───────────────────────────────
         * A push service answers 404/410 only when the subscription is permanently gone
         * (the browser was uninstalled, the keys rotated). Keeping the row would make
         * every future send pay for a call that can never succeed, so the outcome is
         * persisted rather than just counted.
         */
        sendToUsers(
            userIds: readonly string[],
            notification: PushNotification
        ): ReturnType<PushServiceShape['sendToUsers']> {
            const subscriptions = this.subscriptions
            const transport = this.transport
            return Effect.gen(function* () {
                let configured = false
                const targets: {
                    device: StoredSubscription
                    vapid: VapidKeys
                }[] = []

                for (const userId of userIds) {
                    const vapid = yield* subscriptions.findVapidKeys(userId)
                    // No keypair means this account never subscribed a device: nothing to
                    // send, and NOT a transport failure the caller should retry.
                    if (vapid === null) continue
                    configured = true

                    const devices = yield* subscriptions.listByUser(
                        userId,
                        true
                    )
                    for (const device of devices)
                        targets.push({ device, vapid })
                }

                // Same bounded concurrency as the dispatcher's channel fan-out: one
                // wedged push endpoint cannot hold every other device behind it.
                const outcomes = yield* Effect.forEach(
                    targets,
                    (target) =>
                        Effect.gen(function* () {
                            const attempt = yield* Effect.match(
                                transport.send({
                                    endpoint: target.device.endpoint,
                                    keys: {
                                        p256dh: target.device.p256dh,
                                        auth: target.device.auth,
                                    },
                                    payload: JSON.stringify(notification),
                                    vapid: {
                                        subject: target.vapid.subject,
                                        publicKey: target.vapid.publicKey,
                                        privateKey: target.vapid.privateKey,
                                    },
                                }),
                                {
                                    onFailure: (cause) => ({
                                        ok: false as const,
                                        cause,
                                    }),
                                    onSuccess: () => ({ ok: true as const }),
                                }
                            )

                            if (attempt.ok) {
                                yield* subscriptions.markUsed(target.device.id)
                                return { success: 1, failed: 0 } as const
                            }
                            const status = pushStatusCode(attempt.cause)
                            if (status === 404 || status === 410)
                                yield* subscriptions.deactivate(
                                    target.device.id
                                )
                            return {
                                success: 0,
                                failed: 1,
                                reason: pushFailureReason(attempt.cause),
                            } as const
                        }),
                    { concurrency: 4 }
                )

                let success = 0
                let failed = 0
                let firstFailure: string | undefined
                for (const outcome of outcomes) {
                    success += outcome.success
                    failed += outcome.failed
                    if ('reason' in outcome) firstFailure ??= outcome.reason
                }

                const total = targets.length
                const reason =
                    total > 0
                        ? firstFailure
                        : configured
                          ? 'no active subscriptions'
                          : 'no VAPID keypair for the recipient'
                return {
                    success,
                    failed,
                    total,
                    configured,
                    ...(reason === undefined ? {} : { reason }),
                }
            })
        }

        /**
         * Record the outcome of a delivery the transport layer already performed.
         *
         * Speaking web-push means holding a VAPID keypair per user and interpreting the push service's status codes.
         * Keeping the OUTCOME here means the one piece of knowledge that must persist (a retired endpoint) is recorded
         * authoritatively.
         */
        recordDelivery(
            id: string,
            outcome: DeliveryOutcome
        ): ReturnType<PushServiceShape['recordDelivery']> {
            const subscriptions = this.subscriptions
            return Effect.gen(function* () {
                if (outcome.delivered) {
                    yield* subscriptions.markUsed(id)
                    return
                }
                if (outcome.gone) {
                    yield* subscriptions.deactivate(id)
                }
            })
        }
    }
}
