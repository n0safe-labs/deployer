import { sql } from 'drizzle-orm'
import {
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

/**
 * G03: runtime-app secret grants and short-lived secret leases.
 *
 * Grants decide whether a scope may read or rotate a named secret reference
 * (and whether step-up confirmation is required). Leases record an issued
 * read/rotate action for a deployment/workload. Neither table stores secret
 * values.
 */

export const runtimeAppSecretGrants = pgTable(
    'runtime_app_secret_grants',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        serviceId: uuid('service_id'),
        secretRef: text('secret_ref').notNull(),
        allowRead: boolean('allow_read').default(true).notNull(),
        allowRotate: boolean('allow_rotate').default(true).notNull(),
        allowWrite: boolean('allow_write').default(false).notNull(),
        stepUpRequired: boolean('step_up_required').default(false).notNull(),
        deploymentId: text('deployment_id'),
        pathPrefix: text('path_prefix'),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        rotationIntervalSeconds: integer('rotation_interval_seconds'),
        revision: integer('revision').default(1).notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_secret_grants_scope_ref_uidx').on(
            table.organizationId,
            sql`COALESCE(${table.projectId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            sql`COALESCE(${table.environmentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            sql`COALESCE(${table.serviceId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            table.secretRef
        ),
        index('runtime_app_secret_grants_org_ref_idx').on(
            table.organizationId,
            table.secretRef
        ),
        index('runtime_app_secret_grants_org_ref_expires_idx').on(
            table.organizationId,
            table.secretRef,
            table.expiresAt
        ),
        index('runtime_app_secret_grants_org_service_deployment_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId
        ),
        check(
            'runtime_app_secret_grants_secret_ref_check',
            sql`char_length(${table.secretRef}) BETWEEN 1 AND 300`
        ),
        check(
            'runtime_app_secret_grants_path_prefix_check',
            sql`${table.pathPrefix} IS NULL OR char_length(${table.pathPrefix}) <= 300`
        ),
        check(
            'runtime_app_secret_grants_rotation_interval_seconds_check',
            sql`${table.rotationIntervalSeconds} IS NULL OR ${table.rotationIntervalSeconds} > 0`
        ),
        check(
            'runtime_app_secret_grants_revision_check',
            sql`${table.revision} >= 1`
        ),
    ]
)

export type RuntimeAppSecretKind =
    | 'environment_variable'
    | 'secret_reference'
    | 'external_provider'
    | 'platform_secret'
    | 'app_owned'
export type RuntimeAppSecretAction = 'read' | 'rotate'
export type RuntimeAppSecretLeaseStatus =
    'active' | 'used' | 'expired' | 'revoked' | 'failed'

export const runtimeAppSecretLeases = pgTable(
    'runtime_app_secret_leases',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        secretRef: text('secret_ref').notNull(),
        secretKind: text('secret_kind').$type<RuntimeAppSecretKind>().notNull(),
        secretVersion: integer('secret_version'),
        bindingId: uuid('binding_id'),
        action: text('action').$type<RuntimeAppSecretAction>().notNull(),
        status: text('status')
            .$type<RuntimeAppSecretLeaseStatus>()
            .default('active')
            .notNull(),
        issuedAt: timestamp('issued_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        usedAt: timestamp('used_at', { withTimezone: true }),
        reason: text('reason'),
        metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_secret_leases_scope_ref_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.secretRef,
            table.action,
            table.status
        ),
        index('runtime_app_secret_leases_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        index('runtime_app_secret_leases_binding_idx').on(table.bindingId),
        check(
            'runtime_app_secret_leases_secret_kind_check',
            sql`${table.secretKind} IN ('environment_variable', 'secret_reference', 'external_provider', 'platform_secret', 'app_owned')`
        ),
        check(
            'runtime_app_secret_leases_secret_version_check',
            sql`${table.secretVersion} IS NULL OR ${table.secretVersion} >= 1`
        ),
        check(
            'runtime_app_secret_leases_action_check',
            sql`${table.action} IN ('read', 'rotate')`
        ),
        check(
            'runtime_app_secret_leases_status_check',
            sql`${table.status} IN ('active', 'used', 'expired', 'revoked', 'failed')`
        ),
    ]
)

export type RuntimeAppSecretGrantRow =
    typeof runtimeAppSecretGrants.$inferSelect
export type RuntimeAppSecretGrantInsert =
    typeof runtimeAppSecretGrants.$inferInsert
export type RuntimeAppSecretLeaseRow =
    typeof runtimeAppSecretLeases.$inferSelect
export type RuntimeAppSecretLeaseInsert =
    typeof runtimeAppSecretLeases.$inferInsert
