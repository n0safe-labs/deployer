import { randomUUID } from 'node:crypto'

import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import {
    RuntimeAppWebhooksRepository,
    recordWebhookAudit,
    type RuntimeAppWebhookDeliveryPatch,
    type RuntimeAppWebhookDeliveryRecord,
    type RuntimeAppWebhookSubscriptionView,
    type RuntimeAppWebhooksRepositoryShape,
} from './runtime-app.webhooks.repository'
import {
    RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_DELIVERY_MANUAL_PATH,
    RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
    RUNTIME_APP_WEBHOOK_SSRF_CODE,
    RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
    RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
    buildOutboundWebhookHeaders,
    canonicalWebhookJson,
    computeWebhookBackoffMs,
    eventMatchesFilters,
    redactWebhookPayloadSnapshot,
    sanitizeWebhookError,
    validateWebhookUrl,
} from './runtime-app.webhooks.rules'

// ─── outbound transport port + live HTTP/SSRF implementation ────────────────

export type WebhookOutboundTransportRefusalCode =
    'webhook_delivery_unavailable' | 'ssrf_blocked'

export type WebhookOutboundTransportRefusal = {
    readonly code: WebhookOutboundTransportRefusalCode
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
}

export type WebhookOutboundTransportInput = {
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: Buffer
    readonly timeoutMs: number
}

export type WebhookOutboundTransportResult =
    | {
          readonly ok: true
          readonly statusCode: number
          readonly durationMs: number
      }
    | {
          readonly ok: false
          readonly refusal: WebhookOutboundTransportRefusal
          readonly statusCode?: number
          readonly durationMs: number
      }

export type WebhookOutboundTransportShape = {
    readonly send: (
        input: WebhookOutboundTransportInput
    ) => Promise<WebhookOutboundTransportResult>
}

export type WebhookOutboundTransportOptions = {
    readonly fetchImpl?: typeof fetch
    readonly resolve?: TargetGuardOptions['resolve']
    readonly now?: () => number
}

function deliveryUnavailable(
    message: string,
    durationMs: number
): WebhookOutboundTransportResult {
    return {
        ok: false,
        refusal: {
            code: RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
            dependency: RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
            manualPath: RUNTIME_APP_WEBHOOK_DELIVERY_MANUAL_PATH,
            message: sanitizeWebhookError(message, 300),
        },
        durationMs,
    }
}

export class WebhookOutboundTransportLive implements WebhookOutboundTransportShape {
    private readonly fetchImpl: typeof fetch
    private readonly resolve: TargetGuardOptions['resolve'] | undefined
    private readonly now: () => number

    constructor(options: WebhookOutboundTransportOptions = {}) {
        this.fetchImpl = options.fetchImpl ?? fetch
        this.resolve = options.resolve
        this.now = options.now ?? (() => Date.now())
    }

    async send(
        input: WebhookOutboundTransportInput
    ): Promise<WebhookOutboundTransportResult> {
        const startedAt = this.now()
        const validated = await validateWebhookUrl(input.url, {
            ...(this.resolve === undefined ? {} : { resolve: this.resolve }),
        })
        if (!validated.ok) {
            const durationMs = Math.max(0, this.now() - startedAt)
            if (validated.reason === 'ssrf_blocked') {
                return {
                    ok: false,
                    refusal: {
                        code: RUNTIME_APP_WEBHOOK_SSRF_CODE,
                        dependency: RUNTIME_APP_WEBHOOK_SSRF_DEPENDENCY,
                        manualPath: RUNTIME_APP_WEBHOOK_SSRF_MANUAL_PATH,
                        message: sanitizeWebhookError(validated.message, 300),
                    },
                    durationMs,
                }
            }
            return deliveryUnavailable(validated.message, durationMs)
        }
        const timeoutMs = Math.max(
            1,
            Math.min(60_000, Math.floor(input.timeoutMs || 1))
        )
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await this.fetchImpl(validated.url, {
                method: 'POST',
                headers: input.headers as Record<string, string>,
                body: input.body,
                signal: controller.signal,
                redirect: 'manual',
            })
            try {
                await response.body?.cancel()
            } catch {
                // response body is never used; ignore cancel failures
            }
            const durationMs = Math.max(0, this.now() - startedAt)
            if (
                !Number.isInteger(response.status) ||
                response.status < 100 ||
                response.status > 599
            ) {
                return deliveryUnavailable(
                    'Webhook endpoint returned an invalid HTTP status',
                    durationMs
                )
            }
            return {
                ok: true,
                statusCode: response.status,
                durationMs,
            }
        } catch (cause) {
            const durationMs = Math.max(0, this.now() - startedAt)
            if (
                controller.signal.aborted ||
                (cause instanceof Error && cause.name === 'AbortError')
            ) {
                return deliveryUnavailable(
                    'Outbound webhook delivery timed out',
                    durationMs
                )
            }
            return deliveryUnavailable(
                `Outbound webhook request failed: ${sanitizeWebhookError(cause, 200)}`,
                durationMs
            )
        } finally {
            clearTimeout(timer)
        }
    }
}

export class WebhookOutboundTransport extends Context.Service<
    WebhookOutboundTransport,
    WebhookOutboundTransportShape
>()('runtime/WebhookOutboundTransport') {
    static readonly live = WebhookOutboundTransportLive
}

export type WebhookOutboundTransportPortShape = WebhookOutboundTransportShape
export const WebhookOutboundTransportPort = WebhookOutboundTransport

export function liveWebhookOutboundTransport(
    options: WebhookOutboundTransportOptions = {}
): WebhookOutboundTransportShape {
    return new WebhookOutboundTransportLive(options)
}

// ─── worker config ──────────────────────────────────────────────────────────

export const RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS = {
    intervalMs: 5_000,
    batchSize: 20,
    batchSizeMax: 100,
    leaseMs: 30_000,
    timeoutMs: 10_000,
} as const

export type RuntimeAppWebhookWorkerConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchSize: number
    readonly leaseMs: number
    readonly timeoutMs: number
}

function trimmed(value: string | undefined): string | undefined {
    if (typeof value !== 'string') return undefined
    const result = value.trim()
    return result.length > 0 ? result : undefined
}

function boundedPositiveInt(
    value: string | undefined,
    fallback: number,
    min: number,
    max: number
): number {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    if (!Number.isSafeInteger(parsed) || parsed < min) return fallback
    return Math.min(parsed, max)
}

export function resolveRuntimeAppWebhookWorkerConfig(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- worker environment read, not a build input
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppWebhookWorkerConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_WEBHOOK_DELIVERY_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: boundedPositiveInt(
            env.RUNTIME_APP_WEBHOOK_DELIVERY_INTERVAL_MS,
            RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.intervalMs,
            1,
            3_600_000
        ),
        batchSize: boundedPositiveInt(
            env.RUNTIME_APP_WEBHOOK_DELIVERY_BATCH_SIZE,
            RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.batchSize,
            1,
            RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.batchSizeMax
        ),
        leaseMs: boundedPositiveInt(
            env.RUNTIME_APP_WEBHOOK_DELIVERY_LEASE_MS,
            RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.leaseMs,
            100,
            3_600_000
        ),
        timeoutMs: boundedPositiveInt(
            env.RUNTIME_APP_WEBHOOK_DELIVERY_TIMEOUT_MS,
            RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.timeoutMs,
            100,
            60_000
        ),
    }
}

// ─── worker ─────────────────────────────────────────────────────────────────

export type RuntimeAppWebhookWorkerRequirements =
    RuntimeAppWebhooksRepository | WebhookOutboundTransport

export type RuntimeAppWebhookWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly config?: Partial<RuntimeAppWebhookWorkerConfig>
    readonly now?: () => Date
    readonly workerId?: string
}

export type RuntimeAppWebhookOutcome = {
    readonly deliveryId: string
    readonly subscriptionId: string
    readonly outcome:
        'delivered' | 'retried' | 'dead_lettered' | 'refused' | 'abandoned'
    readonly code: string | null
}

export type RuntimeAppWebhookTickResult = {
    readonly recovered: number
    readonly subscriptionsScanned: number
    readonly eventsScanned: number
    readonly enqueued: number
    readonly subscriptionsUpdated: number
    readonly claimed: number
    readonly delivered: number
    readonly retried: number
    readonly deadLettered: number
    readonly refused: number
    readonly abandoned: number
    readonly outcomes: readonly RuntimeAppWebhookOutcome[]
}

export type RuntimeAppWebhookWorkerShape =
    ServiceLifecycleShape<RuntimeAppWebhookWorkerRequirements> & {
        readonly config: RuntimeAppWebhookWorkerConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppWebhookTickResult,
            never,
            RuntimeAppWebhookWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppWebhookWorkerRequirements
        >
    }

type Attempt<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string }

function tryPromise<T>(fn: () => Promise<T>): Effect.Effect<Attempt<T>> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => sanitizeWebhookError(cause, 200),
    }).pipe(
        Effect.map((value) => ({ ok: true as const, value })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, error }))
    )
}

function workerClaims(subscription: {
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
}) {
    return {
        organizationId: subscription.organizationId,
        projectId:
            subscription.projectId ?? '00000000-0000-4000-8000-000000000000',
        environmentId:
            subscription.environmentId ??
            '00000000-0000-4000-8000-000000000000',
        environment: subscription.environment ?? '',
        serviceId: subscription.serviceId,
        deploymentId: subscription.deploymentId,
        sub: subscription.workloadId,
        requestId: 'webhook-outbound-worker',
        traceparent: null,
    }
}

/**
 * Outbound webhook delivery worker: sleep-first bounded loop. Enqueues ledger
 * rows from `runtime_app_events` after each subscription cursor with wildcard
 * filters and dedupe, claims due rows with leases, posts signed canonical JSON
 * over the injectable SSRF-guarded transport, retries with exponential
 * backoff up to maxAttempts then dead_letters, persists typed refusals, and
 * audits every outcome without secrets, bodies or response text.
 */
export class RuntimeAppWebhookOutboundWorker extends Context.Service<
    RuntimeAppWebhookOutboundWorker,
    RuntimeAppWebhookWorkerShape
>()('runtime/RuntimeAppWebhookOutboundWorker') {
    static readonly live = class RuntimeAppWebhookOutboundWorkerImpl implements RuntimeAppWebhookWorkerShape {
        readonly config: RuntimeAppWebhookWorkerConfig
        private readonly now: () => Date
        private readonly workerId: string

        constructor(options: RuntimeAppWebhookWorkerOptions = {}) {
            const base = resolveRuntimeAppWebhookWorkerConfig(options.env)
            const merged = { ...base, ...(options.config ?? {}) }
            this.config = {
                enabled: merged.enabled !== false,
                intervalMs: Math.max(1, Math.trunc(merged.intervalMs)),
                batchSize: Math.max(
                    1,
                    Math.min(
                        RUNTIME_APP_WEBHOOK_WORKER_DEFAULTS.batchSizeMax,
                        Math.trunc(merged.batchSize)
                    )
                ),
                leaseMs: Math.max(100, Math.trunc(merged.leaseMs)),
                timeoutMs: Math.max(100, Math.trunc(merged.timeoutMs)),
            }
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ?? `runtime-app-webhook-worker-${randomUUID()}`
        }

        private audit(
            repository: RuntimeAppWebhooksRepositoryShape,
            subscription: {
                readonly organizationId: string
                readonly projectId: string | null
                readonly environmentId: string | null
                readonly environment: string | null
                readonly serviceId: string
                readonly deploymentId: string
                readonly workloadId: string
            },
            deliveryId: string,
            subscriptionId: string,
            outcome: 'allowed' | 'failed' | 'denied',
            reason: string | null,
            metadata: Record<string, unknown>,
            now: Date
        ): Effect.Effect<void> {
            return Effect.promise(() =>
                recordWebhookAudit(repository, {
                    claims: workerClaims(subscription),
                    action: 'webhooks.outbound.deliver',
                    resourceType: 'runtime_app_webhook_delivery',
                    resourceId: deliveryId,
                    outcome,
                    reason,
                    metadata: {
                        deliveryId,
                        subscriptionId,
                        ...metadata,
                    },
                    createdAt: now,
                })
            )
        }

        private enqueueForSubscriptions(
            repository: RuntimeAppWebhooksRepositoryShape,
            subscriptions: readonly RuntimeAppWebhookSubscriptionView[],
            now: Date
        ): Effect.Effect<{
            eventsScanned: number
            enqueued: number
            subscriptionsUpdated: number
        }> {
            return Effect.gen({ self: this }, function* () {
                let eventsScanned = 0
                let enqueued = 0
                let subscriptionsUpdated = 0
                for (const subscription of subscriptions) {
                    const listed = yield* tryPromise(() =>
                        repository.listEventsAfterCursor(
                            {
                                organizationId: subscription.organizationId,
                                serviceId: subscription.serviceId,
                                deploymentId: subscription.deploymentId,
                                sub: subscription.workloadId,
                            },
                            subscription.lastEventSequence,
                            this.config.batchSize
                        )
                    )
                    if (!listed.ok) {
                        yield* Effect.logWarning(
                            `runtime-app webhook worker could not list events for subscription ${subscription.id}: ${listed.error}`
                        )
                        continue
                    }
                    const events = listed.value
                    eventsScanned += events.length
                    if (events.length === 0) continue
                    const matched = events.filter((event) =>
                        eventMatchesFilters(
                            event.type,
                            subscription.eventFilters
                        )
                    )
                    if (matched.length > 0) {
                        const rows = matched.map((event) => ({
                            id: randomUUID(),
                            subscriptionId: subscription.id,
                            organizationId: subscription.organizationId,
                            projectId: subscription.projectId,
                            environmentId: subscription.environmentId,
                            environment: subscription.environment,
                            serviceId: subscription.serviceId,
                            deploymentId: subscription.deploymentId,
                            workloadId: subscription.workloadId,
                            eventId: event.eventId,
                            eventType: event.type,
                            payload: redactWebhookPayloadSnapshot(
                                event.payload
                            ),
                            status: 'pending' as const,
                            attempts: 0,
                            maxAttempts: subscription.maxAttempts,
                            nextAttemptAt: now,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            lastStatusCode: null,
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                            deliveredAt: null,
                            completedAt: null,
                            createdAt: event.publishedAt,
                            updatedAt: now,
                        }))
                        const inserted = yield* tryPromise(() =>
                            repository.enqueueDeliveries(rows)
                        )
                        if (!inserted.ok) {
                            yield* Effect.logWarning(
                                `runtime-app webhook worker could not enqueue deliveries for subscription ${subscription.id}: ${inserted.error}`
                            )
                            continue
                        }
                        enqueued += inserted.value.length
                    }
                    const maxScanned =
                        events[events.length - 1]?.sequence ??
                        subscription.lastEventSequence
                    const cursorUpdate = yield* tryPromise(() =>
                        repository.updateSubscriptionCursor(
                            subscription.id,
                            maxScanned
                        )
                    )
                    if (!cursorUpdate.ok) {
                        yield* Effect.logWarning(
                            `runtime-app webhook worker could not advance subscription ${subscription.id} cursor: ${cursorUpdate.error}`
                        )
                        continue
                    }
                    subscriptionsUpdated += 1
                }
                return { eventsScanned, enqueued, subscriptionsUpdated }
            })
        }

        private deliverOne(
            repository: RuntimeAppWebhooksRepositoryShape,
            transport: WebhookOutboundTransportShape,
            delivery: RuntimeAppWebhookDeliveryRecord,
            now: Date
        ): Effect.Effect<{
            readonly outcome: RuntimeAppWebhookOutcome | null
        }> {
            return Effect.gen({ self: this }, function* () {
                const loaded = yield* tryPromise(() =>
                    repository.findSubscriptionForDelivery(
                        delivery.subscriptionId
                    )
                )
                if (!loaded.ok) {
                    yield* Effect.logWarning(
                        `runtime-app webhook worker could not load subscription ${delivery.subscriptionId}: ${loaded.error}`
                    )
                    return { outcome: null }
                }
                const subscription = loaded.value
                if (subscription === null) {
                    const patch: RuntimeAppWebhookDeliveryPatch = {
                        status: 'failed',
                        lastError: 'subscription_not_found',
                        completedAt: now,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: now,
                    }
                    const done = yield* tryPromise(() =>
                        repository.completeDelivery(
                            delivery.id,
                            this.workerId,
                            patch
                        )
                    )
                    if (!done.ok || done.value === null) {
                        return {
                            outcome: {
                                deliveryId: delivery.id,
                                subscriptionId: delivery.subscriptionId,
                                outcome: 'abandoned' as const,
                                code: 'subscription_not_found',
                            },
                        }
                    }
                    yield* this.audit(
                        repository,
                        delivery,
                        delivery.id,
                        delivery.subscriptionId,
                        'failed',
                        'subscription_not_found',
                        {
                            eventId: delivery.eventId,
                            eventType: delivery.eventType,
                            attempts: delivery.attempts,
                            status: 'failed',
                        },
                        now
                    )
                    return {
                        outcome: {
                            deliveryId: delivery.id,
                            subscriptionId: delivery.subscriptionId,
                            outcome: 'dead_lettered' as const,
                            code: 'subscription_not_found',
                        },
                    }
                }

                const body = Buffer.from(
                    canonicalWebhookJson({
                        id: delivery.id,
                        eventId: delivery.eventId,
                        eventType: delivery.eventType,
                        occurredAt: delivery.createdAt.toISOString(),
                        subscriptionId: delivery.subscriptionId,
                        data: delivery.payload,
                    }),
                    'utf8'
                )
                const timestampSeconds = Math.floor(now.getTime() / 1000)
                const headers = buildOutboundWebhookHeaders({
                    secret: subscription.secret,
                    rawBody: body,
                    timestampSeconds,
                    eventId: delivery.eventId,
                    eventType: delivery.eventType,
                    deliveryId: delivery.id,
                    contentLength: body.length,
                })
                const sendOutcome = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await transport.send({
                            url: subscription.url,
                            headers,
                            body,
                            timeoutMs:
                                subscription.timeoutMs > 0
                                    ? subscription.timeoutMs
                                    : this.config.timeoutMs,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) => sanitizeWebhookError(cause, 200),
                }).pipe(
                    Effect.map((result) => ({
                        ok: true as const,
                        result,
                    })),
                    Effect.catch((error) =>
                        Effect.succeed({
                            ok: false as const,
                            error,
                        })
                    )
                )

                if (!sendOutcome.ok) {
                    const message = sanitizeWebhookError(
                        `Outbound webhook request failed: ${sendOutcome.error}`,
                        500
                    )
                    const patch: RuntimeAppWebhookDeliveryPatch = {
                        status: 'refused',
                        refusalCode:
                            RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                        dependency: RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
                        manualPath: RUNTIME_APP_WEBHOOK_DELIVERY_MANUAL_PATH,
                        lastError: message,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        completedAt: now,
                        updatedAt: now,
                    }
                    const done = yield* tryPromise(() =>
                        repository.completeDelivery(
                            delivery.id,
                            this.workerId,
                            patch
                        )
                    )
                    if (!done.ok || done.value === null) {
                        return {
                            outcome: {
                                deliveryId: delivery.id,
                                subscriptionId: delivery.subscriptionId,
                                outcome: 'abandoned' as const,
                                code: 'lease_lost',
                            },
                        }
                    }
                    yield* this.audit(
                        repository,
                        subscription,
                        delivery.id,
                        delivery.subscriptionId,
                        'failed',
                        RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                        {
                            eventId: delivery.eventId,
                            eventType: delivery.eventType,
                            attempts: delivery.attempts,
                            status: 'refused',
                            refusalCode:
                                RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                            dependency: RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
                        },
                        now
                    )
                    return {
                        outcome: {
                            deliveryId: delivery.id,
                            subscriptionId: delivery.subscriptionId,
                            outcome: 'refused' as const,
                            code: RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                        },
                    }
                }

                const result = sendOutcome.result
                if (result.ok) {
                    const success =
                        result.statusCode >= 200 && result.statusCode <= 299
                    const durationMs = Math.max(
                        0,
                        Math.floor(result.durationMs)
                    )
                    if (success) {
                        const patch: RuntimeAppWebhookDeliveryPatch = {
                            status: 'delivered',
                            lastStatusCode: result.statusCode,
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                            deliveredAt: now,
                            completedAt: now,
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            updatedAt: now,
                        }
                        const done = yield* tryPromise(() =>
                            repository.completeDelivery(
                                delivery.id,
                                this.workerId,
                                patch
                            )
                        )
                        if (!done.ok || done.value === null) {
                            return {
                                outcome: {
                                    deliveryId: delivery.id,
                                    subscriptionId: delivery.subscriptionId,
                                    outcome: 'abandoned' as const,
                                    code: 'lease_lost',
                                },
                            }
                        }
                        yield* this.audit(
                            repository,
                            subscription,
                            delivery.id,
                            delivery.subscriptionId,
                            'allowed',
                            null,
                            {
                                eventId: delivery.eventId,
                                eventType: delivery.eventType,
                                attempts: delivery.attempts,
                                status: 'delivered',
                                lastStatusCode: result.statusCode,
                                durationMs,
                            },
                            now
                        )
                        return {
                            outcome: {
                                deliveryId: delivery.id,
                                subscriptionId: delivery.subscriptionId,
                                outcome: 'delivered' as const,
                                code: null,
                            },
                        }
                    }
                    const dead = delivery.attempts >= delivery.maxAttempts
                    const errorText = sanitizeWebhookError(
                        `webhook endpoint responded with status ${String(result.statusCode)}`,
                        500
                    )
                    const patch: RuntimeAppWebhookDeliveryPatch = dead
                        ? {
                              status: 'dead_letter',
                              attempts: delivery.attempts,
                              lastStatusCode: result.statusCode,
                              lastError: errorText,
                              leaseOwner: null,
                              leaseExpiresAt: null,
                              completedAt: now,
                              updatedAt: now,
                          }
                        : {
                              status: 'retrying',
                              lastStatusCode: result.statusCode,
                              lastError: errorText,
                              nextAttemptAt: new Date(
                                  now.getTime() +
                                      computeWebhookBackoffMs({
                                          attempts: delivery.attempts,
                                          backoffBaseMs:
                                              subscription.backoffBaseMs,
                                          backoffMaxMs:
                                              subscription.backoffMaxMs,
                                      })
                              ),
                              leaseOwner: null,
                              leaseExpiresAt: null,
                              completedAt: null,
                              updatedAt: now,
                          }
                    const done = yield* tryPromise(() =>
                        repository.completeDelivery(
                            delivery.id,
                            this.workerId,
                            patch
                        )
                    )
                    if (!done.ok || done.value === null) {
                        return {
                            outcome: {
                                deliveryId: delivery.id,
                                subscriptionId: delivery.subscriptionId,
                                outcome: 'abandoned' as const,
                                code: 'lease_lost',
                            },
                        }
                    }
                    yield* this.audit(
                        repository,
                        subscription,
                        delivery.id,
                        delivery.subscriptionId,
                        'failed',
                        dead ? 'dead_letter' : 'retry_scheduled',
                        {
                            eventId: delivery.eventId,
                            eventType: delivery.eventType,
                            attempts: delivery.attempts,
                            status: dead ? 'dead_letter' : 'retrying',
                            lastStatusCode: result.statusCode,
                            durationMs,
                        },
                        now
                    )
                    return {
                        outcome: {
                            deliveryId: delivery.id,
                            subscriptionId: delivery.subscriptionId,
                            outcome: dead
                                ? ('dead_lettered' as const)
                                : ('retried' as const),
                            code: dead ? 'dead_letter' : 'retry_scheduled',
                        },
                    }
                }

                const refusal = result.refusal
                const refusalCode = sanitizeWebhookError(
                    refusal.code ??
                        RUNTIME_APP_WEBHOOK_DELIVERY_UNAVAILABLE_CODE,
                    100
                )
                const dependency = sanitizeWebhookError(
                    refusal.dependency ??
                        RUNTIME_APP_WEBHOOK_DELIVERY_DEPENDENCY,
                    100
                )
                const manualPath = sanitizeWebhookError(
                    refusal.manualPath ??
                        RUNTIME_APP_WEBHOOK_DELIVERY_MANUAL_PATH,
                    500
                )
                const lastError = sanitizeWebhookError(
                    refusal.message ??
                        (refusalCode === RUNTIME_APP_WEBHOOK_SSRF_CODE
                            ? 'Outbound webhook target is blocked by the SSRF guard'
                            : 'Outbound webhook delivery is unavailable'),
                    500
                )
                const durationMs = Math.max(0, Math.floor(result.durationMs))
                const patch: RuntimeAppWebhookDeliveryPatch = {
                    status: 'refused',
                    refusalCode,
                    dependency,
                    manualPath,
                    lastError,
                    lastStatusCode:
                        result.statusCode !== undefined &&
                        result.statusCode !== null
                            ? result.statusCode
                            : null,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    completedAt: now,
                    updatedAt: now,
                }
                const done = yield* tryPromise(() =>
                    repository.completeDelivery(
                        delivery.id,
                        this.workerId,
                        patch
                    )
                )
                if (!done.ok || done.value === null) {
                    return {
                        outcome: {
                            deliveryId: delivery.id,
                            subscriptionId: delivery.subscriptionId,
                            outcome: 'abandoned' as const,
                            code: 'lease_lost',
                        },
                    }
                }
                yield* this.audit(
                    repository,
                    subscription,
                    delivery.id,
                    delivery.subscriptionId,
                    'failed',
                    refusalCode,
                    {
                        eventId: delivery.eventId,
                        eventType: delivery.eventType,
                        attempts: delivery.attempts,
                        status: 'refused',
                        refusalCode,
                        dependency,
                        durationMs,
                    },
                    now
                )
                return {
                    outcome: {
                        deliveryId: delivery.id,
                        subscriptionId: delivery.subscriptionId,
                        outcome: 'refused' as const,
                        code: refusalCode,
                    },
                }
            })
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppWebhookWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppWebhooksRepository
                const transport = yield* WebhookOutboundTransport
                const now = input?.now instanceof Date ? input.now : this.now()
                let recovered = 0
                let subscriptionsScanned = 0
                let eventsScanned = 0
                let enqueued = 0
                let subscriptionsUpdated = 0
                let claimedCount = 0
                let delivered = 0
                let retried = 0
                let deadLettered = 0
                let refused = 0
                let abandoned = 0
                const outcomes: RuntimeAppWebhookOutcome[] = []

                const recoveredRows = yield* tryPromise(() =>
                    repository.recoverExpiredLeases(now, this.config.batchSize)
                )
                if (!recoveredRows.ok) {
                    yield* Effect.logWarning(
                        `runtime-app webhook worker lease recovery failed: ${recoveredRows.error}`
                    )
                } else {
                    recovered = recoveredRows.value.length
                    for (const row of recoveredRows.value) {
                        yield* this.audit(
                            repository,
                            row,
                            row.id,
                            row.subscriptionId,
                            'failed',
                            'lease_expired',
                            {
                                eventId: row.eventId,
                                eventType: row.eventType,
                                attempts: row.attempts,
                                status: row.status,
                            },
                            now
                        )
                    }
                }

                const subscriptions = yield* tryPromise(() =>
                    repository.listActiveSubscriptions(this.config.batchSize)
                )
                if (!subscriptions.ok) {
                    yield* Effect.logWarning(
                        `runtime-app webhook worker could not list active subscriptions: ${subscriptions.error}`
                    )
                } else if (subscriptions.value.length > 0) {
                    subscriptionsScanned = subscriptions.value.length
                    const enqueuedResult = yield* this.enqueueForSubscriptions(
                        repository,
                        subscriptions.value,
                        now
                    )
                    eventsScanned = enqueuedResult.eventsScanned
                    enqueued = enqueuedResult.enqueued
                    subscriptionsUpdated = enqueuedResult.subscriptionsUpdated
                }

                const claimed = yield* tryPromise(() =>
                    repository.claimDueDeliveries({
                        now,
                        leaseMs: this.config.leaseMs,
                        limit: this.config.batchSize,
                        workerId: this.workerId,
                    })
                )
                if (!claimed.ok) {
                    yield* Effect.logWarning(
                        `runtime-app webhook worker claim failed: ${claimed.error}`
                    )
                } else {
                    claimedCount = claimed.value.length
                    for (const delivery of claimed.value) {
                        const handled = yield* this.deliverOne(
                            repository,
                            transport,
                            delivery,
                            now
                        )
                        if (handled.outcome === null) {
                            abandoned += 1
                            outcomes.push({
                                deliveryId: delivery.id,
                                subscriptionId: delivery.subscriptionId,
                                outcome: 'abandoned',
                                code: 'delivery_error',
                            })
                            continue
                        }
                        outcomes.push(handled.outcome)
                        switch (handled.outcome.outcome) {
                            case 'delivered':
                                delivered += 1
                                break
                            case 'retried':
                                retried += 1
                                break
                            case 'dead_lettered':
                                deadLettered += 1
                                break
                            case 'refused':
                                refused += 1
                                break
                            case 'abandoned':
                                abandoned += 1
                                break
                        }
                    }
                }

                return {
                    recovered,
                    subscriptionsScanned,
                    eventsScanned,
                    enqueued,
                    subscriptionsUpdated,
                    claimed: claimedCount,
                    delivered,
                    retried,
                    deadLettered,
                    refused,
                    abandoned,
                    outcomes,
                }
            })
        }

        run(): ReturnType<RuntimeAppWebhookWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime app webhook outbound worker is disabled (RUNTIME_APP_WEBHOOK_DELIVERY_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app webhook worker tick failed: ${sanitizeWebhookError(
                                        Cause.squash(cause),
                                        300
                                    )}`
                                )
                            )
                        )
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}

export const RuntimeAppWebhookDeliveryWorker = RuntimeAppWebhookOutboundWorker
