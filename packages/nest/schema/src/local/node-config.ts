import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Setup state machine for the node startup protocol.
 *
 * States:
 *   not_started       — Node has never been set up. Setup wizard required.
 *   setup_in_progress — Setup wizard is actively running.
 *   setup_done        — Setup completed successfully. Normal operation.
 *   upgrade_pending   — Setup done, but a version mismatch was detected
 *                       and the upgrade protocol is running.
 *   upgrade_in_progress — Upgrade is actively being applied across the mesh.
 *   upgrade_failed    — Upgrade was attempted but failed. Manual intervention
 *                       or rollback needed.
 */
export type SetupState =
    | 'not_started'
    | 'setup_in_progress'
    | 'setup_done'
    | 'upgrade_pending'
    | 'upgrade_in_progress'
    | 'upgrade_failed'

/**
 * Stores node-level configuration that persists between restarts.
 * Single-row table (id = 1 always).
 * Managed by the local SQLite database — no Postgres required.
 */
export const nodeConfig = sqliteTable('node_config', {
    id: integer('id')
        .primaryKey({ autoIncrement: false })
        .notNull()
        .$default(() => 1),

    /** UUID identifying this node in the mesh */
    nodeId: text('node_id').notNull(),

    /** Bootstrap strategy: "local" or "remote" */
    strategy: text('strategy', { enum: ['local', 'remote'] }).notNull(),

    /**
     * Current state of the node setup protocol.
     * Determines which path the startup coordinator takes.
     * Defaults to "not_started" for fresh installs.
     */
    setupState: text('setup_state', {
        enum: [
            'not_started',
            'setup_in_progress',
            'setup_done',
            'upgrade_pending',
            'upgrade_in_progress',
            'upgrade_failed',
        ],
    })
        .notNull()
        .default('not_started'),

    /**
     * The deployer version (apps/api/package.json) at the time of setup.
     * Compared against mesh peers on every startup to detect version drift.
     * Null on nodes that have never completed setup.
     */
    deployerVersion: text('deployer_version'),

    /**
     * The deployer version (apps/api/package.json) at the time of the
     * last successful upgrade. Compared against deployerVersion to
     * determine whether an upgrade is in progress.
     * Null on nodes that have never been upgraded.
     */
    upgradedAtVersion: text('upgraded_at_version'),

    /** Mesh bootstrap URL snapshot, stored locally for reconnect order */
    meshUrlsSnapshot: text('mesh_urls_snapshot', { mode: 'json' }).$type<
        string[]
    >(),

    /**
     * Stored database URL (null for not-yet-configured nodes).
     *
     * The column holds an `enc:v1:` envelope, not the plaintext URL: the
     * `NodeConfigRepository` seals it with the same crypto helper the app's
     * encrypted Postgres columns use, and opens it on read. A row written before
     * that change is still plaintext and is read as-is until the next write.
     */
    databaseUrl: text('database_url'),

    /**
     * How the global Postgres database is provisioned:
     *   "local"    — the API itself manages a Postgres container via
     *                dockerode (auto-provisioned during setup). The
     *                GlobalDbSupervisorService supervises this container.
     *   "external" — the operator supplied an existing database URL
     *                (SETUP_DATABASE_URL / wizard). NOT supervised —
     *                current probe + startup-guard logic applies.
     *   null       — legacy/unknown (treated as external — no supervision).
     */
    databaseProvisioning: text('database_provisioning', {
        enum: ['local', 'external'],
    }),

    /** ISO-8601 timestamp when the node was first configured (null if not configured) */
    configuredAt: text('configured_at'),

    /**
     * Long-lived peer service token issued by the remote mesh during
     * `consumeJoinGrant`. Presented as `X-Mesh-Internal-Key` on every
     * subsequent peer-to-peer mesh call. Persisted here so the token
     * survives restarts of the local node without re-enrollment.
     * Null on nodes that have not (yet) joined a remote mesh.
     */
    peerServiceToken: text('peer_service_token'),

    /**
     * ISO-8601 timestamp at which `peerServiceToken` stops being accepted
     * by the remote mesh. Used to surface expiring tokens in the UI /
     * healthchecks. Null alongside `peerServiceToken`.
     */
    peerServiceTokenExpiresAt: text('peer_service_token_expires_at'),

    /** ISO-8601 timestamp of last update to this row */
    updatedAt: text('updated_at').notNull(),

    /**
     * The platform secret: what signs the claims one service hands another (system actors) and, later, everything else the
     * platform derives keys from. Generated on this node's first boot, never read from the environment, and handed to nodes
     * that join so every node verifies what the others sign (SEC-100).
     *
     * Null until this node generated or received one.
     */
    platformSecret: text('platform_secret'),

    /** ISO-8601 timestamp when `platformSecret` was generated or last received. Null alongside it. */
    platformSecretUpdatedAt: text('platform_secret_updated_at'),

    /**
     * Which generation `platformSecret` is. The first is 1; a rotation makes the next one current and keeps the old one in
     * `platformSecretPrevious`. It is the key ring's generation and Better Auth's secret version (SEC-101).
     */
    platformSecretGeneration: integer('platform_secret_generation')
        .notNull()
        .default(1),

    /**
     * The earlier generations that are still accepted, newest first. A generation leaves this list only when an operator
     * retires it: sealed rows stay readable under it until they are resealed, so no timer may drop it.
     */
    platformSecretPrevious: text('platform_secret_previous', {
        mode: 'json',
    }).$type<{ generation: number; value: string }[] | null>(),

    /**
     * Scanner configuration as JSON.
     * Stores per-node scanning preferences (auto-scan, scanner types, etc.).
     * Used instead of env var DISABLE_AUTO_SCAN so the config survives restarts.
     * Null = use defaults (auto-scan enabled for trivy).
     *
     * Shape: { autoScan: boolean; scanners: string[] }
     */
    scanConfig: text('scan_config', { mode: 'json' }).$type<{
        autoScan: boolean
        scanners: ('trivy' | 'grype' | 'dive')[]
    } | null>(),

    /**
     * Post-setup hint flags as JSON.
     * Stores which post-setup hints have been dismissed (e.g. "scanning": "dismissed").
     * Null = no hints have been acted upon yet.
     */
    postSetupFlags: text('post_setup_flags', { mode: 'json' }).$type<Record<
        string,
        string
    > | null>(),

    /**
     * Swarm participation config as JSON (decided at setup, editable later):
     * { mode: "create" | "join", policy: "auto" | "manager" | "worker",
     *   advertiseAddr, joinToken, joinAddrs[] } — see
     * `@deployer/contracts-entities` swarm-config.schema.
     *
     * This row is the SINGLE source of truth: setup always writes it (local →
     * create, remote → join) and the engine converges from it. There is no env
     * fallback, and no "off" — the deployer always runs its supervised workloads
     * on Swarm.
     */
    swarmConfig: text('swarm_config', { mode: 'json' }).$type<{
        mode: 'create' | 'join'
        policy: 'auto' | 'manager' | 'worker'
        advertiseAddr: string | null
        joinToken: string | null
        joinAddrs: string[]
    } | null>(),
})

export type NodeConfigRow = typeof nodeConfig.$inferSelect
export type NewNodeConfigRow = typeof nodeConfig.$inferInsert
