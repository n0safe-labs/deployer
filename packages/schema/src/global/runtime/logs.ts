import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { requestEvents } from './request-events'

/**
 * The per-replica container log store.
 *
 * ── WHY A STORE AND NOT JUST A LIVE TAIL ────────────────────────────────────
 * Docker keeps a container's output only while the container exists. A replica
 * that crashes or is replaced by a rollout takes its last lines with it, which is
 * exactly the moment an operator needs them. The runtime collector tails every
 * managed replica and writes the lines here BEFORE the container disappears; the
 * service log screen reads this table, and the live Docker stream remains the
 * freshest tail on top of it.
 *
 * ── WHAT THE LABELS MEAN ────────────────────────────────────────────────────
 * `serviceId`, `projectId`, `deploymentId` and `environment` are copied from the
 * container's `deployer.*` labels at write time. They are plain columns (not
 * foreign keys): a line must survive the deployment row it names, and the log
 * store must not block a teardown.
 *
 * ── BOUNDED ─────────────────────────────────────────────────────────────────
 * The store is a rolling window (7 days, hard row cap), pruned by the collector.
 * `fingerprint` is the container id + Docker log timestamp + message hash, so a
 * replayed `since` range after a restart is a no-op rather than a duplicate.
 */
export const runtimeLogs = pgTable(
    'runtime_logs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Stable per line: `${containerId}:${dockerTimestamp}` plus a message hash. */
        fingerprint: text('fingerprint').notNull(),
        containerId: text('container_id').notNull(),
        containerName: text('container_name').notNull(),
        /** The fleet node that collected the line; null when the runtime had no node identity. */
        nodeId: text('node_id'),
        serviceId: uuid('service_id'),
        projectId: uuid('project_id'),
        deploymentId: uuid('deployment_id'),
        /** Environment NAME (`production`, `qa`, …) from the deployer label. */
        environment: text('environment'),
        stream: text('stream').notNull(),
        level: text('level').notNull(),
        message: text('message').notNull(),
        /** Structured fields emitted by an app logger; null for container lines. */
        fields: jsonb('fields').$type<Record<string, unknown>>(),
        /** W3C traceparent as received from the runtime. */
        traceparent: text('traceparent'),
        traceId: text('trace_id'),
        spanId: text('span_id'),
        organizationId: text('organization_id'),
        /** `container` for the Docker tail; app emitters set their own tag. */
        source: text('source').notNull().default('container'),
        /** The engine's timestamp, not when the collector happened to read it. */
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_logs_fingerprint_uniq').on(table.fingerprint),
        index('runtime_logs_service_occurred_idx').on(
            table.serviceId,
            table.occurredAt
        ),
        index('runtime_logs_deployment_occurred_idx').on(
            table.deploymentId,
            table.occurredAt
        ),
        index('runtime_logs_container_occurred_idx').on(
            table.containerId,
            table.occurredAt
        ),
        index('runtime_logs_node_occurred_idx').on(
            table.nodeId,
            table.occurredAt
        ),
        index('runtime_logs_occurred_idx').on(table.occurredAt),
        // Explorer keyset page: service boundary + newest-first tie-broken order (0259).
        index('runtime_logs_service_occurred_id_idx').on(
            table.serviceId,
            table.occurredAt.desc(),
            table.id.desc()
        ),
        index('runtime_logs_deployment_occurred_id_idx').on(
            table.deploymentId,
            table.occurredAt.desc(),
            table.id.desc()
        ),
        index('runtime_logs_service_env_occurred_idx').on(
            table.serviceId,
            table.environment,
            table.occurredAt.desc(),
            table.id.desc()
        ),
        index('runtime_logs_org_service_occurred_idx').on(
            table.organizationId,
            table.serviceId,
            table.occurredAt.desc()
        ),
        index('runtime_logs_fields_gin_idx').using(
            'gin',
            sql`${table.fields} jsonb_path_ops`
        ),
    ]
)

export type RuntimeLogRow = typeof runtimeLogs.$inferSelect
export type NewRuntimeLogRow = typeof runtimeLogs.$inferInsert

/**
 * The bounded request/response capture attached to one access-log event.
 *
 * Kept in a separate table because the capture is optional and much heavier than
 * the event row: the Requests list reads events only, and the detail drawer asks
 * for this row when one is opened. The FK cascades with its event.
 *
 * Everything here passed through `redactHeaders` / `redactBody` and a size cap
 * BEFORE the write; nothing raw is stored. Null means the ingress did not emit
 * that part at all, which is different from an empty map.
 */
export const requestCaptures = pgTable(
    'request_captures',
    {
        eventId: uuid('event_id')
            .primaryKey()
            .references(() => requestEvents.id, { onDelete: 'cascade' }),
        requestHeaders:
            jsonb('request_headers').$type<Record<string, string>>(),
        responseHeaders:
            jsonb('response_headers').$type<Record<string, string>>(),
        requestBody: text('request_body'),
        responseBody: text('response_body'),
        /** True when any header value or body hit the cap and was truncated. */
        truncated: boolean('truncated').default(false).notNull(),
        capturedAt: timestamp('captured_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [index('request_captures_captured_idx').on(table.capturedAt)]
)

export type RequestCaptureRow = typeof requestCaptures.$inferSelect
export type NewRequestCaptureRow = typeof requestCaptures.$inferInsert
