import { sql } from 'drizzle-orm'
import {
    check,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { projects } from '../project/deployment'

import { deployments } from './deployment'

/**
 * Operator-controlled runtime capability policies.
 *
 * A row sets the runtime features and workload scopes a target may use, plus the
 * procedures denied outright. Each policy applies at exactly one scope —
 * organization, project or deployment — and the CHECK keeps `scope_ref` equal to
 * that target id so the lookup key and the row can never disagree.
 *
 * ── WHY REVISION ────────────────────────────────────────────────────────────
 * Two operators editing one policy is normal during an incident. Every write
 * names the revision it read; a stale write is refused instead of silently
 * overwriting the other person's change.
 *
 * ── WHY JSONB ARRAYS WITHOUT ENUM CHECKS ────────────────────────────────────
 * The feature/scope vocabularies live in the runtime-app contract and can grow;
 * the database enforces that the columns ARE arrays, while the BFF validates
 * members against the contract at the boundary.
 */
export type RuntimeCapabilityPolicyScopeKind =
    'organization' | 'project' | 'deployment'

export const runtimeCapabilityPolicies = pgTable(
    'runtime_capability_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. The repository always stamps and filters it. */
        organizationId: text('organization_id').notNull(),
        scopeKind: text('scope_kind')
            .$type<RuntimeCapabilityPolicyScopeKind>()
            .notNull(),
        /** The organization id, project id or deployment id as text. */
        scopeRef: text('scope_ref').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        deploymentId: uuid('deployment_id').references(() => deployments.id, {
            onDelete: 'cascade',
        }),
        allowedFeatures: jsonb('allowed_features').$type<string[]>().notNull(),
        deniedProcedures: jsonb('denied_procedures')
            .$type<string[]>()
            .notNull()
            .default([]),
        allowedScopes: jsonb('allowed_scopes').$type<string[]>().notNull(),
        /** Optimistic concurrency: a write names the revision it read. */
        revision: integer('revision').notNull().default(1),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_capability_policies_org_scope_uidx').on(
            table.organizationId,
            table.scopeKind,
            table.scopeRef
        ),
        check(
            'runtime_capability_policies_scope_kind_check',
            sql`${table.scopeKind} IN ('organization', 'project', 'deployment')`
        ),
        check(
            'runtime_capability_policies_revision_check',
            sql`${table.revision} >= 1`
        ),
        check(
            'runtime_capability_policies_scope_check',
            sql`(
                (${table.scopeKind} = 'organization'
                    AND ${table.projectId} IS NULL
                    AND ${table.deploymentId} IS NULL
                    AND ${table.scopeRef} = ${table.organizationId})
                OR (${table.scopeKind} = 'project'
                    AND ${table.projectId} IS NOT NULL
                    AND ${table.deploymentId} IS NULL
                    AND ${table.scopeRef} = ${table.projectId}::text)
                OR (${table.scopeKind} = 'deployment'
                    AND ${table.deploymentId} IS NOT NULL
                    AND ${table.projectId} IS NULL
                    AND ${table.scopeRef} = ${table.deploymentId}::text)
            )`
        ),
        check(
            'runtime_capability_policies_allowed_features_array_check',
            sql`jsonb_typeof(${table.allowedFeatures}) = 'array'`
        ),
        check(
            'runtime_capability_policies_denied_procedures_array_check',
            sql`jsonb_typeof(${table.deniedProcedures}) = 'array'`
        ),
        check(
            'runtime_capability_policies_allowed_scopes_array_check',
            sql`jsonb_typeof(${table.allowedScopes}) = 'array'`
        ),
    ]
)

export type RuntimeCapabilityPolicyRow =
    typeof runtimeCapabilityPolicies.$inferSelect
export type RuntimeCapabilityPolicyInsert =
    typeof runtimeCapabilityPolicies.$inferInsert
