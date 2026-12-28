import { and, desc, eq, ilike, inArray, lt, lte, or } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    webhookDeliveries,
    webhookDeliveryAttempts,
    webhookSubscriptions,
} from '@deployer/schema/global/runtime/webhook'
import type {
    WebhookDeliveryStatus,
    WebhookRetryPolicy,
} from '@deployer/runtime-contracts/modules/webhooks'
import {
    databaseTransaction,
    storage,
    type DatabaseShape,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { decodeWebhookDeliveryCursor } from './webhooks.rules'

import type {
    WebhookDeliveryAttemptRecord,
    WebhookDeliveryPayload,
    WebhookDeliveryRecord,
    WebhookSubscription,
} from './webhooks.types'

type SubscriptionRow = typeof webhookSubscriptions.$inferSelect
type DeliveryRow = typeof webhookDeliveries.$inferSelect
type AttemptRow = typeof webhookDeliveryAttempts.$inferSelect

export type WebhookSubscriptionCreateInput = {
    readonly name: string
    readonly url: string
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
    readonly active: boolean
    readonly headers: Readonly<Record<string, string>> | null
    readonly secret: string
    readonly timeoutMs: number
    readonly retry: WebhookRetryPolicy
}

export type WebhookSubscriptionUpdateInput = {
    readonly name?: string | undefined
    readonly url?: string | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly enabled?: boolean | undefined
    readonly active?: boolean | undefined
    readonly headers?: Readonly<Record<string, string>> | null | undefined
    readonly secret?: string | undefined
    readonly secretRotatedAt?: Date | undefined
    readonly timeoutMs?: number | undefined
    readonly retry?: WebhookRetryPolicy | undefined
}

export type WebhookDeliveryCreateInput = {
    readonly subscriptionId: string
    readonly eventId: string
    readonly eventType: string
    readonly maxAttempts: number
    readonly payload: WebhookDeliveryPayload
    readonly occurredAt: Date
    readonly nextAttemptAt: Date
}

export type WebhookDeliveryPatch = {
    readonly status?: WebhookDeliveryStatus | undefined
    readonly attempts?: number | undefined
    readonly nextAttemptAt?: Date | undefined
    readonly lastStatusCode?: number | null | undefined
    readonly lastError?: string | null | undefined
    readonly lockedAt?: Date | null | undefined
    readonly completedAt?: Date | null | undefined
}

export type WebhookAttemptCreateInput = {
    readonly deliveryId: string
    readonly attempt: number
    readonly status: 'delivered' | 'failed'
    readonly statusCode: number | null
    readonly error: string | null
    readonly requestPayload: unknown
    readonly responseBody: string | null
    readonly startedAt: Date
    readonly finishedAt: Date
}

export type WebhookDeliveryListInput = {
    readonly subscriptionId?: string | undefined
    readonly status?: WebhookDeliveryStatus | undefined
    /** Opaque keyset cursor from the previous page. */
    readonly cursor?: string | undefined
    /** Case-insensitive substring of the event type or the subscription name. */
    readonly search?: string | undefined
    readonly limit?: number | undefined
}

/**
 * The persistence surface the dispatcher and consumer need, so a spec can fake
 * it without a database.
 */
export type WebhookStoreShape = {
    readonly list: () => Effect.Effect<
        WebhookSubscription[],
        StorageFailure
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<WebhookSubscription | null, StorageFailure>
    readonly createDelivery: (
        input: WebhookDeliveryCreateInput
    ) => Effect.Effect<
        { readonly created: boolean; readonly id: string },
        StorageFailure
    >
    readonly findDelivery: (
        id: string
    ) => Effect.Effect<WebhookDeliveryRecord | null, StorageFailure>
    readonly findDeliveryByEvent: (
        subscriptionId: string,
        eventId: string
    ) => Effect.Effect<WebhookDeliveryRecord | null, StorageFailure>
    readonly claimDue: (
        now: Date,
        limit: number,
        staleBefore: Date
    ) => Effect.Effect<WebhookDeliveryRecord[], StorageFailure>
    readonly insertAttempt: (
        input: WebhookAttemptCreateInput
    ) => Effect.Effect<WebhookDeliveryAttemptRecord | null, StorageFailure>
    readonly updateDelivery: (
        id: string,
        patch: WebhookDeliveryPatch
    ) => Effect.Effect<void, StorageFailure>
    readonly listDeliveries: (
        input: WebhookDeliveryListInput
    ) => Effect.Effect<WebhookDeliveryRecord[], StorageFailure>
    readonly listAttempts: (
        deliveryId: string
    ) => Effect.Effect<WebhookDeliveryAttemptRecord[], StorageFailure>
}

const toSubscription = (row: SubscriptionRow): WebhookSubscription => ({
    id: row.id,
    name: row.name,
    url: row.url,
    eventTypes: row.eventTypes,
    enabled: row.enabled,
    active: row.active,
    headers: row.headers,
    secret: row.secret,
    secretRotatedAt: row.secretRotatedAt ?? null,
    timeoutMs: row.timeoutMs,
    retry: {
        maxAttempts: row.maxAttempts,
        backoffBaseMs: row.backoffBaseMs,
        backoffMaxMs: row.backoffMaxMs,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toDelivery = (
    row: DeliveryRow,
    subscriptionName: string | null
): WebhookDeliveryRecord => ({
    id: row.id,
    subscriptionId: row.subscriptionId,
    subscriptionName,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextAttemptAt: row.nextAttemptAt,
    lastStatusCode: row.lastStatusCode ?? null,
    lastError: row.lastError ?? null,
    payload: row.payload,
    occurredAt: row.occurredAt,
    lockedAt: row.lockedAt ?? null,
    completedAt: row.completedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toAttempt = (row: AttemptRow): WebhookDeliveryAttemptRecord => ({
    id: row.id,
    deliveryId: row.deliveryId,
    attempt: row.attempt,
    status: row.status,
    statusCode: row.statusCode ?? null,
    error: row.error ?? null,
    requestPayload: row.requestPayload,
    responseBody: row.responseBody ?? null,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
})

/**
 * Subscriptions, deliveries and their attempt ledger.
 *
 * Encryption is the schema codec's job: `headers` and `secret` come out
 * decrypted and are sealed again on every insert/update. A read of this
 * repository is only ever used by the engine and the admin service; a header
 * value or the secret is never returned from a controller as-is.
 */
export class WebhookRepository implements WebhookStoreShape {
    constructor(private readonly databaseService: DatabaseShape) {}

    list(): ReturnType<WebhookStoreShape['list']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(webhookSubscriptions)
                .orderBy(desc(webhookSubscriptions.createdAt))
        ).pipe(Effect.map((rows) => rows.map(toSubscription)))
    }

    findById(id: string): ReturnType<WebhookStoreShape['findById']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(webhookSubscriptions)
                .where(eq(webhookSubscriptions.id, id))
                .limit(1)
        ).pipe(
            Effect.map(([row]) =>
                row === undefined ? null : toSubscription(row)
            )
        )
    }

    create(
        input: WebhookSubscriptionCreateInput
    ): Effect.Effect<WebhookSubscription, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .insert(webhookSubscriptions)
                    .values({
                        name: input.name,
                        url: input.url,
                        eventTypes: input.eventTypes,
                        enabled: input.enabled,
                        active: input.active,
                        headers: input.headers,
                        secret: input.secret,
                        timeoutMs: input.timeoutMs,
                        maxAttempts: input.retry.maxAttempts,
                        backoffBaseMs: input.retry.backoffBaseMs,
                        backoffMaxMs: input.retry.backoffMaxMs,
                    })
                    .returning()
            )
            const row = rows[0]
            if (row === undefined) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'webhook subscription insert returned no row'
                        ),
                    })
                )
            }
            return toSubscription(row)
        })
    }

    update(
        id: string,
        input: WebhookSubscriptionUpdateInput
    ): Effect.Effect<WebhookSubscription | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.findById(id)
            if (current === null) return null
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .update(webhookSubscriptions)
                    .set({
                        name: input.name ?? current.name,
                        url: input.url ?? current.url,
                        eventTypes: input.eventTypes ?? current.eventTypes,
                        enabled: input.enabled ?? current.enabled,
                        active: input.active ?? current.active,
                        headers:
                            input.headers === undefined
                                ? current.headers
                                : input.headers,
                        secret: input.secret ?? current.secret,
                        ...(input.secretRotatedAt === undefined
                            ? {}
                            : { secretRotatedAt: input.secretRotatedAt }),
                        timeoutMs: input.timeoutMs ?? current.timeoutMs,
                        maxAttempts:
                            input.retry?.maxAttempts ??
                            current.retry.maxAttempts,
                        backoffBaseMs:
                            input.retry?.backoffBaseMs ??
                            current.retry.backoffBaseMs,
                        backoffMaxMs:
                            input.retry?.backoffMaxMs ??
                            current.retry.backoffMaxMs,
                        updatedAt: new Date(),
                    })
                    .where(eq(webhookSubscriptions.id, id))
                    .returning()
            )
            const row = rows[0]
            return row === undefined ? null : toSubscription(row)
        })
    }

    remove(id: string): Effect.Effect<boolean, StorageFailure> {
        return storage(this.databaseService, (db) =>
            db
                .delete(webhookSubscriptions)
                .where(eq(webhookSubscriptions.id, id))
                .returning({ id: webhookSubscriptions.id })
        ).pipe(Effect.map((rows) => rows.length > 0))
    }

    /** One row per (subscription, event); a retried outbox event is a no-op. */
    createDelivery(
        input: WebhookDeliveryCreateInput
    ): ReturnType<WebhookStoreShape['createDelivery']> {
        return Effect.gen({ self: this }, function* () {
            const inserted = yield* storage(this.databaseService, (db) =>
                db
                    .insert(webhookDeliveries)
                    .values({
                        subscriptionId: input.subscriptionId,
                        eventId: input.eventId,
                        eventType: input.eventType,
                        status: 'pending',
                        attempts: 0,
                        maxAttempts: input.maxAttempts,
                        nextAttemptAt: input.nextAttemptAt,
                        payload: input.payload,
                        occurredAt: input.occurredAt,
                    })
                    .onConflictDoNothing()
                    .returning({ id: webhookDeliveries.id })
            )
            const row = inserted[0]
            if (row !== undefined) return { created: true, id: row.id }
            const existing = yield* this.findDeliveryByEvent(
                input.subscriptionId,
                input.eventId
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(
                            'webhook delivery conflict without a row'
                        ),
                    })
                )
            }
            return { created: false, id: existing.id }
        })
    }

    findDelivery(
        id: string
    ): ReturnType<WebhookStoreShape['findDelivery']> {
        return storage(this.databaseService, (db) =>
            db
                .select({
                    delivery: webhookDeliveries,
                    subscriptionName: webhookSubscriptions.name,
                })
                .from(webhookDeliveries)
                .leftJoin(
                    webhookSubscriptions,
                    eq(webhookDeliveries.subscriptionId, webhookSubscriptions.id)
                )
                .where(eq(webhookDeliveries.id, id))
                .limit(1)
        ).pipe(
            Effect.map(([row]) =>
                row === undefined
                    ? null
                    : toDelivery(row.delivery, row.subscriptionName ?? null)
            )
        )
    }

    findDeliveryByEvent(
        subscriptionId: string,
        eventId: string
    ): ReturnType<WebhookStoreShape['findDeliveryByEvent']> {
        return storage(this.databaseService, (db) =>
            db
                .select({
                    delivery: webhookDeliveries,
                    subscriptionName: webhookSubscriptions.name,
                })
                .from(webhookDeliveries)
                .leftJoin(
                    webhookSubscriptions,
                    eq(webhookDeliveries.subscriptionId, webhookSubscriptions.id)
                )
                .where(
                    and(
                        eq(webhookDeliveries.subscriptionId, subscriptionId),
                        eq(webhookDeliveries.eventId, eventId)
                    )
                )
                .limit(1)
        ).pipe(
            Effect.map(([row]) =>
                row === undefined
                    ? null
                    : toDelivery(row.delivery, row.subscriptionName ?? null)
            )
        )
    }

    /**
     * Claim due rows under a lease.
     *
     * `FOR UPDATE SKIP LOCKED` lets several replicas run the dispatcher without
     * sending the same delivery twice. A `delivering` row whose lease expired
     * (a process died mid-request) is reclaimable; the HTTP request may already
     * have reached the target, so delivery remains at-least-once and receivers
     * deduplicate on `X-Deployer-Delivery`.
     */
    claimDue(
        now: Date,
        limit: number,
        staleBefore: Date
    ): ReturnType<WebhookStoreShape['claimDue']> {
        return databaseTransaction(this.databaseService, (tx) =>
            Effect.gen(function* () {
                const candidates = yield* tx
                    .select({ id: webhookDeliveries.id })
                    .from(webhookDeliveries)
                    .where(
                        or(
                            and(
                                inArray(webhookDeliveries.status, [
                                    'pending',
                                    'retrying',
                                ]),
                                lte(webhookDeliveries.nextAttemptAt, now)
                            ),
                            and(
                                eq(webhookDeliveries.status, 'delivering'),
                                lt(webhookDeliveries.lockedAt, staleBefore)
                            )
                        )
                    )
                    .orderBy(webhookDeliveries.nextAttemptAt)
                    .limit(limit)
                    .for('update', { skipLocked: true })
                if (candidates.length === 0) return []
                const ids = candidates.map((candidate) => candidate.id)
                yield* tx
                    .update(webhookDeliveries)
                    .set({
                        status: 'delivering',
                        lockedAt: now,
                        updatedAt: now,
                    })
                    .where(inArray(webhookDeliveries.id, ids))
                const rows = yield* tx
                    .select({
                        delivery: webhookDeliveries,
                        subscriptionName: webhookSubscriptions.name,
                    })
                    .from(webhookDeliveries)
                    .leftJoin(
                        webhookSubscriptions,
                        eq(
                            webhookDeliveries.subscriptionId,
                            webhookSubscriptions.id
                        )
                    )
                    .where(inArray(webhookDeliveries.id, ids))
                    .orderBy(webhookDeliveries.nextAttemptAt)
                return rows.map((row) =>
                    toDelivery(row.delivery, row.subscriptionName ?? null)
                )
            })
        )
    }

    insertAttempt(
        input: WebhookAttemptCreateInput
    ): ReturnType<WebhookStoreShape['insertAttempt']> {
        // A crash can leave an attempt row written but the delivery row still
        // leased at the old `attempts` count. The re-attempt uses the same
        // number, so the row is updated with the outcome that actually ran
        // last instead of leaving a stale result beside a newer delivery state.
        return storage(this.databaseService, (db) =>
            db
                .insert(webhookDeliveryAttempts)
                .values({
                    deliveryId: input.deliveryId,
                    attempt: input.attempt,
                    status: input.status,
                    statusCode: input.statusCode,
                    error: input.error,
                    requestPayload: input.requestPayload,
                    responseBody: input.responseBody,
                    startedAt: input.startedAt,
                    finishedAt: input.finishedAt,
                })
                .onConflictDoUpdate({
                    target: [
                        webhookDeliveryAttempts.deliveryId,
                        webhookDeliveryAttempts.attempt,
                    ],
                    set: {
                        status: input.status,
                        statusCode: input.statusCode,
                        error: input.error,
                        requestPayload: input.requestPayload,
                        responseBody: input.responseBody,
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt,
                    },
                })
                .returning()
        ).pipe(
            Effect.map(([row]) => (row === undefined ? null : toAttempt(row)))
        )
    }

    updateDelivery(
        id: string,
        patch: WebhookDeliveryPatch
    ): ReturnType<WebhookStoreShape['updateDelivery']> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* storage(this.databaseService, (db) =>
                db
                    .update(webhookDeliveries)
                    .set({
                        ...(patch.status === undefined
                            ? {}
                            : { status: patch.status }),
                        ...(patch.attempts === undefined
                            ? {}
                            : { attempts: patch.attempts }),
                        ...(patch.nextAttemptAt === undefined
                            ? {}
                            : { nextAttemptAt: patch.nextAttemptAt }),
                        ...(patch.lastStatusCode === undefined
                            ? {}
                            : { lastStatusCode: patch.lastStatusCode }),
                        ...(patch.lastError === undefined
                            ? {}
                            : { lastError: patch.lastError }),
                        ...(patch.lockedAt === undefined
                            ? {}
                            : { lockedAt: patch.lockedAt }),
                        ...(patch.completedAt === undefined
                            ? {}
                            : { completedAt: patch.completedAt }),
                        updatedAt: new Date(),
                    })
                    .where(eq(webhookDeliveries.id, id))
                    .returning({ id: webhookDeliveries.id })
            )
            if (rows.length === 0) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error(`Delivery '${id}' not found`),
                    })
                )
            }
        })
    }

    listDeliveries(
        input: WebhookDeliveryListInput
    ): ReturnType<WebhookStoreShape['listDeliveries']> {
        const cursor =
            input.cursor === undefined
                ? null
                : decodeWebhookDeliveryCursor(input.cursor)
        const needle = input.search?.trim() ?? ''
        const conditions = [
            ...(input.subscriptionId === undefined
                ? []
                : [eq(webhookDeliveries.subscriptionId, input.subscriptionId)]),
            ...(input.status === undefined
                ? []
                : [eq(webhookDeliveries.status, input.status)]),
            ...(needle === ''
                ? []
                : [
                      or(
                          ilike(webhookDeliveries.eventType, `%${needle}%`),
                          ilike(webhookSubscriptions.name, `%${needle}%`)
                      ),
                  ]),
            // Keyset: strictly older than (createdAt, id). The tuple ordering
            // matches the sort below, so a page boundary can never skip a row.
            ...(cursor === null
                ? []
                : [
                      or(
                          lt(webhookDeliveries.createdAt, cursor.createdAt),
                          and(
                              eq(webhookDeliveries.createdAt, cursor.createdAt),
                              lt(webhookDeliveries.id, cursor.id)
                          )
                      ),
                  ]),
        ]
        const where =
            conditions.length === 0
                ? undefined
                : conditions.length === 1
                  ? conditions[0]
                  : and(...conditions)
        return storage(this.databaseService, (db) =>
            db
                .select({
                    delivery: webhookDeliveries,
                    subscriptionName: webhookSubscriptions.name,
                })
                .from(webhookDeliveries)
                .leftJoin(
                    webhookSubscriptions,
                    eq(webhookDeliveries.subscriptionId, webhookSubscriptions.id)
                )
                .where(where)
                .orderBy(
                    desc(webhookDeliveries.createdAt),
                    desc(webhookDeliveries.id)
                )
                .limit(input.limit ?? 50)
        ).pipe(
            Effect.map((rows) =>
                rows.map((row) =>
                    toDelivery(row.delivery, row.subscriptionName ?? null)
                )
            )
        )
    }

    listAttempts(
        deliveryId: string
    ): ReturnType<WebhookStoreShape['listAttempts']> {
        return storage(this.databaseService, (db) =>
            db
                .select()
                .from(webhookDeliveryAttempts)
                .where(eq(webhookDeliveryAttempts.deliveryId, deliveryId))
                .orderBy(webhookDeliveryAttempts.attempt)
        ).pipe(Effect.map((rows) => rows.map(toAttempt)))
    }

    /**
     * The newest delivery per subscription, for the list read.
     *
     * The window is bounded (the newest 500 rows): an old subscription with no
     * recent delivery shows "none", which is what "recent deliveries" means.
     */
    latestDeliveryBySubscription(): Effect.Effect<
        Map<string, WebhookDeliveryRecord>,
        StorageFailure
    > {
        return storage(this.databaseService, (db) =>
            db
                .select({
                    delivery: webhookDeliveries,
                    subscriptionName: webhookSubscriptions.name,
                })
                .from(webhookDeliveries)
                .leftJoin(
                    webhookSubscriptions,
                    eq(webhookDeliveries.subscriptionId, webhookSubscriptions.id)
                )
                .orderBy(desc(webhookDeliveries.createdAt))
                .limit(500)
        ).pipe(
            Effect.map((rows) => {
                const bySubscription = new Map<
                    string,
                    WebhookDeliveryRecord
                >()
                for (const row of rows) {
                    const record = toDelivery(
                        row.delivery,
                        row.subscriptionName ?? null
                    )
                    if (!bySubscription.has(record.subscriptionId))
                        bySubscription.set(record.subscriptionId, record)
                }
                return bySubscription
            })
        )
    }
}
