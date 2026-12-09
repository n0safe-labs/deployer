import { sql } from 'drizzle-orm'
import {
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * The region-failover decision ledger.
 *
 * A decision is recorded whether the platform PLANNED a move or REFUSED one.
 * The row is evidence, not a queue: nothing here executes a workload move, and
 * `status = 'executed'` is written only after an operator follows the DR
 * runbook and the workload is observed in the target region.
 *
 * `environment_id` and `project_id` have no foreign keys on purpose: the
 * environments and projects tables belong to the project service, and a ledger
 * row must survive the deletion of the scope it describes.
 */
export const regionFailoverDecisions = pgTable(
    'region_failover_decisions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        environmentId: uuid('environment_id'),
        projectId: uuid('project_id'),
        fromRegion: text('from_region').notNull(),
        toRegion: text('to_region'),
        /** planned | refused | executed | failed */
        status: text('status').notNull(),
        /** Why a decision was refused or failed (`policy-disabled`, `no-healthy-target`, …). */
        code: text('code'),
        reason: text('reason'),
        /** The planner input, so a later reader can reproduce the decision. */
        policy: jsonb('policy')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        decidedAt: timestamp('decided_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('region_failover_decisions_environment_decided_idx').on(
            table.environmentId,
            table.decidedAt.desc()
        ),
        check(
            'region_failover_decisions_status_check',
            sql`${table.status} in ('planned', 'refused', 'executed', 'failed')`
        ),
    ]
)

export type RegionFailoverDecisionRow =
    typeof regionFailoverDecisions.$inferSelect
export type RegionFailoverDecisionInsert =
    typeof regionFailoverDecisions.$inferInsert
