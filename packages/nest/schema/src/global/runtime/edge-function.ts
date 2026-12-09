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

import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'

/**
 * Edge functions: one deployable unit outside the container path.
 *
 * ── WHY A VERSION TABLE ────────────────────────────────────────────────────
 * A deploy must send exactly what was reviewed, and a rollback must be able to
 * name a version that is no longer the current edit. `edge_functions` holds the
 * CURRENT definition (version, row_version); `edge_function_versions` is the
 * append-only snapshot every deploy actually sends. An edit bumps `version` and
 * writes one snapshot in the same transaction, so the ledger can never point at
 * a version whose source was overwritten.
 *
 * ── WHY EVERY ATTEMPT IS A ROW ─────────────────────────────────────────────
 * The provider may be absent. A deploy that cannot reach one must say so
 * instead of leaving the screen green. `edge_function_deployments` records every
 * attempt, including refusals (`not_configured`) and failures, with the typed
 * reason. Only an `outcome = 'deployed'` row is allowed to advance
 * `deployed_version` / `deployed_at`; a refusal leaves the previous deployed
 * version untouched.
 *
 * ── WHY ENV VALUES ARE NOT HERE ────────────────────────────────────────────
 * `env_refs` stores `{ key, secretRef }` only: the environment NAME and the
 * reference to a secret, never the secret value. The provider resolves the
 * reference it already has access to; this table, its snapshots and the deploy
 * ledger can be read without exposing a credential.
 */

export const EDGE_FUNCTION_RUNTIMES = [
    'javascript',
    'wasm',
    'container',
] as const
export type EdgeFunctionRuntime = (typeof EDGE_FUNCTION_RUNTIMES)[number]

export const EDGE_FUNCTION_SOURCE_KINDS = ['inline', 'artifact_ref'] as const
export type EdgeFunctionSourceKind = (typeof EDGE_FUNCTION_SOURCE_KINDS)[number]

export const EDGE_FUNCTION_DEPLOY_ACTIONS = ['deploy', 'rollback'] as const
export type EdgeFunctionDeployAction =
    (typeof EDGE_FUNCTION_DEPLOY_ACTIONS)[number]

export const EDGE_FUNCTION_DEPLOYMENT_OUTCOMES = [
    'deployed',
    'refused',
    'failed',
] as const
export type EdgeFunctionDeploymentOutcome =
    (typeof EDGE_FUNCTION_DEPLOYMENT_OUTCOMES)[number]

/** `invalid_target` is the service's own refusal, before any provider call. */
export const EDGE_FUNCTION_REASON_CODES = [
    'not_configured',
    'provider_unreachable',
    'provider_rejected',
    'invalid_response',
    'invalid_target',
] as const
export type EdgeFunctionReasonCode = (typeof EDGE_FUNCTION_REASON_CODES)[number]

/** An environment variable NAME plus an optional secret reference. Never a value. */
export type EdgeFunctionEnvRef = {
    readonly key: string
    readonly secretRef: string | null
}

export const edgeFunctions = pgTable(
    'edge_functions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. Every repository read and write stamps/filters it. */
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        /** Null for a project-level function; a service function always has both. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'set null',
        }),
        name: text('name').notNull(),
        /** Stable within the project: the deploy route and the screen link use it. */
        slug: text('slug').notNull(),
        runtime: text('runtime').notNull(),
        /** URL path the function answers; always starts with `/`. */
        route: text('route').notNull(),
        /** Lowercase hostname from an existing ingress publication. */
        domain: text('domain').notNull(),
        sourceKind: text('source_kind').notNull(),
        /** Inline source text, or a reference into the artifact store. */
        source: text('source').notNull(),
        /**
         * `{ key, secretRef }[]`. References only: the provider resolves them and
         * no secret value is ever stored, returned or copied into a snapshot.
         */
        envRefs: jsonb('env_refs')
            .$type<EdgeFunctionEnvRef[]>()
            .notNull()
            .default([]),
        /** Current definition version. An edit of source/env/route/domain bumps it. */
        version: integer('version').notNull().default(1),
        /** Last version the provider confirmed; null until a deploy succeeds. */
        deployedVersion: integer('deployed_version'),
        deployedAt: timestamp('deployed_at', { withTimezone: true }),
        /** Optimistic concurrency for two editors. */
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('edge_functions_project_slug_uq').on(
            table.projectId,
            table.slug
        ),
        index('edge_functions_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        index('edge_functions_project_idx').on(table.projectId),
        index('edge_functions_service_idx').on(table.serviceId),
        check(
            'edge_functions_runtime_check',
            sql`${table.runtime} in ('javascript', 'wasm', 'container')`
        ),
        check(
            'edge_functions_source_kind_check',
            sql`${table.sourceKind} in ('inline', 'artifact_ref')`
        ),
        check('edge_functions_route_check', sql`${table.route} like '/%'`),
        check(
            'edge_functions_domain_lowercase_check',
            sql`${table.domain} = lower(${table.domain})`
        ),
        check('edge_functions_version_check', sql`${table.version} >= 1`),
        check(
            'edge_functions_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'edge_functions_env_refs_array_check',
            sql`jsonb_typeof(${table.envRefs}) = 'array'`
        ),
    ]
)

export const edgeFunctionVersions = pgTable(
    'edge_function_versions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        functionId: uuid('function_id')
            .notNull()
            .references(() => edgeFunctions.id, { onDelete: 'cascade' }),
        /** The `edge_functions.version` this snapshot was taken at. */
        version: integer('version').notNull(),
        runtime: text('runtime').notNull(),
        route: text('route').notNull(),
        domain: text('domain').notNull(),
        sourceKind: text('source_kind').notNull(),
        source: text('source').notNull(),
        envRefs: jsonb('env_refs')
            .$type<EdgeFunctionEnvRef[]>()
            .notNull()
            .default([]),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('edge_function_versions_function_version_uq').on(
            table.functionId,
            table.version
        ),
        check(
            'edge_function_versions_version_check',
            sql`${table.version} >= 1`
        ),
    ]
)

/**
 * The deploy/rollback ledger.
 *
 * `outcome` is mandatory for every attempt, including a refusal, so the screen
 * can never infer success from an empty ledger. `reason_code` is null only for
 * `deployed`.
 */
export const edgeFunctionDeployments = pgTable(
    'edge_function_deployments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        functionId: uuid('function_id')
            .notNull()
            .references(() => edgeFunctions.id, { onDelete: 'cascade' }),
        version: integer('version').notNull(),
        action: text('action').notNull(),
        outcome: text('outcome').notNull(),
        reasonCode: text('reason_code'),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        actor: text('actor'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('edge_function_deployments_function_created_idx').on(
            table.functionId,
            table.createdAt
        ),
        check(
            'edge_function_deployments_action_check',
            sql`${table.action} in ('deploy', 'rollback')`
        ),
        check(
            'edge_function_deployments_outcome_check',
            sql`${table.outcome} in ('deployed', 'refused', 'failed')`
        ),
        check(
            'edge_function_deployments_reason_code_check',
            sql`${table.reasonCode} is null or ${table.reasonCode} in ('not_configured', 'provider_unreachable', 'provider_rejected', 'invalid_response', 'invalid_target')`
        ),
        check(
            'edge_function_deployments_version_check',
            sql`${table.version} >= 1`
        ),
    ]
)

export type EdgeFunctionRow = typeof edgeFunctions.$inferSelect
export type NewEdgeFunctionRow = typeof edgeFunctions.$inferInsert
export type EdgeFunctionVersionRow = typeof edgeFunctionVersions.$inferSelect
export type NewEdgeFunctionVersionRow = typeof edgeFunctionVersions.$inferInsert
export type EdgeFunctionDeploymentRow =
    typeof edgeFunctionDeployments.$inferSelect
export type NewEdgeFunctionDeploymentRow =
    typeof edgeFunctionDeployments.$inferInsert
