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
import { sql } from 'drizzle-orm'

import { services } from '@deployer/nest-schema/global/project/deployment'

/**
 * DEPLOY-080 / PROJ-164: the durable record of a RUN — one row per cascade or preview graph,
 * with the resolved per-dependency modes and the resources the run owns.
 *
 * The per-deployment executor (`deployFromManifest`) is unchanged; a run only decides WHICH
 * deployments to create, in which order, and with which links. Persisting it before the first
 * wave is enqueued is what makes teardown idempotent and restart-safe: the run can be found and
 * released even when the process that started it is gone.
 */
export const deploymentRuns = pgTable(
    'deployment_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** `cascade` (a dependency-ordered stack deploy) or `preview` (a per-preview graph). */
        kind: text('kind').notNull(),
        rootServiceId: uuid('root_service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        environment: text('environment').notNull(),
        /** running | succeeded | failed | torn_down */
        status: text('status').notNull().default('running'),
        /**
         * The RESOLVED run plan consumed from the preview resolver / dependency graph: dependency
         * keys, modes, ordering and the resolved links. Never re-resolved here.
         */
        plan: jsonb('plan').$type<Record<string, unknown>>().notNull(),
        /** Who asked: `{ userId }` or `{ systemActor }` (a webhook/schedule has no user). */
        actor: jsonb('actor').$type<Record<string, unknown>>(),
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('deployment_runs_root_created_idx').on(
            table.rootServiceId,
            table.createdAt
        ),
        index('deployment_runs_status_created_idx').on(
            table.status,
            table.createdAt
        ),
    ]
)

/**
 * The resource ledger of a run: one row per dependency, owned or reused.
 *
 * `resource_id` is UNIQUE among live owned rows: two preview runs can never be routed to the same
 * owned resource, even when they start in the same instant — the database refuses the second claim
 * instead of the application hoping a check won a race. Teardown sets `released_at`, which both
 * frees the name and makes a repeated teardown a no-op instead of a second destructive action.
 */
export const deploymentRunResources = pgTable(
    'deployment_run_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runId: uuid('run_id')
            .notNull()
            .references(() => deploymentRuns.id, { onDelete: 'cascade' }),
        /** The key the plan uses for this dependency (`db`, `api`, `web`). */
        dependencyKey: text('dependency_key').notNull(),
        /** shared | staging | isolated | ephemeral | external */
        mode: text('mode').notNull(),
        /** True when THIS run created the resource and therefore owns its teardown. */
        owned: boolean('owned').notNull().default(false),
        /** Derived (`preview-<run>-<key>`) or resolved by the plan. */
        resourceId: text('resource_id'),
        /** The deployment this run created for the dependency, when it created one. */
        deploymentId: uuid('deployment_id'),
        /** Idempotent teardown marker: set once, released resources are not owned again. */
        releasedAt: timestamp('released_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('deployment_run_resources_run_idx').on(table.runId),
        uniqueIndex('deployment_run_resources_run_key_idx').on(
            table.runId,
            table.dependencyKey
        ),
        // PROJ-164: one live owner per resource name. Partial, because a released resource is free.
        uniqueIndex('deployment_run_resources_live_owned_idx')
            .on(table.resourceId)
            .where(sql`"owned" and "released_at" is null`),
    ]
)
