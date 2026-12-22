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
 * H02: per-workload process hardening policy (non-root, non-privileged,
 * read-only rootfs, no-new-privileges, RuntimeDefault seccomp, drop ALL caps).
 * Kept separate from runtime_app_process_policies so base quota/exec policy
 * writes and hardening writes stay independently CAS-versioned.
 */
export const runtimeAppProcessHardeningPolicies = pgTable(
    'runtime_app_process_hardening_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        runAsUid: integer('run_as_uid').default(1000).notNull(),
        runAsGid: integer('run_as_gid').default(1000).notNull(),
        privileged: boolean('privileged').default(false).notNull(),
        capabilitiesDrop: jsonb('capabilities_drop')
            .$type<string[]>()
            .default(sql`'["ALL"]'::jsonb`)
            .notNull(),
        capabilitiesAdd: jsonb('capabilities_add')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        readonlyRootfs: boolean('readonly_rootfs').default(true).notNull(),
        noNewPrivileges: boolean('no_new_privileges').default(true).notNull(),
        seccompProfile: text('seccomp_profile')
            .default('RuntimeDefault')
            .notNull(),
        revision: integer('revision').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_process_hardening_policies_workload_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId
        ),
        index('runtime_app_process_hardening_policies_scope_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId
        ),
        check(
            'runtime_app_process_hardening_policies_ids_check',
            sql`${table.runAsUid} > 0 AND ${table.runAsGid} > 0`
        ),
        check(
            'runtime_app_process_hardening_policies_non_privileged_check',
            sql`${table.privileged} = false`
        ),
        check(
            'runtime_app_process_hardening_policies_capabilities_drop_check',
            sql`jsonb_typeof(${table.capabilitiesDrop}) = 'array' AND jsonb_array_length(${table.capabilitiesDrop}) > 0 AND ${table.capabilitiesDrop} @> '["ALL"]'::jsonb`
        ),
        check(
            'runtime_app_process_hardening_policies_capabilities_add_check',
            sql`jsonb_typeof(${table.capabilitiesAdd}) = 'array' AND jsonb_array_length(${table.capabilitiesAdd}) = 0`
        ),
        check(
            'runtime_app_process_hardening_policies_readonly_rootfs_check',
            sql`${table.readonlyRootfs} = true`
        ),
        check(
            'runtime_app_process_hardening_policies_no_new_privileges_check',
            sql`${table.noNewPrivileges} = true`
        ),
        check(
            'runtime_app_process_hardening_policies_seccomp_profile_check',
            sql`${table.seccompProfile} IN ('RuntimeDefault')`
        ),
        check(
            'runtime_app_process_hardening_policies_revision_check',
            sql`${table.revision} >= 1`
        ),
    ]
)

export type RuntimeAppProcessHardeningPolicyRow =
    typeof runtimeAppProcessHardeningPolicies.$inferSelect
export type RuntimeAppProcessHardeningPolicyInsert =
    typeof runtimeAppProcessHardeningPolicies.$inferInsert
