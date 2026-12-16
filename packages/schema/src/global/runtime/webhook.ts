import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedJson, encryptedText } from '../../codecs/codec-registry'

/**
 * Outbound webhook subscriptions and their delivery ledger (FEAT-082).
 *
 * A subscription is CONFIGURATION: which platform events leave the process and
 * where they go. It is not an event store and it is not a second event source;
 * the events themselves stay in the transactional outbox, and the consumer
 * records one delivery row per (event, subscription).
 *
 * `headers` and `secret` are the only secrets. Both go through the
 * app-configured encryption codecs, so the columns hold ciphertext while the
 * delivery engine reads plaintext at send time. Everything else (`url`,
 * `event_types`, timeout, retry policy) is non-secret config and is returned to
 * an authenticated caller.
 */

/** The delivery row's lifecycle. `failed` is used by a one-attempt manual test. */
export const webhookDeliveryStatusEnum = pgEnum('webhook_delivery_status', [
    'pending',
    'delivering',
    'retrying',
    'delivered',
    'failed',
    'dead-letter',
])

/** One HTTP attempt's outcome. */
export const webhookAttemptStatusEnum = pgEnum('webhook_attempt_status', [
    'delivered',
    'failed',
])

export type WebhookRetryPolicyConfig = {
    readonly maxAttempts: number
    readonly backoffBaseMs: number
    readonly backoffMaxMs: number
}

export const webhookSubscriptions = pgTable(
    'webhook_subscriptions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        name: text('name').notNull(),
        /** http(s) only, no embedded credentials. The URL is non-secret configuration. */
        url: text('url').notNull(),
        /** The normalized event vocabulary the subscriber selected. */
        eventTypes: jsonb('event_types')
            .$type<readonly string[]>()
            .default([])
            .notNull(),
        /** Operator switch: disabled subscriptions receive no new deliveries. */
        enabled: boolean('enabled').default(true).notNull(),
        /** Platform activation flag: inactive subscriptions receive no new deliveries. */
        active: boolean('active').default(true).notNull(),
        /** Extra request headers, sealed as one envelope. Values are never returned. */
        headers: encryptedJson('headers').$type<Record<
            string,
            string
        > | null>(),
        /** Null = platform-wide; project-scoped hooks only receive matching events. */
        projectId: uuid('project_id'),
        /** Requires `projectId`; null = every environment in the project (or platform). */
        environmentId: uuid('environment_id'),
        /** Per-subscription HMAC-SHA256 key, sealed. Never returned by a read. */
        secret: encryptedText('secret').notNull(),
        /** Previous HMAC key kept sealed only until the rotation grace expires. */
        previousSecret: encryptedText('previous_secret'),
        /** When the previous secret stops being accepted/emitted; null when no grace. */
        previousSecretExpiresAt: timestamp('previous_secret_expires_at', {
            withTimezone: true,
        }),
        /** When the secret last changed; null before the first rotation. */
        secretRotatedAt: timestamp('secret_rotated_at'),
        /** Per-request deadline. */
        timeoutMs: integer('timeout_ms').default(10_000).notNull(),
        maxAttempts: integer('max_attempts').default(5).notNull(),
        backoffBaseMs: integer('backoff_base_ms').default(1_000).notNull(),
        backoffMaxMs: integer('backoff_max_ms').default(60_000).notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('webhook_subscriptions_enabled_idx').on(
            table.enabled,
            table.active
        ),
        index('webhook_subscriptions_scope_idx').on(
            table.projectId,
            table.environmentId
        ),
        check(
            'webhook_subscriptions_scope_check',
            sql`${table.environmentId} IS NULL OR ${table.projectId} IS NOT NULL`
        ),
    ]
)

/**
 * One event for one subscription.
 *
 * The unique `(subscription_id, event_id)` index IS the idempotency key: the
 * outbox is at-least-once, and a retried event must not open a second delivery.
 *
 * `payload` stores the redacted event body snapshot; it is what every retry
 * signs, so a retry is byte-identical even after the source row changed.
 */
export const webhookDeliveries = pgTable(
    'webhook_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        subscriptionId: uuid('subscription_id')
            .notNull()
            .references(() => webhookSubscriptions.id, { onDelete: 'cascade' }),
        eventId: uuid('event_id').notNull(),
        /** The normalized event type (e.g. `deployment.failed`). */
        eventType: text('event_type').notNull(),
        status: webhookDeliveryStatusEnum('status')
            .default('pending')
            .notNull(),
        /** Attempts already spent. */
        attempts: integer('attempts').default(0).notNull(),
        maxAttempts: integer('max_attempts').notNull(),
        nextAttemptAt: timestamp('next_attempt_at')
            .$defaultFn(() => new Date())
            .notNull(),
        lastStatusCode: integer('last_status_code'),
        lastError: text('last_error'),
        /** The redacted envelope data; `eventType`/`occurredAt` live in their own columns. */
        payload: jsonb('payload')
            .$type<{
                readonly aggregateType: string
                readonly aggregateId: string
                readonly data: unknown
            }>()
            .notNull(),
        occurredAt: timestamp('occurred_at').notNull(),
        /** Set while an attempt owns the row; a stale value is reclaimed. */
        lockedAt: timestamp('locked_at'),
        completedAt: timestamp('completed_at'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('webhook_deliveries_subscription_event_idx').on(
            table.subscriptionId,
            table.eventId
        ),
        index('webhook_deliveries_due_idx').on(
            table.status,
            table.nextAttemptAt
        ),
        index('webhook_deliveries_subscription_created_idx').on(
            table.subscriptionId,
            table.createdAt
        ),
        index('webhook_deliveries_created_idx').on(table.createdAt),
    ]
)

/**
 * One HTTP attempt. The row is written after the request finishes, so a crash
 * mid-flight leaves the delivery row leased and reclaimable; every completed
 * attempt has its own immutable ledger row.
 */
export const webhookDeliveryAttempts = pgTable(
    'webhook_delivery_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        deliveryId: uuid('delivery_id')
            .notNull()
            .references(() => webhookDeliveries.id, { onDelete: 'cascade' }),
        attempt: integer('attempt').notNull(),
        status: webhookAttemptStatusEnum('status').notNull(),
        statusCode: integer('status_code'),
        /** Bounded and redacted before the write. */
        error: text('error'),
        /** The redacted request body; never the signature, secret or custom headers. */
        requestPayload: jsonb('request_payload').$type<unknown>(),
        /** Bounded, redacted response body; null when the target never answered. */
        responseBody: text('response_body'),
        startedAt: timestamp('started_at').notNull(),
        finishedAt: timestamp('finished_at').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('webhook_delivery_attempts_delivery_attempt_idx').on(
            table.deliveryId,
            table.attempt
        ),
        index('webhook_delivery_attempts_created_idx').on(table.createdAt),
    ]
)
