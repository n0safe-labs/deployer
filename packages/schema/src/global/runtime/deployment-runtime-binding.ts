import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { projects, services } from '../project/deployment'

import { deployments } from './deployment'

/**
 * Persisted workload runtime socket-door bindings (G05 F4).
 *
 * One row per (deployment, workload, node): the exact socket/volume/ownership/
 * token contract the runner applied, or the typed refusal/failure that stopped
 * it. The token VALUE never appears here — only its path and mode. `revision`
 * is incremented on every update for optimistic concurrency.
 */
export const DEPLOYMENT_RUNTIME_BINDING_STATUSES = [
    'pending',
    'bound',
    'refused',
    'failed',
] as const
export type DeploymentRuntimeBindingStatus =
    (typeof DEPLOYMENT_RUNTIME_BINDING_STATUSES)[number]

export const deploymentRuntimeBindings = pgTable(
    'deployment_runtime_bindings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'set null',
        }),
        deploymentId: uuid('deployment_id')
            .notNull()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Workload scope (`<serviceId>:<environment>` or deployment workload id). */
        workloadId: text('workload_id').notNull(),
        nodeId: text('node_id').notNull(),
        runnerType: text('runner_type').notNull().default('docker'),
        socketPath: text('socket_path')
            .notNull()
            .default('/run/deployer-runtime/runtime.sock'),
        volumeName: text('volume_name')
            .notNull()
            .default('deployer-node-runtime'),
        uid: integer('uid').notNull().default(1001),
        gid: integer('gid').notNull().default(1001),
        /** Socket file mode, octal stored as integer (0660 = 432). */
        socketMode: integer('socket_mode').notNull().default(432),
        tokenPath: text('token_path')
            .notNull()
            .default('/run/deployer-runtime-token/token'),
        /** Token file mode, octal stored as integer (0400 = 256). */
        tokenMode: integer('token_mode').notNull().default(256),
        status: text('status')
            .$type<DeploymentRuntimeBindingStatus>()
            .notNull()
            .default('pending'),
        refusalCode: text('refusal_code'),
        refusalReason: text('refusal_reason'),
        /** Optimistic revision; every update writes revision + 1. */
        revision: integer('revision').notNull().default(1),
        boundAt: timestamp('bound_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('deployment_runtime_bindings_scope_uidx').on(
            table.deploymentId,
            table.workloadId,
            table.nodeId
        ),
        index('deployment_runtime_bindings_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        index('deployment_runtime_bindings_service_status_idx').on(
            table.serviceId,
            table.status
        ),
        index('deployment_runtime_bindings_node_status_idx').on(
            table.nodeId,
            table.status
        ),
        check(
            'deployment_runtime_bindings_status_check',
            sql`${table.status} IN ('pending', 'bound', 'refused', 'failed')`
        ),
        check(
            'deployment_runtime_bindings_uid_gid_check',
            sql`${table.uid} BETWEEN 1 AND 2147483647 AND ${table.gid} BETWEEN 1 AND 2147483647`
        ),
        check(
            'deployment_runtime_bindings_modes_check',
            sql`${table.socketMode} BETWEEN 1 AND 511 AND ${table.tokenMode} BETWEEN 1 AND 511`
        ),
        check(
            'deployment_runtime_bindings_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'deployment_runtime_bindings_refusal_check',
            sql`${table.status} NOT IN ('refused', 'failed') OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'deployment_runtime_bindings_socket_path_check',
            sql`char_length(${table.socketPath}) > 0 AND char_length(${table.volumeName}) > 0 AND char_length(${table.tokenPath}) > 0`
        ),
    ]
)

export type DeploymentRuntimeBindingRow =
    typeof deploymentRuntimeBindings.$inferSelect
export type DeploymentRuntimeBindingInsert =
    typeof deploymentRuntimeBindings.$inferInsert
