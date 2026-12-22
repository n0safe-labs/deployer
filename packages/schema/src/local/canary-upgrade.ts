import {
    index,
    integer,
    sqliteTable,
    text,
    uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/**
 * Pull-by-agent canary self-upgrade journal for this node.
 *
 * `canary_upgrade_rollout` is the rollout head (signed target, pre-authorized
 * rollback, preflight snapshot, wave order); `canary_upgrade_agent_step` is the
 * per-node progress; `canary_upgrade_event` is the ordered audit trail; and
 * `canary_upgrade_signing_key` is the node-local Ed25519 key that signs targets
 * and rollback authorizations. None of these rows are a decision source — the
 * rollout status and steps are, and every transition is persisted before a
 * port side effect runs.
 */

export type CanaryRolloutOrderRecord = {
    canary: string[]
    remaining: string[]
}

export type CanaryJsonRecord = Record<string, unknown>

export const canaryUpgradeRollout = sqliteTable(
    'canary_upgrade_rollout',
    {
        id: text('id').primaryKey(),
        targetVersion: text('target_version').notNull(),
        channel: text('channel').notNull(),
        previousVersion: text('previous_version'),
        signedTargetJson: text('signed_target_json', {
            mode: 'json',
        })
            .$type<CanaryJsonRecord>()
            .notNull(),
        status: text('status', {
            enum: [
                'planned',
                'control_plane_rolling',
                'canary_published',
                'canary_soaking',
                'remaining_agents_rolling',
                'succeeded',
                'rolled_back',
                'failed',
            ],
        })
            .notNull()
            .default('planned'),
        canaryNodeId: text('canary_node_id').notNull(),
        soakStartedAt: text('soak_started_at'),
        soakEndsAt: text('soak_ends_at'),
        preauthorizedRollbackJson: text('preauthorized_rollback_json', {
            mode: 'json',
        }).$type<CanaryJsonRecord>(),
        preflightJson: text('preflight_json', { mode: 'json' })
            .$type<CanaryJsonRecord>()
            .notNull(),
        rolloutOrderJson: text('rollout_order_json', { mode: 'json' })
            .$type<CanaryRolloutOrderRecord>()
            .notNull(),
        failureCode: text('failure_code'),
        failureReason: text('failure_reason'),
        soakMs: integer('soak_ms').notNull(),
        createdAt: text('created_at').notNull(),
        updatedAt: text('updated_at').notNull(),
    },
    (table) => [
        index('canary_upgrade_rollout_updated_at_idx').on(table.updatedAt),
    ]
)

export const canaryUpgradeAgentStep = sqliteTable(
    'canary_upgrade_agent_step',
    {
        id: text('id').primaryKey(),
        rolloutId: text('rollout_id').notNull(),
        nodeId: text('node_id').notNull(),
        wave: text('wave', { enum: ['canary', 'agents'] }).notNull(),
        status: text('status', {
            enum: [
                'pending',
                'target_published',
                'pulling',
                'pulled',
                'healthy',
                'failed',
                'rolled_back',
            ],
        })
            .notNull()
            .default('pending'),
        fromVersion: text('from_version'),
        toVersion: text('to_version').notNull(),
        detail: text('detail'),
        createdAt: text('created_at').notNull(),
        updatedAt: text('updated_at').notNull(),
    },
    (table) => [
        uniqueIndex('canary_upgrade_agent_step_rollout_node_uidx').on(
            table.rolloutId,
            table.nodeId
        ),
    ]
)

export const canaryUpgradeEvent = sqliteTable(
    'canary_upgrade_event',
    {
        id: text('id').primaryKey(),
        rolloutId: text('rollout_id').notNull(),
        seq: integer('seq').notNull(),
        at: text('at').notNull(),
        kind: text('kind').notNull(),
        detailJson: text('detail_json', {
            mode: 'json',
        }).$type<CanaryJsonRecord>(),
    },
    (table) => [
        uniqueIndex('canary_upgrade_event_rollout_seq_uidx').on(
            table.rolloutId,
            table.seq
        ),
    ]
)

export const canaryUpgradeSigningKey = sqliteTable(
    'canary_upgrade_signing_key',
    {
        kid: text('kid').primaryKey(),
        algorithm: text('algorithm').notNull().default('Ed25519'),
        publicKeyJwkJson: text('public_key_jwk_json', {
            mode: 'json',
        })
            .$type<CanaryJsonRecord>()
            .notNull(),
        privateKeyPem: text('private_key_pem').notNull(),
        active: integer('active').notNull().default(1),
        createdAt: text('created_at').notNull(),
    },
    (table) => [index('canary_upgrade_signing_key_active_idx').on(table.active)]
)

export type CanaryUpgradeRolloutRow = typeof canaryUpgradeRollout.$inferSelect
export type CanaryUpgradeAgentStepRow =
    typeof canaryUpgradeAgentStep.$inferSelect
export type CanaryUpgradeEventRow = typeof canaryUpgradeEvent.$inferSelect
export type CanaryUpgradeSigningKeyRow =
    typeof canaryUpgradeSigningKey.$inferSelect
