import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Partition-tolerant island mode transition ledger (I07 F4, H09).
 *
 * One row records each state change detected for a node from its swarm roster
 * reachability: `connected`, `degraded` or `islanded`. `unknown` is never
 * persisted — an empty or unreadable roster is a refusal to claim health, not a
 * state transition. Counts are non-negative and bounded by the node roster at
 * observation time; `details` carries the stale peer list and partition class
 * (never credentials or peer secrets).
 */
export const ISLAND_MODE_TRANSITION_STATES = [
    'connected',
    'degraded',
    'islanded',
] as const

export type IslandModeTransitionState =
    (typeof ISLAND_MODE_TRANSITION_STATES)[number]

export const islandModeTransitions = pgTable(
    'island_mode_transitions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        nodeId: text('node_id').notNull(),
        state: text('state').$type<IslandModeTransitionState>().notNull(),
        previousState:
            text('previous_state').$type<IslandModeTransitionState>(),
        rosterPeerCount: integer('roster_peer_count').notNull(),
        reachablePeerCount: integer('reachable_peer_count').notNull(),
        quorumRequired: integer('quorum_required'),
        reason: text('reason').notNull(),
        details: jsonb('details')
            .$type<Record<string, unknown>>()
            .notNull()
            .default(sql`'{}'::jsonb`),
        observedAt: timestamp('observed_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('island_mode_transitions_org_node_observed_idx').on(
            table.organizationId,
            table.nodeId,
            table.observedAt
        ),
        check(
            'island_mode_transitions_state_check',
            sql`${table.state} IN ('connected', 'degraded', 'islanded')`
        ),
        check(
            'island_mode_transitions_previous_state_check',
            sql`${table.previousState} IS NULL OR ${table.previousState} IN ('connected', 'degraded', 'islanded')`
        ),
        check(
            'island_mode_transitions_roster_peer_count_check',
            sql`${table.rosterPeerCount} >= 0`
        ),
        check(
            'island_mode_transitions_reachable_peer_count_check',
            sql`${table.reachablePeerCount} >= 0`
        ),
        check(
            'island_mode_transitions_quorum_required_check',
            sql`${table.quorumRequired} IS NULL OR ${table.quorumRequired} >= 0`
        ),
        check(
            'island_mode_transitions_organization_id_check',
            sql`char_length(${table.organizationId}) BETWEEN 1 AND 64`
        ),
        check(
            'island_mode_transitions_node_id_check',
            sql`char_length(${table.nodeId}) BETWEEN 1 AND 200`
        ),
        check(
            'island_mode_transitions_reason_check',
            sql`char_length(${table.reason}) BETWEEN 1 AND 1000`
        ),
        check(
            'island_mode_transitions_details_check',
            sql`jsonb_typeof(${table.details}) = 'object' AND pg_column_size(${table.details}) <= 32768`
        ),
    ]
)

export type IslandModeTransitionRow = typeof islandModeTransitions.$inferSelect
export type IslandModeTransitionInsert =
    typeof islandModeTransitions.$inferInsert
