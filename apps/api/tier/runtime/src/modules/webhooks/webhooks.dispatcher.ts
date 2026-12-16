import { randomUUID } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { WebhookTestResult } from '@deployer/runtime-contracts/modules/webhooks'

import { WebhookNotFoundError } from './webhooks.errors'
import {
    buildWebhookDeliveryPayload,
    webhookEventTypesFor,
    webhookEventScope,
    webhookSubscriptionMatchesScope,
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
        event: CoreDomainEventEnvelope,
        signal?: AbortSignal
    ) => Promise<void>
    /** Process every due delivery now. Tests and shutdown use this; the loop calls it too. */
    readonly flush: (signal?: AbortSignal) => Promise<void>
    /** Send one synthetic event through the real signing/transport path. */
    readonly test: (subscriptionId: string) => Promise<WebhookTestResult>
    /**
     * Re-send one recorded delivery as a NEW row: fresh event id, the stored
     * redacted payload and the subscription's current signing/retry policy.
     * The original delivery and its attempts are never modified.
     */
    readonly redeliver: (deliveryId: string) => Promise<WebhookDeliveryRecord>
}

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

        async record(
            event: CoreDomainEventEnvelope,
            signal?: AbortSignal
        ): Promise<void> {
            signal?.throwIfAborted()
            const eventTypes = webhookEventTypesFor(event)
            if (eventTypes.length === 0) return
            const subscriptions = await this.store.list()
            const scope = webhookEventScope(event)
            const matched = subscriptions.filter(
                (subscription) =>
                    subscription.enabled &&
                    subscription.active &&
                    webhookSubscriptionMatchesScope(subscription, scope) &&
                    subscription.eventTypes.some((type) =>
                        eventTypes.some((candidate) => candidate === type)
                    )
            )
            if (matched.length === 0) return
            const now = new Date(this.now())
            const occurredAt = Number.isNaN(Date.parse(event.occurredAt))
                ? now
                : new Date(event.occurredAt)
            const payload = buildWebhookDeliveryPayload(event)
            const normalized = eventTypes[0] ?? event.eventType
            // The Drizzle/pg store has no per-query AbortSignal: this guard stops
            // a subsequent `createDelivery` from starting after interruption; a
            // write already in flight cannot be cancelled.
            for (const subscription of matched) {
                signal?.throwIfAborted()
                // Name the type the subscriber actually selected: a hook that
                // asked for every status change keeps the raw type, one that
                // asked for `deployment.failed` sees that alias in the body.
                const deliveryType = subscription.eventTypes.includes(
                    normalized
                )
                    ? normalized
                    : event.eventType
                await this.store.createDelivery({
                    subscriptionId: subscription.id,
                    eventId: event.eventId,
                    eventType: deliveryType,
                    maxAttempts: subscription.retry.maxAttempts,
                    payload,
                    occurredAt,
                    nextAttemptAt: now,
                })
            }
        }

        async flush(signal?: AbortSignal): Promise<void> {
            signal?.throwIfAborted()
            const now = new Date(this.now())
            const staleBefore = new Date(now.getTime() - this.leaseMs)
            const claimed = await this.store.claimDue(
                now,
                this.batchSize,
                staleBefore
            )
            for (const delivery of claimed) {
                signal?.throwIfAborted()
                await this.deliver(delivery, signal)
            }
        }

        async test(subscriptionId: string): Promise<WebhookTestResult> {
            const subscription = await this.store.findById(subscriptionId)
            if (subscription === null)
                throw new WebhookNotFoundError(subscriptionId)

            const now = new Date(this.now())
            const eventId = randomUUID()
            const { id } = await this.store.createDelivery({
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
            const delivery = await this.store.findDelivery(id)
            if (delivery === null)
                throw new Error(`Webhook test delivery '${id}' disappeared`)

            const startedAt = new Date(this.now())
            // Lease the row before sending: the background loop must not claim
            // the same manual test between the insert and the attempt.
            await this.store.updateDelivery(id, {
                status: 'delivering',
                lockedAt: startedAt,
            })
            const result = await this.sender.send(subscription, delivery, 1)
            const finishedAt = new Date(this.now())
            await this.store.insertAttempt({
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
            await this.store.updateDelivery(id, {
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
        }

        async redeliver(deliveryId: string): Promise<WebhookDeliveryRecord> {
            const original = await this.store.findDelivery(deliveryId)
            if (original === null) throw new WebhookNotFoundError(deliveryId)
            const subscription = await this.store.findById(
                original.subscriptionId
            )
            if (subscription === null)
                throw new WebhookNotFoundError(original.subscriptionId)

            const now = new Date(this.now())
            const eventId = randomUUID()
            const { id } = await this.store.createDelivery({
                subscriptionId: original.subscriptionId,
                eventId,
                eventType: original.eventType,
                maxAttempts: subscription.retry.maxAttempts,
                payload: original.payload,
                occurredAt: now,
                nextAttemptAt: now,
            })
            const created = await this.store.findDelivery(id)
            if (created === null)
                throw new Error(`Webhook redelivery '${id}' disappeared`)

            // Lease the new row before sending so the background loop cannot
            // claim and send it concurrently with this request.
            await this.store.updateDelivery(id, {
                status: 'delivering',
                lockedAt: now,
            })
            await this.deliver(created, undefined)
            const updated = await this.store.findDelivery(id)
            if (updated === null)
                throw new Error(`Webhook redelivery '${id}' disappeared`)
            return updated
        }

        // The runner owns the fiber and interrupts it at shutdown.
        run(): Effect.Effect<void> {
            const { pollMs } = this
            return Effect.forever(
                Effect.sleep(pollMs).pipe(
                    Effect.andThen(
                        Effect.tryPromise({
                            try: (signal) => this.flush(signal),
                            catch: (error) => error,
                        }).pipe(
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

        private async deliver(
            delivery: WebhookDeliveryRecord,
            signal?: AbortSignal
        ): Promise<void> {
            // The Drizzle/pg ledger writes below cannot be cancelled per query;
            // these guards keep a new write from starting after interruption.
            signal?.throwIfAborted()
            const subscription = await this.store.findById(
                delivery.subscriptionId
            )
            if (subscription === null) {
                signal?.throwIfAborted()
                await this.store.updateDelivery(delivery.id, {
                    status: 'dead-letter',
                    lastError: 'Subscription no longer exists',
                    lockedAt: null,
                    completedAt: new Date(this.now()),
                })
                return
            }
            if (!subscription.enabled || !subscription.active) {
                signal?.throwIfAborted()
                await this.store.updateDelivery(delivery.id, {
                    status: 'dead-letter',
                    lastError: 'Subscription is disabled',
                    lockedAt: null,
                    completedAt: new Date(this.now()),
                })
                return
            }

            const attempt = delivery.attempts + 1
            const startedAt = new Date(this.now())
            let result: WebhookSenderResult
            try {
                result = await this.sender.send(
                    subscription,
                    delivery,
                    attempt,
                    signal
                )
            } catch (error) {
                result = {
                    delivered: false,
                    statusCode: null,
                    error: redactWebhookError(
                        error instanceof Error
                            ? error.message
                            : 'Delivery failed'
                    ),
                    requestBody: '',
                    responseBody: null,
                    redirects: 0,
                }
            }
            const finishedAt = new Date(this.now())

            // An aborted send returns a failure value from the sender; stop before
            // recording a ledger row for a delivery the fiber no longer owns.
            signal?.throwIfAborted()
            await this.store.insertAttempt({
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
                signal?.throwIfAborted()
                await this.store.updateDelivery(delivery.id, {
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
            signal?.throwIfAborted()
            await this.store.updateDelivery(delivery.id, {
                status: deadLetter ? 'dead-letter' : 'retrying',
                attempts: attempt,
                lastStatusCode: result.statusCode,
                lastError: result.error,
                nextAttemptAt: deadLetter
                    ? (delivery.nextAttemptAt ?? undefined)
                    : new Date(
                          finishedAt.getTime() +
                              webhookBackoffMs(subscription.retry, attempt)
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
