import { sql } from 'drizzle-orm'
import {
    boolean,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/** How a panel renders its series. */
export type DashboardPanelKind = 'line' | 'stat' | 'table'

/** How a panel folds the samples in one step. */
export type DashboardPanelAggregation = 'avg' | 'min' | 'max' | 'sum'

/**
 * Observability dashboards: a saved view and the queries it is made of.
 *
 * ── WHY A DASHBOARD IS A ROW, NOT A PAGE ──────────────────────────────────
 * A dashboard is the set of questions one operator asks repeatedly, named and
 * shared, so the console can render it without a code change. It owns only the
 * view (`timeRangeSeconds`, `stepSeconds`) and a stable identity; the panels
 * below it are the queries. `isDefault` is a partial unique index, so exactly
 * one dashboard — or none — is opened by default.
 *
 * ── WHY A PANEL IS A QUERY, NOT A WIDGET LAYOUT ───────────────────────────
 * `metric`, `serviceId`, `aggregation` and `stepSeconds` are the query; `kind`
 * and `options` only decide how the answer is drawn. Keeping the query in
 * columns (rather than inside `options`) is what lets the BFF validate a panel
 * and the evaluator reuse it without parsing presentation data.
 *
 * `stepSeconds` null means "use the dashboard's step". That is the only
 * inheritance in the model: changing the dashboard's resolution moves every
 * panel that did not pin its own, without rewriting the panels.
 *
 * `serviceId` is a soft reference, not a foreign key. A saved view is the
 * operator's work; a deleted service must not silently delete the panel that
 * was watching it. The panel renders "service gone" until it is repointed.
 *
 * These rows are platform infrastructure, not tenant rows: they carry no
 * `organization_id`.
 */
export const observabilityDashboards = pgTable(
    'observability_dashboards',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The label an operator sees in the dashboard switcher. */
        name: text('name').notNull(),
        description: text('description'),
        /** Default window for every panel that does not override it. */
        timeRangeSeconds: integer('time_range_seconds').notNull().default(3600),
        /** Default resolution for every panel that does not override it. */
        stepSeconds: integer('step_seconds').notNull().default(60),
        /** At most one row is true; the partial unique index enforces it. */
        isDefault: boolean('is_default').notNull().default(false),
        /** Better Auth user id of the creator; a label, not an FK. */
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // One default view at most: the same pattern as the default escalation
        // policy (a unique index that only covers the true rows).
        uniqueIndex('observability_dashboards_default_key')
            .on(table.isDefault)
            .where(sql`${table.isDefault} = true`),
    ]
)

/**
 * One saved query on a dashboard.
 *
 * `position` is the reading order and is the only ordering the console uses;
 * it is not unique, so a reorder can write every row in one pass and settle on
 * the final values rather than tripping a transient collision.
 */
export const observabilityDashboardPanels = pgTable(
    'observability_dashboard_panels',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        dashboardId: uuid('dashboard_id')
            .notNull()
            .references(() => observabilityDashboards.id, {
                onDelete: 'cascade',
            }),
        title: text('title').notNull(),
        /** How the answer is drawn, not what is asked. */
        kind: text('kind').$type<DashboardPanelKind>().notNull(),
        /** The metric key the panel reads. */
        metric: text('metric').notNull(),
        /** Soft reference: a deleted service must not delete the saved view. */
        serviceId: uuid('service_id'),
        aggregation: text('aggregation')
            .$type<DashboardPanelAggregation>()
            .notNull()
            .default('avg'),
        /** Null means "use the dashboard's step". */
        stepSeconds: integer('step_seconds'),
        /** Reading order within the dashboard; 0-based. */
        position: integer('position').notNull().default(0),
        /** Presentation-only knobs (unit, legend, thresholds, …). */
        options: jsonb('options')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // The dashboard read: its panels, already in display order.
        index('observability_dashboard_panels_dashboard_position_idx').on(
            table.dashboardId,
            table.position
        ),
    ]
)
