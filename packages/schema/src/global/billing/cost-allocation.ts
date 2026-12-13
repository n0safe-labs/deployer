import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { organization } from '../identity/organization'

/**
 * FinOps: the price lists a usage figure is valued with, the cost centres a
 * project is attributed to, and the budgets watched over them (`B08`).
 *
 * ── WHY THE PRICE SHEET IS VERSIONED AND IMMUTABLE ─────────────────────────
 * A showback report must be reproducible. If an operator edited the rate of an
 * active sheet, every past report would silently re-price. A row is therefore
 * never edited after activation; a new version is created and the old one is
 * archived. `effective_from`/`effective_to` are the window a report selects,
 * and `version` is the stable identity a report cites.
 *
 * ── WHY ONE ACTIVE SHEET PER CURRENCY ─────────────────────────────────────
 * Two active sheets for `usd` would make every lookup depend on row order. The
 * partial unique index makes the ambiguity impossible: activating a new sheet
 * is a transaction that archives the previous one first.
 *
 * ── WHY ASSIGNMENTS CARRY A SENTINEL ENVIRONMENT ──────────────────────────
 * A cost centre is usually attributed per project, but a project can have a
 * production and a preview spend attributed to different centres. `'*'` is the
 * explicit "all environments" sentinel; `NULL` would be ambiguous with "not
 * recorded", so it is not used.
 *
 * ── WHY BUDGETS ARE SEPARATE FROM THE LEDGER ──────────────────────────────
 * A budget is an intention (amount, period, thresholds). An alert is a fact
 * that a threshold was crossed, written once per period and threshold. Merging
 * them would lose the distinction between "the budget was edited" and "the
 * alert was observed", and would make a repeated evaluation non-idempotent.
 *
 * Money is integer minor units everywhere: `bigint` in Postgres, never
 * `numeric`/`float`, because a cent must not round. Quantities elsewhere may be
 * fractional; prices may not.
 */

/** The closed price-sheet lifecycle; mirrors the CHECK in migration 0140. */
export type PriceSheetStatus = 'draft' | 'active' | 'archived'

/** The four measured dimensions a rate can price; mirrors the CHECK. */
export type BillingMetric =
    | 'cpu_core_seconds'
    | 'memory_byte_seconds'
    | 'egress_bytes'
    | 'storage_byte_seconds'

/** The scope a budget watches; mirrors the CHECK. */
export type BudgetScope = 'organization' | 'project' | 'cost_centre'

/** The window a budget resets on; mirrors the CHECK. */
export type BudgetPeriod = 'monthly' | 'quarterly' | 'annual'

/** An alert is recorded by evaluation and acknowledged by a person. */
export type BudgetAlertStatus = 'recorded' | 'acknowledged'

/**
 * A versioned price list.
 *
 * ── WHY status IS NOT DERIVED FROM THE DATES ─────────────────────────────
 * `effective_from` can be in the future (a planned rate change) and an archived
 * sheet can still have a window that covers "now". Status is the operator's
 * decision; the dates only describe when the numbers apply. A report selects on
 * `effective_from <= period_end AND (effective_to IS NULL OR effective_to >=
 * period_start)`, then prefers the active row.
 */
export const priceSheet = pgTable(
    'price_sheet',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Stable version number cited by an invoice; unique. */
        version: integer('version').notNull(),
        name: text('name').notNull(),
        /** Lowercase ISO-4217; the partial unique index makes one active sheet. */
        currency: text('currency').notNull(),
        status: text('status')
            .$type<PriceSheetStatus>()
            .notNull()
            .default('draft'),
        /** Inclusive start of the window the rates apply to. */
        effectiveFrom: timestamp('effective_from', { withTimezone: true })
            .defaultNow()
            .notNull(),
        /** Exclusive end of the window; null means "until superseded". */
        effectiveTo: timestamp('effective_to', { withTimezone: true }),
        /** The actor id that created the version; a label, not a foreign key. */
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('price_sheet_version_key').on(table.version),
        // At most one ACTIVE sheet per currency. Archived/draft rows are not
        // constrained so a planned version can coexist with the live one.
        uniqueIndex('price_sheet_active_currency_key')
            .on(table.currency)
            .where(sql`${table.status} = 'active'`),
        check('price_sheet_version_check', sql`${table.version} > 0`),
        check(
            'price_sheet_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'price_sheet_status_check',
            sql`${table.status} IN ('draft', 'active', 'archived')`
        ),
    ]
)

/**
 * One rate inside a price sheet.
 *
 * `unit_size` is the denominator the metric is divided by before multiplying
 * the price: e.g. 1,000,000 for "per MB" of egress, 3600 for "per CPU-hour".
 * Storing it as an integer keeps the conversion exact; a float multiplier here
 * would make two reports disagree in the last cent.
 */
export const priceSheetRate = pgTable(
    'price_sheet_rate',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Deleting a draft sheet removes its rates; an active sheet is archived. */
        priceSheetId: uuid('price_sheet_id')
            .notNull()
            .references(() => priceSheet.id, { onDelete: 'cascade' }),
        metric: text('metric').$type<BillingMetric>().notNull(),
        /** The human unit label (`core-hour`, `GiB`, `GB`); display only. */
        unit: text('unit').notNull(),
        /** How many metric base units one `unit` counts (positive). */
        unitSize: bigint('unit_size', { mode: 'number' }).notNull(),
        /** Price of one `unit` in the sheet's currency, in minor units. */
        priceMinor: bigint('price_minor', { mode: 'number' }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('price_sheet_rate_sheet_metric_key').on(
            table.priceSheetId,
            table.metric
        ),
        check(
            'price_sheet_rate_metric_check',
            sql`${table.metric} IN ('cpu_core_seconds', 'memory_byte_seconds', 'egress_bytes', 'storage_byte_seconds')`
        ),
        check('price_sheet_rate_unit_size_check', sql`${table.unitSize} > 0`),
        check(
            'price_sheet_rate_price_minor_check',
            sql`${table.priceMinor} >= 0`
        ),
    ]
)

/**
 * A named bucket a project's spend is attributed to.
 *
 * `code` is the stable key a finance export groups by; `name` may be renamed.
 * The pair is unique per organization so two centres cannot collide in a report.
 */
export const costCentre = pgTable(
    'cost_centre',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        code: text('code').notNull(),
        description: text('description'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('cost_centre_org_code_key').on(
            table.organizationId,
            table.code
        ),
        index('cost_centre_org_idx').on(table.organizationId),
    ]
)

/**
 * Which cost centre a project (and optionally one environment) belongs to.
 *
 * `'*'` means every environment of the project. A specific environment row
 * takes precedence over the `'*'` row in the resolver; the unique key is the
 * pair `(organization_id, project_id, environment)` so a project cannot be
 * assigned twice to the same environment.
 */
export const costCentreAssignment = pgTable(
    'cost_centre_assignment',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Denormalised for the tenant-scoped read; the centre owns the same org. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        costCentreId: uuid('cost_centre_id')
            .notNull()
            .references(() => costCentre.id, { onDelete: 'cascade' }),
        /** Projects belong to the project service; no local FK. */
        projectId: uuid('project_id').notNull(),
        /** `'*'` is the explicit all-environments sentinel. */
        environment: text('environment').notNull().default('*'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('cost_centre_assignment_org_project_environment_key').on(
            table.organizationId,
            table.projectId,
            table.environment
        ),
        index('cost_centre_assignment_cost_centre_idx').on(table.costCentreId),
    ]
)

/**
 * A spend ceiling watched over a period.
 *
 * ── WHY THE SCOPE CHECK IS IN THE DATABASE ─────────────────────────────────
 * `scope` decides which subject column is meaningful. A row with
 * `scope = 'project'` and no `project_id` would be a budget that can never
 * match spend; the CHECK refuses it rather than letting the evaluator treat it
 * as an organization-wide budget by accident.
 *
 * `thresholds` are percentages of `amount_minor` that trigger an alert, kept
 * sorted by the service. The default `{50,80,100}` mirrors the console's three
 * labels; a custom set is allowed because a team may only care about 90%.
 */
export const budget = pgTable(
    'budget',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        scope: text('scope').$type<BudgetScope>().notNull(),
        /** Set only for `scope = 'project'`. */
        projectId: uuid('project_id'),
        /** Set only for `scope = 'cost_centre'`; preserving the centre blocks deletion. */
        costCentreId: uuid('cost_centre_id').references(() => costCentre.id, {
            onDelete: 'restrict',
        }),
        /** Optional narrowing for a project-scoped budget. */
        environment: text('environment'),
        amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
        currency: text('currency').notNull(),
        period: text('period')
            .$type<BudgetPeriod>()
            .notNull()
            .default('monthly'),
        /** Percentages of `amount_minor` that trigger an alert. */
        thresholds: integer('thresholds')
            .array()
            .notNull()
            .default([50, 80, 100]),
        /** Addresses the evaluator notifies when a threshold is crossed. */
        notifyEmails: text('notify_emails').array().notNull().default([]),
        /** False parks evaluation without deleting the configured ceiling. */
        enabled: boolean('enabled').notNull().default(true),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('budget_org_name_key').on(table.organizationId, table.name),
        // The evaluator reads the enabled budgets of one tenant.
        index('budget_org_enabled_idx').on(table.organizationId, table.enabled),
        check(
            'budget_scope_check',
            sql`${table.scope} IN ('organization', 'project', 'cost_centre')`
        ),
        check('budget_amount_minor_check', sql`${table.amountMinor} >= 0`),
        check('budget_currency_check', sql`${table.currency} ~ '^[a-z]{3}$'`),
        check(
            'budget_period_check',
            sql`${table.period} IN ('monthly', 'quarterly', 'annual')`
        ),
        // Scope decides which subject column is set; a mismatched pair is a row
        // the evaluator would silently ignore, so it is refused here.
        check(
            'budget_scope_subject_check',
            sql`(
                ${table.scope} = 'organization'
                AND ${table.projectId} IS NULL
                AND ${table.costCentreId} IS NULL
            ) OR (
                ${table.scope} = 'project'
                AND ${table.projectId} IS NOT NULL
                AND ${table.costCentreId} IS NULL
            ) OR (
                ${table.scope} = 'cost_centre'
                AND ${table.costCentreId} IS NOT NULL
                AND ${table.projectId} IS NULL
            )`
        ),
    ]
)

/**
 * One threshold crossing, recorded once per budget/period/threshold.
 *
 * ── WHY THE UNIQUE KEY IS THE IDEMPOTENCY ──────────────────────────────────
 * Evaluation runs on a schedule and can be replayed by an operator. The same
 * observed overspend must not produce a second alert (and a second email). The
 * unique key makes a replay a no-op; `acknowledged_*` records that a person
 * saw it without deleting the evidence.
 *
 * `organization_id` is copied from the budget rather than joined: the alert
 * timeline is read by tenant, and a budget deleted with its organization must
 * not leave an unreadable orphan.
 */
export const budgetAlert = pgTable(
    'budget_alert',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        budgetId: uuid('budget_id')
            .notNull()
            .references(() => budget.id, { onDelete: 'cascade' }),
        /** Copied for the tenant timeline; no FK because the alert is immutable. */
        organizationId: text('organization_id').notNull(),
        /** Inclusive start of the budget period the alert belongs to. */
        periodStart: timestamp('period_start', {
            withTimezone: true,
        }).notNull(),
        /** Exclusive end of that period. */
        periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
        thresholdPercent: integer('threshold_percent').notNull(),
        /** The spend observed when the threshold was crossed. */
        observedAmountMinor: bigint('observed_amount_minor', {
            mode: 'number',
        }).notNull(),
        currency: text('currency').notNull(),
        status: text('status')
            .$type<BudgetAlertStatus>()
            .notNull()
            .default('recorded'),
        /** The actor id that acknowledged the alert; null while unread. */
        acknowledgedBy: text('acknowledged_by'),
        acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('budget_alert_budget_period_threshold_key').on(
            table.budgetId,
            table.periodStart,
            table.thresholdPercent
        ),
        // Newest-first alert timeline for one tenant.
        index('budget_alert_org_created_idx').on(
            table.organizationId,
            table.createdAt
        ),
        check(
            'budget_alert_threshold_percent_check',
            sql`${table.thresholdPercent} BETWEEN 1 AND 100`
        ),
        check(
            'budget_alert_observed_amount_minor_check',
            sql`${table.observedAmountMinor} >= 0`
        ),
        check(
            'budget_alert_currency_check',
            sql`${table.currency} ~ '^[a-z]{3}$'`
        ),
        check(
            'budget_alert_status_check',
            sql`${table.status} IN ('recorded', 'acknowledged')`
        ),
    ]
)

export type PriceSheetRow = typeof priceSheet.$inferSelect
export type NewPriceSheetRow = typeof priceSheet.$inferInsert
export type PriceSheetRateRow = typeof priceSheetRate.$inferSelect
export type NewPriceSheetRateRow = typeof priceSheetRate.$inferInsert
export type CostCentreRow = typeof costCentre.$inferSelect
export type NewCostCentreRow = typeof costCentre.$inferInsert
export type CostCentreAssignmentRow = typeof costCentreAssignment.$inferSelect
export type NewCostCentreAssignmentRow =
    typeof costCentreAssignment.$inferInsert
export type BudgetRow = typeof budget.$inferSelect
export type NewBudgetRow = typeof budget.$inferInsert
export type BudgetAlertRow = typeof budgetAlert.$inferSelect
export type NewBudgetAlertRow = typeof budgetAlert.$inferInsert
