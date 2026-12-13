import { jsonb, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/**
 * The operator-driven scheduling lifecycle of one cluster node (D01 Feature 1):
 * `active` accepts new workloads, `paused` keeps the running ones and accepts
 * no new ones, `draining` stops scheduling AND moves the running ones away.
 *
 * ── WHY A ROW PER NODE, KEYED BY THE REGISTRY ID ──────────────────────────
 * The engine's swarm availability (`cluster_nodes` sweep, `docker node ls`)
 * says what the node IS; this row says what an OPERATOR decided, when, and on
 * the basis of which preview. A drain the operator never asked for (engine
 * default, old bare `cluster.drainNode` call) leaves no row — the row's
 * absence means "never previewed/applied through this surface", exactly like
 * `ai_runtime_control`'s missing-row factory state.
 *
 * `node_id` is the `cluster_nodes.nodeId` when the node is enrolled; an
 * engine-only node that was never enrolled carries its swarm id instead, with
 * `swarm_node_id` null. The linkage is semantic, not a hard FK — the same
 * choice `node_network_config` makes for its standalone-node reason.
 *
 * ── WHY THE PREVIEW AND ITS TOKEN LIVE HERE ───────────────────────────────
 * "Preview first, confirm second" is only enforceable if the preview the
 * operator confirmed is the preview that gets applied. The preview call
 * stores the snapshot it showed and the SHA-256 hash of the single-use token
 * it returned; the apply call verifies the hash, the action and the node,
 * the expiry and that the token was not consumed. The raw token is never
 * stored.
 */
export const nodeDrainStateEnum = pgEnum('node_drain_state', [
    'active',
    'paused',
    'draining',
])

export const nodeDrainStates = pgTable('node_drain_states', {
    /** `cluster_nodes.nodeId`, or the swarm id for a node that was never enrolled. */
    nodeId: text('node_id').primaryKey(),
    /** The engine's swarm id for the node, when known; null for an engine-only row keyed by it. */
    swarmNodeId: text('swarm_node_id'),
    /** The last APPLIED lifecycle state. The factory state (no row) is `active`. */
    state: nodeDrainStateEnum('state').default('active').notNull(),
    /** The state the last apply replaced; null before the first apply. */
    previousState: nodeDrainStateEnum('previous_state'),
    /** The last applied action: `drain` | `pause` | `activate`; null before any apply. */
    lastAction: text('last_action'),
    /** Who applied `lastAction`; the audit trail beside the outbox event. */
    lastActorUserId: text('last_actor_user_id'),
    /** When `lastAction` was applied; null before any apply. */
    lastAppliedAt: timestamp('last_applied_at', { withTimezone: true }),
    /** The action the pending (unconsumed) preview token authorises. */
    pendingAction: text('pending_action'),
    /** SHA-256 of the token the last preview returned; the raw token is never stored. */
    pendingTokenHash: text('pending_token_hash'),
    /** When the pending token stops being usable. */
    pendingTokenExpiresAt: timestamp('pending_token_expires_at', {
        withTimezone: true,
    }),
    /** When the pending token was consumed by a successful apply. */
    pendingTokenConsumedAt: timestamp('pending_token_consumed_at', {
        withTimezone: true,
    }),
    /**
     * The exact preview the last preview call returned (affected services,
     * replacement capacity, refusals), so the applied decision can be audited
     * against what the operator saw. Shape owned by the fleet nodes contract.
     */
    previewSnapshot: jsonb('preview_snapshot').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
        .defaultNow()
        .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
        .defaultNow()
        .notNull()
        .$onUpdate(() => new Date()),
})

export type NodeDrainStateRow = typeof nodeDrainStates.$inferSelect
export type NewNodeDrainStateRow = typeof nodeDrainStates.$inferInsert
