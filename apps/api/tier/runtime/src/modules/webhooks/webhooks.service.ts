import { Context, Effect } from 'effect'

import type {
    Webhook,
    WebhookCreateBody,
    WebhookDeliveries,
    WebhookDelivery,
    WebhookDeliveryAttempt,
    WebhookDeliveryDetail,
    WebhookDeliveryStatus,
    WebhookList,
    WebhookRotateSecretBody,
    WebhookSecretReveal,
    WebhookTestResult,
    WebhookUpdateBody,
} from '@deployer/runtime-contracts/modules/webhooks'
import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeInvalid, RuntimeNotFound } from '../../core/runtime.errors'

import { WebhookNotFoundError, WebhookValidationError } from './webhooks.errors'

/** Default grace window for a rotated webhook secret (24 hours). */
export const DEFAULT_WEBHOOK_SECRET_GRACE_SECONDS = 86_400

const environmentScopeProblem = (input: {
    readonly projectId: string | null
    readonly environmentId: string | null
}): string | null =>
    input.environmentId !== null && input.projectId === null
        ? 'environmentId requires projectId; a webhook cannot be environment-scoped without a project'
        : null
import {
    decodeWebhookDeliveryCursor,
    encodeWebhookDeliveryCursor,
    normalizeWebhookEventTypes,
    normalizeWebhookRetryPatch,
    normalizeWebhookRetryPolicy,
    normalizeWebhookTimeout,
    resolveWebhookSecret,
    sanitizeWebhookHeaders,
    validateWebhookUrl,
} from './webhooks.rules'

import type { WebhookDispatcherShape } from './webhooks.dispatcher'
import type {
    WebhookDeliveryAttemptRecord,
    WebhookDeliveryRecord,
    WebhookSubscription,
} from './webhooks.types'

export type WebhookServiceStore = {
    readonly list: () => Promise<WebhookSubscription[]>
    readonly findById: (id: string) => Promise<WebhookSubscription | null>
    readonly create: (input: {
        readonly name: string
        readonly url: string
        readonly eventTypes: readonly string[]
        readonly projectId: string | null
        readonly environmentId: string | null
        readonly enabled: boolean
        readonly active: boolean
        readonly headers: Readonly<Record<string, string>> | null
        readonly secret: string
        readonly timeoutMs: number
        readonly retry: WebhookSubscription['retry']
    }) => Promise<WebhookSubscription>
    readonly update: (
        id: string,
        input: {
            readonly name?: string | undefined
            readonly url?: string | undefined
            readonly eventTypes?: readonly string[] | undefined
            readonly projectId?: string | null | undefined
            readonly environmentId?: string | null | undefined
            readonly enabled?: boolean | undefined
            readonly active?: boolean | undefined
            readonly headers?:
                Readonly<Record<string, string>> | null | undefined
            readonly secret?: string | undefined
            readonly previousSecret?: string | null | undefined
            readonly previousSecretExpiresAt?: Date | null | undefined
            readonly secretRotatedAt?: Date | undefined
            readonly timeoutMs?: number | undefined
            readonly retry?: WebhookSubscription['retry'] | undefined
        }
    ) => Promise<WebhookSubscription | null>
    readonly remove: (id: string) => Promise<boolean>
    readonly latestDeliveryBySubscription: () => Promise<
        Map<string, WebhookDeliveryRecord>
    >
    readonly listDeliveries: (input: {
        readonly subscriptionId?: string | undefined
        readonly status?: WebhookDeliveryStatus | undefined
        readonly cursor?: string | undefined
        readonly search?: string | undefined
        readonly limit?: number | undefined
    }) => Promise<WebhookDeliveryRecord[]>
    readonly findDelivery: (id: string) => Promise<WebhookDeliveryRecord | null>
    readonly listAttempts: (
        deliveryId: string
    ) => Promise<WebhookDeliveryAttemptRecord[]>
}

export type WebhookServiceShape = {
    readonly list: () => Effect.Effect<WebhookList, unknown>
    readonly create: (
        input: WebhookCreateBody
    ) => Effect.Effect<WebhookSecretReveal, unknown>
    readonly update: (
        id: string,
        input: WebhookUpdateBody
    ) => Effect.Effect<Webhook, unknown>
    readonly remove: (id: string) => Effect.Effect<{ deleted: true }, unknown>
    readonly test: (id: string) => Effect.Effect<WebhookTestResult, unknown>
    readonly rotateSecret: (
        id: string,
        input: WebhookRotateSecretBody
    ) => Effect.Effect<WebhookSecretReveal, unknown>
    readonly deliveries: (input: {
        subscriptionId?: string | undefined
        status?: WebhookDeliveryStatus | undefined
        cursor?: string | undefined
        search?: string | undefined
        limit?: number | undefined
    }) => Effect.Effect<WebhookDeliveries, unknown>
    readonly delivery: (
        id: string
    ) => Effect.Effect<WebhookDeliveryDetail, unknown>
    readonly redeliver: (id: string) => Effect.Effect<WebhookDelivery, unknown>
}

export type WebhookServiceDeps = {
    /** Tests supply a deterministic resolver; production uses the system one. */
    readonly resolve?: TargetGuardOptions['resolve']
}

const toDeliveryView = (row: WebhookDeliveryRecord): WebhookDelivery => ({
    id: row.id,
    subscriptionId: row.subscriptionId,
    subscriptionName: row.subscriptionName,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    lastStatusCode: row.lastStatusCode,
    lastError: row.lastError,
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
})

const toAttemptView = (
    row: WebhookDeliveryAttemptRecord
): WebhookDeliveryAttempt => ({
    id: row.id,
    deliveryId: row.deliveryId,
    attempt: row.attempt,
    status: row.status,
    statusCode: row.statusCode,
    error: row.error,
    requestPayload: row.requestPayload,
    responseBody: row.responseBody,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
})

const toView = (
    subscription: WebhookSubscription,
    lastDelivery: WebhookDeliveryRecord | null
): Webhook => ({
    id: subscription.id,
    name: subscription.name,
    url: subscription.url,
    eventTypes: subscription.eventTypes as Webhook['eventTypes'],
    projectId: subscription.projectId,
    environmentId: subscription.environmentId,
    enabled: subscription.enabled,
    active: subscription.active,
    headerNames: Object.keys(subscription.headers ?? {}),
    secretConfigured: subscription.secret.length > 0,
    secretRotatedAt: subscription.secretRotatedAt?.toISOString() ?? null,
    previousSecretExpiresAt:
        subscription.previousSecretExpiresAt?.toISOString() ?? null,
    timeoutMs: subscription.timeoutMs,
    retry: subscription.retry,
    createdAt: subscription.createdAt.toISOString(),
    updatedAt: subscription.updatedAt.toISOString(),
    lastDelivery: lastDelivery === null ? null : toDeliveryView(lastDelivery),
})

const asInvalid = (error: unknown): never => {
    if (error instanceof WebhookValidationError)
        throw new RuntimeInvalid({ reason: error.reason })
    throw error
}

/**
 * CRUD, secret rotation, test and delivery history for `/settings/webhooks`.
 *
 * Every persisted value is validated here; the controller only proves the
 * caller is authenticated (reads) or a platform administrator (writes). Read
 * responses never include a header VALUE or the HMAC secret, only the header
 * names, `secretConfigured` and `secretRotatedAt`. Create and rotate are the
 * one exception: they answer the resolved secret once so the receiver can be
 * configured, and that value is never readable again.
 */
export class WebhookService extends Context.Service<
    WebhookService,
    WebhookServiceShape
>()('runtime/WebhookService') {
    static readonly live = class WebhookServiceImpl implements WebhookServiceShape {
        constructor(
            private readonly store: WebhookServiceStore,
            private readonly dispatcher: Pick<
                WebhookDispatcherShape,
                'test' | 'redeliver'
            >,
            private readonly deps: WebhookServiceDeps = {}
        ) {}

        list(): ReturnType<WebhookServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const subscriptions = yield* attempt(() => this.store.list())
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryBySubscription()
                )
                return {
                    webhooks: subscriptions.map((subscription) =>
                        toView(
                            subscription,
                            latest.get(subscription.id) ?? null
                        )
                    ),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        create(
            input: WebhookCreateBody
        ): ReturnType<WebhookServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const validated = yield* attempt(async () => {
                    try {
                        return {
                            url: await validateWebhookUrl(input.url, {
                                ...(this.deps.resolve === undefined
                                    ? {}
                                    : { resolve: this.deps.resolve }),
                            }),
                            headers: sanitizeWebhookHeaders(input.headers),
                            eventTypes: normalizeWebhookEventTypes(
                                input.eventTypes
                            ),
                            retry: normalizeWebhookRetryPolicy(input.retry),
                            timeoutMs: normalizeWebhookTimeout(input.timeoutMs),
                            secret: resolveWebhookSecret(input.secret),
                        }
                    } catch (error) {
                        return asInvalid(error)
                    }
                })
                const projectId = input.projectId ?? null
                const environmentId = input.environmentId ?? null
                const scopeProblem = environmentScopeProblem({
                    projectId,
                    environmentId,
                })
                if (scopeProblem !== null) {
                    return yield* new RuntimeInvalid({ reason: scopeProblem })
                }
                const subscription = yield* attempt(() =>
                    this.store.create({
                        name: input.name,
                        url: validated.url,
                        eventTypes: validated.eventTypes,
                        projectId,
                        environmentId,
                        enabled: input.enabled,
                        active: input.active,
                        headers: validated.headers,
                        secret: validated.secret,
                        timeoutMs: validated.timeoutMs,
                        retry: validated.retry,
                    })
                )
                // The caller supplied a secret or we generated one; either way
                // this is the only time it is readable, so it travels in the
                // create answer and never appears in a later read.
                return {
                    webhook: toView(subscription, null),
                    secret: validated.secret,
                }
            })
        }

        update(
            id: string,
            input: WebhookUpdateBody
        ): ReturnType<WebhookServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* attempt(() => this.store.findById(id))
                if (current === null)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook '${id}' not found`,
                    })

                const validated = yield* attempt(async () => {
                    try {
                        return {
                            url:
                                input.url === undefined
                                    ? current.url
                                    : await validateWebhookUrl(input.url, {
                                          ...(this.deps.resolve === undefined
                                              ? {}
                                              : {
                                                    resolve: this.deps.resolve,
                                                }),
                                      }),
                            headers:
                                input.headers === undefined
                                    ? current.headers
                                    : sanitizeWebhookHeaders(input.headers),
                            eventTypes:
                                input.eventTypes === undefined
                                    ? current.eventTypes
                                    : normalizeWebhookEventTypes(
                                          input.eventTypes
                                      ),
                            retry:
                                input.retry === undefined
                                    ? current.retry
                                    : normalizeWebhookRetryPatch(
                                          current.retry,
                                          input.retry
                                      ),
                            timeoutMs:
                                input.timeoutMs === undefined
                                    ? current.timeoutMs
                                    : normalizeWebhookTimeout(input.timeoutMs),
                        }
                    } catch (error) {
                        return asInvalid(error)
                    }
                })

                const nextProjectId =
                    input.projectId === undefined
                        ? current.projectId
                        : input.projectId
                const nextEnvironmentId =
                    input.environmentId === undefined
                        ? current.environmentId
                        : input.environmentId
                const scopeProblem = environmentScopeProblem({
                    projectId: nextProjectId,
                    environmentId: nextEnvironmentId,
                })
                if (scopeProblem !== null) {
                    return yield* new RuntimeInvalid({ reason: scopeProblem })
                }
                const now = new Date()
                const secretRotated =
                    input.secret === undefined
                        ? {}
                        : {
                              secret: resolveWebhookSecret(input.secret),
                              secretRotatedAt: now,
                              previousSecret: current.secret,
                              previousSecretExpiresAt: new Date(
                                  now.getTime() +
                                      DEFAULT_WEBHOOK_SECRET_GRACE_SECONDS *
                                          1000
                              ),
                          }
                const updated = yield* attempt(() =>
                    this.store.update(id, {
                        ...(input.name === undefined
                            ? {}
                            : { name: input.name }),
                        url: validated.url,
                        eventTypes: validated.eventTypes,
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        ...(input.environmentId === undefined
                            ? {}
                            : { environmentId: input.environmentId }),
                        ...(input.enabled === undefined
                            ? {}
                            : { enabled: input.enabled }),
                        ...(input.active === undefined
                            ? {}
                            : { active: input.active }),
                        headers: validated.headers,
                        retry: validated.retry,
                        timeoutMs: validated.timeoutMs,
                        ...secretRotated,
                    })
                )
                if (updated === null)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook '${id}' not found`,
                    })
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryBySubscription()
                )
                return toView(updated, latest.get(id) ?? null)
            })
        }

        remove(id: string): ReturnType<WebhookServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const removed = yield* attempt(() => this.store.remove(id))
                if (!removed)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook '${id}' not found`,
                    })
                return { deleted: true as const }
            })
        }

        test(id: string): ReturnType<WebhookServiceShape['test']> {
            return Effect.gen({ self: this }, function* () {
                return yield* attempt(() => this.dispatcher.test(id)).pipe(
                    Effect.catch((error) =>
                        error instanceof WebhookNotFoundError
                            ? Effect.fail(
                                  new RuntimeNotFound({
                                      reason: error.message,
                                  })
                              )
                            : Effect.fail(error)
                    )
                )
            })
        }

        rotateSecret(
            id: string,
            input: WebhookRotateSecretBody
        ): ReturnType<WebhookServiceShape['rotateSecret']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* attempt(() => this.store.findById(id))
                if (current === null)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook '${id}' not found`,
                    })
                const secret = yield* attempt(() =>
                    Promise.resolve(resolveWebhookSecret(input.secret))
                ).pipe(
                    Effect.catch((error) =>
                        Effect.fail(
                            new RuntimeInvalid({
                                reason:
                                    error instanceof WebhookValidationError
                                        ? error.reason
                                        : 'Invalid secret',
                            })
                        )
                    )
                )
                const graceSeconds =
                    input.graceSeconds ?? DEFAULT_WEBHOOK_SECRET_GRACE_SECONDS
                const now = new Date()
                const graceActive = graceSeconds > 0
                const updated = yield* attempt(() =>
                    this.store.update(id, {
                        secret,
                        secretRotatedAt: now,
                        previousSecret: graceActive ? current.secret : null,
                        previousSecretExpiresAt: graceActive
                            ? new Date(now.getTime() + graceSeconds * 1000)
                            : null,
                    })
                )
                if (updated === null)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook '${id}' not found`,
                    })
                const latest = yield* attempt(() =>
                    this.store.latestDeliveryBySubscription()
                )
                return {
                    webhook: toView(updated, latest.get(id) ?? null),
                    secret,
                }
            })
        }

        deliveries(input: {
            subscriptionId?: string | undefined
            status?: WebhookDeliveryStatus | undefined
            cursor?: string | undefined
            search?: string | undefined
            limit?: number | undefined
        }): ReturnType<WebhookServiceShape['deliveries']> {
            return Effect.gen({ self: this }, function* () {
                if (
                    input.cursor !== undefined &&
                    decodeWebhookDeliveryCursor(input.cursor) === null
                ) {
                    return yield* new RuntimeInvalid({
                        reason: 'The delivery cursor is not valid',
                    })
                }
                const limit = input.limit ?? 50
                const rows = yield* attempt(() =>
                    this.store.listDeliveries({ ...input, limit })
                )
                const last = rows[rows.length - 1]
                return {
                    deliveries: rows.map(toDeliveryView),
                    // A short page is the end. A full page may still be the end,
                    // so the next read answers an empty page instead of a lie.
                    nextCursor:
                        rows.length < limit || last === undefined
                            ? null
                            : encodeWebhookDeliveryCursor(last),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        delivery(id: string): ReturnType<WebhookServiceShape['delivery']> {
            return Effect.gen({ self: this }, function* () {
                const delivery = yield* attempt(() =>
                    this.store.findDelivery(id)
                )
                if (delivery === null)
                    return yield* new RuntimeNotFound({
                        reason: `Webhook delivery '${id}' not found`,
                    })
                const attempts = yield* attempt(() =>
                    this.store.listAttempts(id)
                )
                return {
                    delivery: toDeliveryView(delivery),
                    attempts: attempts.map(toAttemptView),
                    // The whole redacted snapshot, not only `data`: the
                    // aggregate and its id are part of what the receiver saw.
                    payload: delivery.payload,
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        redeliver(id: string): ReturnType<WebhookServiceShape['redeliver']> {
            return Effect.gen({ self: this }, function* () {
                return yield* attempt(() => this.dispatcher.redeliver(id)).pipe(
                    Effect.map(toDeliveryView),
                    Effect.catch((error) =>
                        error instanceof WebhookNotFoundError
                            ? Effect.fail(
                                  new RuntimeNotFound({
                                      reason: error.message,
                                  })
                              )
                            : Effect.fail(error)
                    )
                )
            })
        }
    }
}
