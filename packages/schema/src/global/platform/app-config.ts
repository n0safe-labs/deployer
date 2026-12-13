import {
    bigint,
    index,
    integer,
    pgTable,
    text,
    timestamp,
} from 'drizzle-orm/pg-core'

/**
 * Application configuration store.
 *
 * Key-value table for runtime-configurable application settings
 * that were previously environment variables (e.g. GitHub OAuth).
 * Values are JSON-encoded strings.
 */
export const appConfig = pgTable(
    'app_config',
    {
        key: text('key').primaryKey(),
        value: text('value').notNull(),
        description: text('description'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedBy: text('updated_by'),
    },
    (table) => [index('app_config_key_idx').on(table.key)]
)

/**
 * Capacity plans.
 *
 * A project points at one row; the deploy, seat and service paths read the same
 * numbers. The table is deliberately a plain record — no billing provider, no
 * subscription state — so an installation without billing still enforces a
 * capacity decision and an operator can edit a row directly.
 *
 * The seed values live in `PROJECT_PLAN_CATALOG` in `@deployer/contracts-entities`
 * so the UI and the migration cannot disagree about what `free` means.
 *
 * Declared beside `app_config` (and exported through the package's existing
 * platform/app-config subpath) so a plan is reachable on the schema graph
 * without a new package export.
 */
export const platformPlans = pgTable(
    'platform_plans',
    {
        id: text('id').primaryKey(),
        name: text('name').notNull(),
        description: text('description'),
        /** People on one project, owner included. */
        seats: integer('seats').notNull(),
        /** Projects one owner may hold, archived projects excluded. */
        projects: integer('projects').notNull(),
        /** Services (roots and sub-services) one project may hold. */
        services: integer('services').notNull(),
        /** Queued + running deployments one project may hold at once. */
        concurrency: integer('concurrency').notNull(),
        /** Deployment attempts one project may create in a calendar month. */
        deploysPerMonth: integer('deploys_per_month').notNull(),
        /** Measured volume + build-artifact bytes one project may hold. */
        storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [index('platform_plans_name_idx').on(table.name)]
)
