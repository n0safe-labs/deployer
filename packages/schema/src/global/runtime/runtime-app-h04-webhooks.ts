import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * H04 F3: inbound/outbound app webhook configuration and delivery ledgers.
 *
 * `secret_sealed` is sealed by the `encryptedText` codec; no plaintext secret
 * column or default exists. Inbound public tokens are stored only as hashes.
 */

export type RuntimeAppWebhookInboundDeliveryStatus =
    | 'received'
    | 'forwarded'
    | 'failed'
    | 'refused'
    | 'rejected'
    | 'rate_limited'
    | 'ignored'
export type RuntimeAppWebhookDeliveryStatus =
    | 'pending'
    | 'delivering'
    | 'retrying'
    | 'delivered'
    | 'failed'
    | 'dead_letter'
    | 'refused'

export const runtimeAppWebhookEndpoints = pgTable(
    'runtime_app_webhook_endpoints',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        name: text('name').notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        tokenHash: text('token_hash').notNull(),
        secretSealed: encryptedText('secret_sealed').notNull(),
        secretRotatedAt: timestamp('secret_rotated_at', { withTimezone: true }),
        eventFilters: jsonb('event_filters')
            .$type<string[]>()
            .default(sql`'["*"]'::jsonb`)
            .notNull(),
        maxBodyBytes: integer('max_body_bytes').default(65536).notNull(),
        rateLimitPerMinute: integer('rate_limit_per_minute')
            .default(60)
            .notNull(),
        forwardTimeoutMs: integer('forward_timeout_ms')
            .default(10000)
            .notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_webhook_endpoints_token_hash_uidx').on(
            table.tokenHash
        ),
        index('runtime_app_webhook_endpoints_scope_enabled_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.enabled
        ),
        check(
            'runtime_app_webhook_endpoints_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_webhook_endpoints_event_filters_check',
            sql`jsonb_typeof(${table.eventFilters}) = 'array' AND jsonb_array_length(${table.eventFilters}) <= 50`
        ),
        check(
            'runtime_app_webhook_endpoints_max_body_bytes_check',
            sql`${table.maxBodyBytes} BETWEEN 256 AND 1048576`
        ),
        check(
            'runtime_app_webhook_endpoints_rate_limit_per_minute_check',
            sql`${table.rateLimitPerMinute} BETWEEN 1 AND 10000`
        ),
        check(
            'runtime_app_webhook_endpoints_forward_timeout_ms_check',
            sql`${table.forwardTimeoutMs} BETWEEN 100 AND 60000`
        ),
    ]
)

export const runtimeAppWebhookInboundDeliveries = pgTable(
    'runtime_app_webhook_inbound_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        endpointId: uuid('endpoint_id')
            .notNull()
            .references(() => runtimeAppWebhookEndpoints.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        eventType: text('event_type'),
        idempotencyKey: text('idempotency_key'),
        bodySha256: text('body_sha256').notNull(),
        bodySizeBytes: integer('body_size_bytes').notNull(),
        signatureVerified: boolean('signature_verified')
            .default(false)
            .notNull(),
        status: text('status')
            .$type<RuntimeAppWebhookInboundDeliveryStatus>()
            .default('received')
            .notNull(),
        httpStatus: integer('http_status'),
        forwardStatusCode: integer('forward_status_code'),
        attempts: integer('attempts').default(1).notNull(),
        durationMs: integer('duration_ms'),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'runtime_app_webhook_inbound_deliveries_endpoint_idempotency_uidx'
        )
            .on(table.endpointId, table.idempotencyKey)
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index(
            'runtime_app_webhook_inbound_deliveries_endpoint_received_idx'
        ).on(table.endpointId, table.receivedAt.desc()),
        index('runtime_app_webhook_inbound_deliveries_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.status
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_status_check',
            sql`${table.status} IN ('received', 'forwarded', 'failed', 'refused', 'rejected', 'rate_limited', 'ignored')`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_body_size_bytes_check',
            sql`${table.bodySizeBytes} >= 0`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_http_status_check',
            sql`${table.httpStatus} IS NULL OR ${table.httpStatus} BETWEEN 100 AND 599`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_forward_status_code_check',
            sql`${table.forwardStatusCode} IS NULL OR ${table.forwardStatusCode} BETWEEN 100 AND 599`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_attempts_check',
            sql`${table.attempts} >= 1`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_duration_ms_check',
            sql`${table.durationMs} IS NULL OR ${table.durationMs} >= 0`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
        check(
            'runtime_app_webhook_inbound_deliveries_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

export const runtimeAppWebhookSubscriptions = pgTable(
    'runtime_app_webhook_subscriptions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        name: text('name').notNull(),
        url: text('url').notNull(),
        secretSealed: encryptedText('secret_sealed').notNull(),
        secretRotatedAt: timestamp('secret_rotated_at', { withTimezone: true }),
        eventFilters: jsonb('event_filters')
            .$type<string[]>()
            .default(sql`'["*"]'::jsonb`)
            .notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        timeoutMs: integer('timeout_ms').default(10000).notNull(),
        maxAttempts: integer('max_attempts').default(5).notNull(),
        backoffBaseMs: integer('backoff_base_ms').default(1000).notNull(),
        backoffMaxMs: integer('backoff_max_ms').default(60000).notNull(),
        lastEventSequence: bigint('last_event_sequence', { mode: 'number' })
            .default(0)
            .notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_webhook_subscriptions_scope_name_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.name
        ),
        index('runtime_app_webhook_subscriptions_scope_enabled_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.enabled
        ),
        check(
            'runtime_app_webhook_subscriptions_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_webhook_subscriptions_url_check',
            sql`char_length(${table.url}) BETWEEN 1 AND 2048 AND ${table.url} ~ '^https?://[^[:space:]]+$'`
        ),
        check(
            'runtime_app_webhook_subscriptions_event_filters_check',
            sql`jsonb_typeof(${table.eventFilters}) = 'array' AND jsonb_array_length(${table.eventFilters}) <= 50`
        ),
        check(
            'runtime_app_webhook_subscriptions_timeout_ms_check',
            sql`${table.timeoutMs} BETWEEN 100 AND 60000`
        ),
        check(
            'runtime_app_webhook_subscriptions_max_attempts_check',
            sql`${table.maxAttempts} BETWEEN 1 AND 20`
        ),
        check(
            'runtime_app_webhook_subscriptions_backoff_base_ms_check',
            sql`${table.backoffBaseMs} BETWEEN 100 AND 60000`
        ),
        check(
            'runtime_app_webhook_subscriptions_backoff_max_ms_check',
            sql`${table.backoffMaxMs} BETWEEN 100 AND 3600000`
        ),
        check(
            'runtime_app_webhook_subscriptions_backoff_order_check',
            sql`${table.backoffMaxMs} >= ${table.backoffBaseMs}`
        ),
        check(
            'runtime_app_webhook_subscriptions_last_event_sequence_check',
            sql`${table.lastEventSequence} >= 0`
        ),
    ]
)

export const runtimeAppWebhookDeliveries = pgTable(
    'runtime_app_webhook_deliveries',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        subscriptionId: uuid('subscription_id')
            .notNull()
            .references(() => runtimeAppWebhookSubscriptions.id, {
                onDelete: 'cascade',
            }),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        eventId: text('event_id').notNull(),
        eventType: text('event_type').notNull(),
        payload: jsonb('payload')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        status: text('status')
            .$type<RuntimeAppWebhookDeliveryStatus>()
            .default('pending')
            .notNull(),
        attempts: integer('attempts').default(0).notNull(),
        maxAttempts: integer('max_attempts').notNull(),
        nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        lastStatusCode: integer('last_status_code'),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'runtime_app_webhook_deliveries_subscription_event_uidx'
        ).on(table.subscriptionId, table.eventId),
        index('runtime_app_webhook_deliveries_status_due_idx').on(
            table.status,
            table.nextAttemptAt
        ),
        index('runtime_app_webhook_deliveries_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        index('runtime_app_webhook_deliveries_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.createdAt
        ),
        check(
            'runtime_app_webhook_deliveries_status_check',
            sql`${table.status} IN ('pending', 'delivering', 'retrying', 'delivered', 'failed', 'dead_letter', 'refused')`
        ),
        check(
            'runtime_app_webhook_deliveries_event_id_check',
            sql`char_length(${table.eventId}) BETWEEN 1 AND 200`
        ),
        check(
            'runtime_app_webhook_deliveries_event_type_check',
            sql`char_length(${table.eventType}) BETWEEN 1 AND 200`
        ),
        check(
            'runtime_app_webhook_deliveries_payload_check',
            sql`jsonb_typeof(${table.payload}) = 'object'`
        ),
        check(
            'runtime_app_webhook_deliveries_attempts_check',
            sql`${table.attempts} >= 0`
        ),
        check(
            'runtime_app_webhook_deliveries_max_attempts_check',
            sql`${table.maxAttempts} >= 1`
        ),
        check(
            'runtime_app_webhook_deliveries_attempts_limit_check',
            sql`${table.attempts} <= ${table.maxAttempts}`
        ),
        check(
            'runtime_app_webhook_deliveries_last_status_code_check',
            sql`${table.lastStatusCode} IS NULL OR ${table.lastStatusCode} BETWEEN 100 AND 599`
        ),
        check(
            'runtime_app_webhook_deliveries_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

export type RuntimeAppWebhookEndpointRow =
    typeof runtimeAppWebhookEndpoints.$inferSelect
export type RuntimeAppWebhookEndpointInsert =
    typeof runtimeAppWebhookEndpoints.$inferInsert
export type RuntimeAppWebhookInboundDeliveryRow =
    typeof runtimeAppWebhookInboundDeliveries.$inferSelect
export type RuntimeAppWebhookInboundDeliveryInsert =
    typeof runtimeAppWebhookInboundDeliveries.$inferInsert
export type RuntimeAppWebhookSubscriptionRow =
    typeof runtimeAppWebhookSubscriptions.$inferSelect
export type RuntimeAppWebhookSubscriptionInsert =
    typeof runtimeAppWebhookSubscriptions.$inferInsert
export type RuntimeAppWebhookDeliveryRow =
    typeof runtimeAppWebhookDeliveries.$inferSelect
export type RuntimeAppWebhookDeliveryInsert =
    typeof runtimeAppWebhookDeliveries.$inferInsert
