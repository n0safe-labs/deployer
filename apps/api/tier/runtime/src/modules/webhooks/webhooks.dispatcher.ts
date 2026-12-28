import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { WebhookTestResult } from '@deployer/runtime-contracts/modules/webhooks'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { WebhookNotFoundError } from './webhooks.errors'
import {
    buildWebhookDeliveryPayload,
    webhookEventTypesFor,
} from './webhooks.events'
import { redactWebhookError } from './webhooks.redaction'
import { webhookBackoffMs } from './webhooks.rules'
import { WebhookSender } from './webhooks.sender'

import type { WebhookStoreShape } from './webhooks.repository'
import type {
    WebhookDeliveryRecord,
    WebhookSenderResult,
    WebhookSubscription,
} from './webhooks.types'

const DEFAULT_POLL_MS = 1000
const DEFAULT_LEASE_MS = 60_000
const DEFAULT_BATCH_SIZE = 20

export type WebhookSenderShape = {
    readonly send: (
        subscription: WebhookSubscription,
        delivery: WebhookDeliveryRecord,
        attempt: number,
        signal?: AbortSignal
    ) => Promise<WebhookSenderResult>
}

export type WebhookDispatcherDeps = {
    readonly sender?: WebhookSenderShape
    readonly now?: () => number
    readonly pollMs?: number
    readonly leaseMs?: number
    readonly batchSize?: number
    readonly warn?: (message: string) => void
}

export type WebhookDispatcherShape = ServiceLifecycleShape & {
    /** Consumer entry point: persist one delivery per matching subscription. Never sends. */
    readonly record: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<void, StorageFailure>
    /** Process every due delivery now. Tests and shutdown use this; the loop calls it too. */
    readonly flush: () => Effect.Effect<void, StorageFailure>
    /** Send one synthetic event through the real signing/transport path. */
    readonly test: (
        subscriptionId: string
    ) => Effect.Effect<
        WebhookTestResult,
        StorageFailure | WebhookNotFoundError | Error
    >
    /**
     * Re-send one recorded delivery as a NEW row: fresh event id, the stored
     * redacted payload and the subscription's current signing/retry policy.
     * The original delivery and its attempts are never modified.
     */
    readonly redeliver: (
        deliveryId: string
    ) => Effect.Effect<
        WebhookDeliveryRecord,
        StorageFailure | WebhookNotFoundError | Error
    >
}

/** Wrapped sender rejections keep their message; the dispatcher records a failure value. */
const toError = (cause: unknown): Error =>
    cause instanceof Error ? cause : new Error(String(cause))

/**
 * The outbound-webhook engine.
 *
 * ── WHERE IT SITS ──────────────────────────────────────────────────────────
 * `record` is registered as an `EventConsumerRegistry` consumer. It only maps
 * the envelope to matching subscriptions and writes `(subscription, event)`
 * delivery rows; it never performs HTTP, so a slow target cannot hold the
 * outbox dispatcher. The unique `(subscription_id, event_id)` index makes the
 * outbox's at-least-once retry idempotent.
 *
 * ── RETRY / DEAD-LETTER ────────────────────────────────────────────────────
 * `flush` claims due rows under a lease, sends one attempt, writes ONE ledger
 * row per attempt, then either completes the delivery or schedules the next
 * attempt with bounded exponential backoff. After `maxAttempts` the delivery is
 * dead-lettered and no further attempt is scheduled.
 */
export class WebhookDispatcher extends Context.Service<
    WebhookDispatcher,
    WebhookDispatcherShape
>()('runtime/WebhookDispatcher') {
    static readonly live = class WebhookDispatcherImpl implements WebhookDispatcherShape {
        private readonly sender: WebhookSenderShape
        private readonly now: () => number
        private readonly pollMs: number
        private readonly leaseMs: number
        private readonly batchSize: number
        private readonly logger = new Logger('WebhookDispatcher')
        private readonly warn: (message: string) => void

        constructor(
            private readonly store: WebhookStoreShape,
            deps: WebhookDispatcherDeps = {}
        ) {
            this.sender = deps.sender ?? new WebhookSender.live()
            this.now = deps.now ?? Date.now
            this.pollMs = deps.pollMs ?? DEFAULT_POLL_MS
            this.leaseMs = deps.leaseMs ?? DEFAULT_LEASE_MS
            this.batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE
            this.warn =
                deps.warn ??
                ((message) => {
                    this.logger.warn(message)
                })
        }

        record(
            event: CoreDomainEventEnvelope
        ): ReturnType<WebhookDispatcherShape['record']> {
            return Effect.gen({ self: this }, function* () {
                const eventTypes = webhookEventTypesFor(event)
                if (eventTypes.length === 0) return
                const subscriptions = yield* this.store.list()
                const matched = subscriptions.filter(
                    (subscription) =>
                        subscription.enabled &&
                        subscription.active &&
                        subscription.eventTypes.some((type) =>
                            eventTypes.some((candidate) => candidate === type)
                        )
                )
                if (matched.length === 0) return
                const now = new Date(this.now())
                const occurredAt = Number.isNaN(
                    Date.parse(event.occurredAt)
                )
                    ? now
                    : new Date(event.occurredAt)
                const payload = buildWebhookDeliveryPayload(event)
                const normalized = eventTypes[0] ?? event.eventType
                for (const subscription of matched) {
                    // Name the type the subscriber actually selected: a hook that
                    // asked for every status change keeps the raw type, one that
                    // asked for `deployment.failed` sees that alias in the body.
                    const deliveryType = subscription.eventTypes.includes(
                        normalized
                    )
                        ? normalized
                        : event.eventType
                    yield* this.store.createDelivery({
                        subscriptionId: subscription.id,
                        eventId: event.eventId,
                        eventType: deliveryType,
                        maxAttempts: subscription.retry.maxAttempts,
                        payload,
                        occurredAt,
                        nextAttemptAt: now,
                    })
                }
            })
        }

        flush(): ReturnType<WebhookDispatcherShape['flush']> {
            return Effect.gen({ self: this }, function* () {
                const now = new Date(this.now())
                const staleBefore = new Date(now.getTime() - this.leaseMs)
                const claimed = yield* this.store.claimDue(
                    now,
                    this.batchSize,
                    staleBefore
                )
                for (const delivery of claimed) {
                    yield* this.deliver(delivery)
                }
            })
        }

        test(
            subscriptionId: string
        ): ReturnType<WebhookDispatcherShape['test']> {
            return Effect.gen({ self: this }, function* () {
                const subscription = yield* this.store.findById(
                    subscriptionId
                )
                if (subscription === null) {
                    return yield* Effect.fail(
                        new WebhookNotFoundError(subscriptionId)
                    )
                }

                const now = new Date(this.now())
                const eventId = randomUUID()
                const { id } = yield* this.store.createDelivery({
                    subscriptionId,
                    eventId,
                    eventType: 'webhook.test',
                    maxAttempts: 1,
                    payload: {
                        aggregateType: 'webhook',
                        aggregateId: subscriptionId,
                        data: {
                            message:
                                'Synthetic test event from the Deployer webhook settings',
                            subscriptionId,
                        },
                    },
                    occurredAt: now,
                    nextAttemptAt: now,
                })
                const delivery = yield* this.store.findDelivery(id)
                if (delivery === null)
                    throw new Error(
                        `Webhook test delivery '${id}' disappeared`
                    )

                const startedAt = new Date(this.now())
                // Lease the row before sending: the background loop must not claim
                // the same manual test between the insert and the attempt.
                yield* this.store.updateDelivery(id, {
                    status: 'delivering',
                    lockedAt: startedAt,
                })
                const result = yield* Effect.tryPromise({
                    try: (signal) =>
                        this.sender.send(
                            subscription,
                            delivery,
                            1,
                            signal
                        ),
                    catch: toError,
                })
                const finishedAt = new Date(this.now())
                yield* this.store.insertAttempt({
                    deliveryId: id,
                    attempt: 1,
                    status: result.delivered ? 'delivered' : 'failed',
                    statusCode: result.statusCode,
                    error: result.error,
                    requestPayload: parseBody(result.requestBody),
                    responseBody: result.responseBody,
                    startedAt,
                    finishedAt,
                })
                yield* this.store.updateDelivery(id, {
                    status: result.delivered ? 'delivered' : 'failed',
                    attempts: 1,
                    lastStatusCode: result.statusCode,
                    lastError: result.error,
                    lockedAt: null,
                    completedAt: finishedAt,
                })
                return {
                    delivered: result.delivered,
                    statusCode: result.statusCode,
                    error: result.error,
                    eventId,
                    at: finishedAt.toISOString(),
                }
            })
        }

        redeliver(
            deliveryId: string
        ): ReturnType<WebhookDispatcherShape['redeliver']> {
            return Effect.gen({ self: this }, function* () {
                const original = yield* this.store.findDelivery(deliveryId)
                if (original === null)
                    return yield* Effect.fail(
                        new WebhookNotFoundError(deliveryId)
                    )
                const subscription = yield* this.store.findById(
                    original.subscriptionId
                )
                if (subscription === null)
                    return yield* Effect.fail(
                        new WebhookNotFoundError(original.subscriptionId)
                    )

                const now = new Date(this.now())
                const eventId = randomUUID()
                const { id } = yield* this.store.createDelivery({
                    subscriptionId: original.subscriptionId,
                    eventId,
                    eventType: original.eventType,
                    maxAttempts: subscription.retry.maxAttempts,
                    payload: original.payload,
                    occurredAt: now,
                    nextAttemptAt: now,
                })
                const created = yield* this.store.findDelivery(id)
                if (created === null)
                    throw new Error(`Webhook redelivery '${id}' disappeared`)

                // Lease the new row before sending so the background loop cannot
                // claim and send it concurrently with this request.
                yield* this.store.updateDelivery(id, {
                    status: 'delivering',
                    lockedAt: now,
                })
                yield* this.deliver(created)
                const updated = yield* this.store.findDelivery(id)
                if (updated === null)
                    throw new Error(`Webhook redelivery '${id}' disappeared`)
                return updated
            })
        }

        // The runner owns the fiber and interrupts it at shutdown.
        run(): Effect.Effect<void> {
            const { pollMs } = this
            return Effect.forever(
                Effect.sleep(pollMs).pipe(
                    Effect.andThen(
                        this.flush().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Webhook dispatcher tick failed: ${String(cause)}`
                                )
                            )
                        )
                    )
                )
            )
        }

        private deliver(
            delivery: WebhookDeliveryRecord
        ): Effect.Effect<void, StorageFailure> {
            return Effect.gen({ self: this }, function* () {
                const subscription = yield* this.store.findById(
                    delivery.subscriptionId
                )
                if (subscription === null) {
                    yield* this.store.updateDelivery(delivery.id, {
                        status: 'dead-letter',
                        lastError: 'Subscription no longer exists',
                        lockedAt: null,
                        completedAt: new Date(this.now()),
                    })
                    return
                }
                if (!subscription.enabled || !subscription.active) {
                    yield* this.store.updateDelivery(delivery.id, {
                        status: 'dead-letter',
                        lastError: 'Subscription is disabled',
                        lockedAt: null,
                        completedAt: new Date(this.now()),
                    })
                    return
                }

                const attempt = delivery.attempts + 1
                const startedAt = new Date(this.now())
                const result: WebhookSenderResult = yield* Effect.tryPromise({
                    try: (signal) =>
                        this.sender.send(
                            subscription,
                            delivery,
                            attempt,
                            signal
                        ),
                    catch: (error) =>
                        redactWebhookError(
                            error instanceof Error
                                ? error.message
                                : 'Delivery failed'
                        ),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.succeed({
                            delivered: false,
                            statusCode: null,
                            error,
                            requestBody: '',
                            responseBody: null,
                            redirects: 0,
                        })
                    )
                )
                const finishedAt = new Date(this.now())

                yield* this.store.insertAttempt({
                    deliveryId: delivery.id,
                    attempt,
                    status: result.delivered ? 'delivered' : 'failed',
                    statusCode: result.statusCode,
                    error: result.error,
                    requestPayload:
                        result.requestBody === ''
                            ? delivery.payload
                            : parseBody(result.requestBody),
                    responseBody: result.responseBody,
                    startedAt,
                    finishedAt,
                })

                if (result.delivered) {
                    yield* this.store.updateDelivery(delivery.id, {
                        status: 'delivered',
                        attempts: attempt,
                        lastStatusCode: result.statusCode,
                        lastError: null,
                        lockedAt: null,
                        completedAt: finishedAt,
                    })
                    return
                }

                const deadLetter = attempt >= delivery.maxAttempts
                yield* this.store.updateDelivery(delivery.id, {
                    status: deadLetter ? 'dead-letter' : 'retrying',
                    attempts: attempt,
                    lastStatusCode: result.statusCode,
                    lastError: result.error,
                    nextAttemptAt: deadLetter
                        ? (delivery.nextAttemptAt ?? undefined)
                        : new Date(
                              finishedAt.getTime() +
                                  webhookBackoffMs(
                                      subscription.retry,
                                      attempt
                                  )
                          ),
                    lockedAt: null,
                    completedAt: deadLetter ? finishedAt : null,
                })
                if (deadLetter) {
                    this.warn(
                        `Webhook '${subscription.name}' dead-lettered event '${delivery.eventId}' after ${String(
                            attempt
                        )} attempt(s)`
                    )
                }
            })
        }
    }
}

const parseBody = (body: string): unknown => {
    try {
        return JSON.parse(body) as unknown
    } catch {
        return body
    }
}
