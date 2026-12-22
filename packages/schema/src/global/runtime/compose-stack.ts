import { sql } from 'drizzle-orm'
import {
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

import { projects } from '../project/deployment'

type ComposeStackStatus =
    'stopped' | 'deploying' | 'running' | 'degraded' | 'failed' | 'removing'

type ComposeStackOperationAction =
    'create' | 'update' | 'adopt' | 'up' | 'down' | 'redeploy' | 'git_sync'

type ComposeStackOperationStatus =
    'running' | 'succeeded' | 'partial' | 'failed' | 'refused'

type ComposeStackServiceResult = {
    readonly status: 'succeeded' | 'failed' | 'skipped' | 'running' | 'unknown'
    readonly containerId?: string | null
    readonly serviceId?: string | null
    readonly error?: string | null
    readonly updatedAt?: string
}

export const composeStacks = pgTable(
    'compose_stacks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        environment: text('environment').notNull(),
        name: text('name').notNull(),
        origin: text('origin')
            .$type<'managed' | 'adopted'>()
            .notNull()
            .default('managed'),
        composePath: text('compose_path').notNull().default('compose.yaml'),
        composeContent: text('compose_content').notNull(),
        composeHash: text('compose_hash').notNull(),
        deployedHash: text('deployed_hash'),
        profiles: jsonb('profiles')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        envRefs: jsonb('env_refs')
            .$type<string[]>()
            .notNull()
            .default(sql`'[]'::jsonb`),
        sourceKind: text('source_kind')
            .$type<'paste' | 'git' | 'adopted'>()
            .notNull()
            .default('paste'),
        sourceProvider: text('source_provider'),
        sourceConnectionId: text('source_connection_id'),
        sourceRepository: text('source_repository'),
        sourceBranch: text('source_branch'),
        sourcePath: text('source_path'),
        sourceCommit: text('source_commit'),
        status: text('status')
            .$type<ComposeStackStatus>()
            .notNull()
            .default('stopped'),
        lastOperationId: uuid('last_operation_id'),
        lastError: text('last_error'),
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('compose_stacks_org_project_env_name_uidx').on(
            table.organizationId,
            table.projectId,
            table.environment,
            table.name
        ),
        index('compose_stacks_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('compose_stacks_project_env_idx').on(
            table.organizationId,
            table.projectId,
            table.environment
        ),
        index('compose_stacks_org_updated_idx').on(
            table.organizationId,
            table.updatedAt
        ),
        check(
            'compose_stacks_origin_check',
            sql`${table.origin} in ('managed', 'adopted')`
        ),
        check(
            'compose_stacks_source_kind_check',
            sql`${table.sourceKind} in ('paste', 'git', 'adopted')`
        ),
        check(
            'compose_stacks_status_check',
            sql`${table.status} in ('stopped', 'deploying', 'running', 'degraded', 'failed', 'removing')`
        ),
        check(
            'compose_stacks_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'compose_stacks_compose_content_length_check',
            sql`length(${table.composeContent}) <= 1048576`
        ),
        check(
            'compose_stacks_compose_hash_check',
            sql`${table.composeHash} ~ '^[0-9a-f]{64}$'`
        ),
    ]
)

export const composeStackOperations = pgTable(
    'compose_stack_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        stackId: uuid('stack_id')
            .notNull()
            .references(() => composeStacks.id, { onDelete: 'cascade' }),
        organizationId: text('organization_id').notNull(),
        action: text('action').$type<ComposeStackOperationAction>().notNull(),
        status: text('status')
            .$type<ComposeStackOperationStatus>()
            .notNull()
            .default('running'),
        idempotencyKey: text('idempotency_key'),
        /** sha256 of the action input body so a same-key retry with a different body conflicts. */
        requestFingerprint: text('request_fingerprint'),
        actorId: text('actor_id').notNull(),
        actorLabel: text('actor_label').notNull(),
        serviceResults: jsonb('service_results')
            .$type<Record<string, ComposeStackServiceResult>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        errorCode: text('error_code'),
        errorMessage: text('error_message'),
        logExcerpt: text('log_excerpt'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('compose_stack_operations_idempotency_uidx')
            .on(table.stackId, table.idempotencyKey)
            .where(sql`${table.idempotencyKey} is not null`),
        uniqueIndex('compose_stack_operations_active_uidx')
            .on(table.stackId)
            .where(sql`${table.status} = 'running'`),
        index('compose_stack_operations_stack_created_idx').on(
            table.stackId,
            table.createdAt
        ),
        index('compose_stack_operations_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'compose_stack_operations_action_check',
            sql`${table.action} in ('create', 'update', 'adopt', 'up', 'down', 'redeploy', 'git_sync')`
        ),
        check(
            'compose_stack_operations_status_check',
            sql`${table.status} in ('running', 'succeeded', 'partial', 'failed', 'refused')`
        ),
    ]
)

export type ComposeStackRow = typeof composeStacks.$inferSelect
export type NewComposeStackRow = typeof composeStacks.$inferInsert
export type ComposeStackOperationRow =
    typeof composeStackOperations.$inferSelect
export type NewComposeStackOperationRow =
    typeof composeStackOperations.$inferInsert
export type {
    ComposeStackOperationAction,
    ComposeStackOperationStatus,
    ComposeStackServiceResult,
    ComposeStackStatus,
}
