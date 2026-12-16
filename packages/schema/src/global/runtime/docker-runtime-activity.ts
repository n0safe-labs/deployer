import {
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

export const dockerRuntimeActivityStatusEnum = pgEnum(
    'docker_runtime_activity_status',
    ['queued', 'running', 'completed', 'error', 'info']
)

export const dockerRuntimeActivityCategoryEnum = pgEnum(
    'docker_runtime_activity_category',
    ['image-scanning', 'runtime-event']
)

export const dockerRuntimeActivitySeverityEnum = pgEnum(
    'docker_runtime_activity_severity',
    ['info', 'warning', 'error']
)

export const dockerRuntimeActivities = pgTable(
    'docker_runtime_activities',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        eventFingerprint: text('event_fingerprint').notNull(),
        eventId: text('event_id'),
        flowId: text('flow_id').notNull(),
        dependsOnFlowId: text('depends_on_flow_id'),
        source: text('source').notNull(),
        action: text('action').notNull(),
        actorId: text('actor_id'),
        nodeId: text('node_id'),
        status: dockerRuntimeActivityStatusEnum('status')
            .notNull()
            .default('info'),
        category: dockerRuntimeActivityCategoryEnum('category')
            .notNull()
            .default('runtime-event'),
        severity: dockerRuntimeActivitySeverityEnum('severity')
            .notNull()
            .default('info'),
        progress: integer('progress'),
        stage: text('stage'),
        scanner: text('scanner'),
        message: text('message'),
        actorAttributes: jsonb('actor_attributes')
            .$type<Record<string, string>>()
            .notNull(),
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        raw: jsonb('raw').$type<Record<string, unknown>>().notNull(),
        occurredAt: timestamp('occurred_at').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('docker_runtime_activities_fingerprint_uidx').on(
            table.eventFingerprint
        ),
        index('docker_runtime_activities_occurred_idx').on(table.occurredAt),
        index('docker_runtime_activities_flow_idx').on(table.flowId),
        index('docker_runtime_activities_category_idx').on(table.category),
        index('docker_runtime_activities_status_idx').on(table.status),
        index('docker_runtime_activities_source_action_idx').on(
            table.source,
            table.action
        ),
    ]
)

export const dockerTaskHistory = pgTable(
    'docker_task_history',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        fingerprint: text('fingerprint').notNull(),
        taskId: text('task_id').notNull(),
        serviceId: text('service_id'),
        serviceName: text('service_name'),
        nodeId: text('node_id'),
        slot: integer('slot'),
        state: text('state').notNull(),
        desiredState: text('desired_state'),
        previousState: text('previous_state'),
        eventKind: text('event_kind').default('observed').notNull(),
        /** Where the observation came from: `poll` (listTasks) or `docker-event`. */
        source: text('source'),
        error: text('error'),
        image: text('image'),
        containerId: text('container_id'),
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        observedAt: timestamp('observed_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('docker_task_history_fingerprint_uidx').on(
            table.fingerprint
        ),
        index('docker_task_history_occurred_idx').on(table.occurredAt),
        index('docker_task_history_node_occurred_idx').on(
            table.nodeId,
            table.occurredAt
        ),
        index('docker_task_history_service_occurred_idx').on(
            table.serviceId,
            table.occurredAt
        ),
        index('docker_task_history_task_occurred_idx').on(
            table.taskId,
            table.occurredAt
        ),
        index('docker_task_history_state_idx').on(table.state),
    ]
)

export type DockerTaskHistoryRow = typeof dockerTaskHistory.$inferSelect
export type NewDockerTaskHistoryRow = typeof dockerTaskHistory.$inferInsert

export const dockerServiceOperations = pgTable(
    'docker_service_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: text('service_id').notNull(),
        serviceName: text('service_name'),
        nodeId: text('node_id'),
        action: text('action').notNull(),
        source: text('source').notNull(),
        actorId: text('actor_id'),
        actorName: text('actor_name'),
        reason: text('reason'),
        detail: jsonb('detail').$type<Record<string, unknown>>(),
        occurredAt: timestamp('occurred_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('docker_service_operations_occurred_idx').on(table.occurredAt),
        index('docker_service_operations_service_occurred_idx').on(
            table.serviceId,
            table.occurredAt
        ),
        index('docker_service_operations_action_idx').on(table.action),
        index('docker_service_operations_node_idx').on(table.nodeId),
    ]
)

export type DockerServiceOperationRow =
    typeof dockerServiceOperations.$inferSelect
export type NewDockerServiceOperationRow =
    typeof dockerServiceOperations.$inferInsert

export const dockerEventLogPolicies = pgTable('docker_event_log_policies', {
    id: text('id').primaryKey(),
    retentionDays: integer('retention_days').default(7).notNull(),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
})

export type DockerEventLogPolicyRow = typeof dockerEventLogPolicies.$inferSelect
export type NewDockerEventLogPolicyRow =
    typeof dockerEventLogPolicies.$inferInsert
