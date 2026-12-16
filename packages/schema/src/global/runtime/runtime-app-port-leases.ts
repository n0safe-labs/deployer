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

/**
 * G04: node-scoped runtime port leases.
 */

export type RuntimePortLeaseProtocol = 'tcp' | 'udp'
export type RuntimePortLeaseStatus = 'active' | 'released' | 'expired'

export const runtimePortLeases = pgTable(
    'runtime_port_leases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        nodeId: text('node_id').notNull(),
        processId: uuid('process_id'),
        port: integer('port').notNull(),
        protocol: text('protocol').$type<RuntimePortLeaseProtocol>().notNull(),
        status: text('status')
            .$type<RuntimePortLeaseStatus>()
            .default('active')
            .notNull(),
        reason: text('reason'),
        releasedAt: timestamp('released_at', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_port_leases_active_node_port_uidx')
            .on(table.nodeId, table.port, table.protocol)
            .where(sql`${table.status} = 'active'`),
        index('runtime_port_leases_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        index('runtime_port_leases_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runtime_port_leases_protocol_check',
            sql`${table.protocol} IN ('tcp', 'udp')`
        ),
        check(
            'runtime_port_leases_status_check',
            sql`${table.status} IN ('active', 'released', 'expired')`
        ),
        check(
            'runtime_port_leases_port_check',
            sql`${table.port} BETWEEN 1 AND 65535`
        ),
    ]
)

export type RuntimePortLeaseRow = typeof runtimePortLeases.$inferSelect
export type RuntimePortLeaseInsert = typeof runtimePortLeases.$inferInsert
