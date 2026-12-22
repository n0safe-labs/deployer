import { sql } from 'drizzle-orm'
import {
    bigint,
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

import { runtimePortLeases } from './runtime-app-port-leases'
import { runtimeAppProcesses } from './runtime-app-processes'

/**
 * H04 F5: persisted dynamic sidecars and public child port publications.
 * Publications reference the node port lease and record ingress
 * exposure/refusal/revocation state.
 */

export type RuntimeAppSidecarStatus =
    'starting' | 'running' | 'stopped' | 'failed' | 'removed'
export type RuntimeAppPortPublicationStatus =
    'allocated' | 'exposed' | 'refused' | 'released' | 'expired'
export type RuntimeAppPortPublicationProtocol = 'tcp' | 'udp'

export const runtimeAppSidecars = pgTable(
    'runtime_app_sidecars',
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
        parentProcessId: uuid('parent_process_id').references(
            () => runtimeAppProcesses.id,
            { onDelete: 'set null' }
        ),
        name: text('name').notNull(),
        image: text('image').notNull(),
        imageDigest: text('image_digest').notNull(),
        command: jsonb('command').$type<string[]>().notNull(),
        spec: jsonb('spec')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        ownershipLabels: jsonb('ownership_labels')
            .$type<Record<string, string>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        status: text('status')
            .$type<RuntimeAppSidecarStatus>()
            .default('starting')
            .notNull(),
        containerId: text('container_id'),
        exitCode: integer('exit_code'),
        restartCount: integer('restart_count').default(0).notNull(),
        pidsLimit: integer('pids_limit').notNull(),
        memoryBytes: bigint('memory_bytes', { mode: 'number' }).notNull(),
        nanoCpus: bigint('nano_cpus', { mode: 'number' }).notNull(),
        diskBytes: bigint('disk_bytes', { mode: 'number' }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        stoppedAt: timestamp('stopped_at', { withTimezone: true }),
        removedAt: timestamp('removed_at', { withTimezone: true }),
        lastError: text('last_error'),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_sidecars_scope_name_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.name
        ),
        index('runtime_app_sidecars_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.status
        ),
        index('runtime_app_sidecars_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        index('runtime_app_sidecars_container_idx').on(table.containerId),
        index('runtime_app_sidecars_parent_process_idx').on(
            table.parentProcessId
        ),
        check(
            'runtime_app_sidecars_status_check',
            sql`${table.status} IN ('starting', 'running', 'stopped', 'failed', 'removed')`
        ),
        check(
            'runtime_app_sidecars_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_sidecars_command_check',
            sql`jsonb_typeof(${table.command}) = 'array'`
        ),
        check(
            'runtime_app_sidecars_spec_check',
            sql`jsonb_typeof(${table.spec}) = 'object'`
        ),
        check(
            'runtime_app_sidecars_ownership_labels_check',
            sql`jsonb_typeof(${table.ownershipLabels}) = 'object'`
        ),
        check(
            'runtime_app_sidecars_restart_count_check',
            sql`${table.restartCount} >= 0`
        ),
        check(
            'runtime_app_sidecars_pids_limit_check',
            sql`${table.pidsLimit} > 0`
        ),
        check(
            'runtime_app_sidecars_memory_bytes_check',
            sql`${table.memoryBytes} > 0`
        ),
        check(
            'runtime_app_sidecars_nano_cpus_check',
            sql`${table.nanoCpus} > 0`
        ),
        check(
            'runtime_app_sidecars_disk_bytes_check',
            sql`${table.diskBytes} > 0`
        ),
    ]
)

export const runtimeAppPortPublications = pgTable(
    'runtime_app_port_publications',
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
        portLeaseId: uuid('port_lease_id')
            .notNull()
            .references(() => runtimePortLeases.id, { onDelete: 'cascade' }),
        processId: uuid('process_id'),
        sidecarId: uuid('sidecar_id').references(() => runtimeAppSidecars.id, {
            onDelete: 'set null',
        }),
        targetPort: integer('target_port').notNull(),
        protocol: text('protocol')
            .$type<RuntimeAppPortPublicationProtocol>()
            .notNull(),
        publicHost: text('public_host'),
        publicPort: integer('public_port').notNull(),
        publicUrl: text('public_url'),
        status: text('status')
            .$type<RuntimeAppPortPublicationStatus>()
            .default('allocated')
            .notNull(),
        ingressProvider: text('ingress_provider'),
        ingressRouteId: uuid('ingress_route_id'),
        ingressRouteName: text('ingress_route_name'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        routeRevokedAt: timestamp('route_revoked_at', { withTimezone: true }),
        revokeRefusalCode: text('revoke_refusal_code'),
        revokeDependency: text('revoke_dependency'),
        revokeManualPath: text('revoke_manual_path'),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        releasedAt: timestamp('released_at', { withTimezone: true }),
        idempotencyKey: text('idempotency_key'),
        requestFingerprint: text('request_fingerprint'),
        metadata: jsonb('metadata')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_port_publications_active_port_uidx')
            .on(table.nodeId, table.publicPort, table.protocol)
            .where(sql`${table.status} IN ('allocated', 'exposed', 'refused')`),
        uniqueIndex('runtime_app_port_publications_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.workloadId,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index('runtime_app_port_publications_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId,
            table.status
        ),
        index('runtime_app_port_publications_lease_idx').on(table.portLeaseId),
        index('runtime_app_port_publications_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runtime_app_port_publications_status_check',
            sql`${table.status} IN ('allocated', 'exposed', 'refused', 'released', 'expired')`
        ),
        check(
            'runtime_app_port_publications_protocol_check',
            sql`${table.protocol} IN ('tcp', 'udp')`
        ),
        check(
            'runtime_app_port_publications_target_port_check',
            sql`${table.targetPort} BETWEEN 1 AND 65535`
        ),
        check(
            'runtime_app_port_publications_public_port_check',
            sql`${table.publicPort} BETWEEN 1 AND 65535`
        ),
        check(
            'runtime_app_port_publications_metadata_check',
            sql`jsonb_typeof(${table.metadata}) = 'object'`
        ),
        check(
            'runtime_app_port_publications_refusal_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

export type RuntimeAppSidecarRow = typeof runtimeAppSidecars.$inferSelect
export type RuntimeAppSidecarInsert = typeof runtimeAppSidecars.$inferInsert
export type RuntimeAppPortPublicationRow =
    typeof runtimeAppPortPublications.$inferSelect
export type RuntimeAppPortPublicationInsert =
    typeof runtimeAppPortPublications.$inferInsert
