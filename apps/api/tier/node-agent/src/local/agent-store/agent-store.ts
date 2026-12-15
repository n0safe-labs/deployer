import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type {
    AuditCheckpoint,
    MeshRosterEvent,
} from '@deployer/node-agent-contracts'

import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's local store could not be read or written. */
export class AgentStoreError extends domainError(
    'AgentStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's local store failed during ${this.operation}`
    }
}

export type AgentIdentity = {
    readonly nodeId: string
    readonly createdAt: number
}
/** One replicated setting: the API writes it here, gossip carries it to the other agents. */
export type StoredSetting = {
    readonly key: string
    readonly value: string
    readonly updatedAt: number
    /** The counter half of the writer's hybrid logical clock (NET-076): orders two writes in one millisecond. */
    readonly counter: number
    /** The per-key compare-and-set revision (NET-049). Zero on a row written without one. */
    readonly revision: number
    /** The node that signed the value. Empty for a row written before settings were signed. */
    readonly writer: string
    /** Ed25519 signature over the canonical content, base64url. Empty for an unsigned legacy row. */
    readonly signature: string
}
/** The answer to a compare-and-set: the new row, or the row that made the expectation stale. */
export type SettingWriteResult =
    | { readonly applied: true; readonly setting: StoredSetting }
    | { readonly applied: false; readonly current: StoredSetting | null }

export type StoredCredential = {
    readonly secret: string
    readonly swarmId: string | null
    /** When the current secret was installed: the rotation epoch, so an older rotation never wins. */
    readonly installedAt: number
    /** The secret being rotated out, still accepted until `previousValidUntil`. Null outside a rotation. */
    readonly previousSecret: string | null
    /** Epoch ms; the previous secret is refused from here on. Null when there is none. */
    readonly previousValidUntil: number | null
}
export type StoredNodeConfig = {
    readonly config: string
    readonly updatedAt: number
}

/** One join token this node refuses, by the id it carries and not by its bytes (F-10). */
export type StoredJoinTokenRejection = {
    readonly jti: string
    readonly kind: 'revoked' | 'used'
    /** The token's own expiry: past it the refusal is unnecessary, because the token is refused anyway. */
    readonly expiresAt: number
}

/**
 * One replicated roster block, as this node stores it. `blocked: false` is a tombstone, kept so the unblock outranks the
 * block it lifts on every member instead of being re-learned from a node that has not converged yet.
 */
export type StoredBlock = {
    readonly nodeId: string
    readonly blocked: boolean
    /** The writer's clock, epoch ms: the newest entry per node id wins. */
    readonly updatedAt: number
    /** The member that wrote the entry. Empty on a row migrated from the pre-replication blocklist. */
    readonly by: string
    /** The capable members that cosigned the block. */
    readonly approvedBy: readonly string[]
}

/** The admission this member holds (NET-075): what it is, what it may reach and when it stops being a member. */
export type StoredAdmission = {
    readonly nodeId: string
    readonly kind: 'node' | 'operator'
    readonly scope: readonly string[]
    readonly issuedAt: number
    /** Epoch ms; null means no expiry. */
    readonly expiresAt: number | null
    readonly issuer: string
}

/** One workload credential projection entry (F01): hash and claims metadata only, never plaintext. */
export type StoredWorkloadCredential = {
    readonly credentialId: string
    readonly tokenHash: string
    readonly organizationId: string
    readonly projectId: string
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly nodeId: string
    readonly scopes: readonly string[]
    readonly status: 'active' | 'retiring' | 'revoked'
    readonly generation: number
    /** Epoch ms. */
    readonly issuedAt: number
    /** Epoch ms. */
    readonly expiresAt: number
    readonly rotatedFrom: string | null
    /** Epoch ms; set when rotation retires this credential. */
    readonly overlapExpiresAt: number | null
    /** Epoch ms. */
    readonly revokedAt: number | null
}

export type AgentStoreShape = {
    /**
     * This node's id: generated on first boot and the same ever after.
     *
     * `seedId` only decides the id of a store that has none yet (a dev pin, a test). Once the row exists the store wins,
     * so removing the pin later does not turn the node into a different node.
     */
    readonly identity: (
        seedId?: string
    ) => Effect.Effect<AgentIdentity, AgentStoreError>
    /** The credential this node's agent answers to: its own until it joins a swarm, then the swarm's. */
    readonly credential: () => Effect.Effect<StoredCredential, AgentStoreError>
    /** Adopts a swarm's credential, replacing the standalone one. A join: any earlier rotation is dropped. */
    readonly installCredential: (
        secret: string,
        swarmId: string | null
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Rotates the credential in place: the current secret becomes the previous one, accepted until `validUntil`. The
     * swarm id is untouched — a rotation never moves a node between swarms. `installedAt` is the epoch, kept exact when
     * adopting a rotation learned from a peer.
     */
    readonly rotateCredential: (
        secret: string,
        validUntil: number,
        installedAt?: number,
        previousSecret?: string
    ) => Effect.Effect<void, AgentStoreError>
    /** The agents this node is meant to join, kept across restarts so a restarted agent rejoins by itself. */
    readonly seeds: () => Effect.Effect<readonly string[], AgentStoreError>
    readonly addSeed: (address: string) => Effect.Effect<void, AgentStoreError>
    /** A roster setting this agent acts on (the API publishes them; `node.doors` is the first). */
    readonly setting: (
        key: string
    ) => Effect.Effect<string | undefined, AgentStoreError>
    readonly settings: () => Effect.Effect<
        readonly StoredSetting[],
        AgentStoreError
    >
    /** `updatedAt` defaults to now; gossip passes the writer's clock so the newest value wins. */
    readonly putSetting: (
        key: string,
        value: string,
        updatedAt?: number,
        writer?: string,
        signature?: string,
        counter?: number,
        revision?: number
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Per-key compare-and-set (NET-049): stores the signed envelope only when the current revision is exactly
     * `expectedRevision` (`null` meaning "the key must not exist"). A stale expectation is refused with the row that was
     * there, so a writer never overwrites a value it did not read.
     */
    readonly compareAndSetSetting: (
        expectedRevision: number | null,
        setting: {
            readonly key: string
            readonly value: string
            readonly updatedAt: number
            readonly counter: number
            readonly revision: number
            readonly writer: string
            readonly signature: string
        }
    ) => Effect.Effect<SettingWriteResult, AgentStoreError>
    /** Removes one setting. Used to drop a node's local copy of a secret when a member is revoked (NET-007). */
    readonly deleteSetting: (
        key: string
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Records a join token as refused for good (F-10): `revoked` by an operator, or `used` because it was redeemed. The
     * key is the token's `jti`, never the token, so the row says nothing about the credential a v1 token used to carry.
     * Returns `false` when it was already recorded, which is what makes a replay race lose.
     */
    readonly rejectJoinToken: (
        rejection: StoredJoinTokenRejection
    ) => Effect.Effect<boolean, AgentStoreError>
    /** Why this `jti` is refused, or undefined when it is not. Expired rows are ignored, not trusted. */
    readonly joinTokenRejection: (
        jti: string,
        now: number
    ) => Effect.Effect<
        StoredJoinTokenRejection['kind'] | undefined,
        AgentStoreError
    >
    /** Every refusal still in force: what gossip publishes. */
    readonly joinTokenRejections: (
        now: number
    ) => Effect.Effect<readonly StoredJoinTokenRejection[], AgentStoreError>
    /** Drops refusals whose token has expired: the list stays bounded by what was issued, not by time passed. */
    readonly pruneJoinTokenRejections: (
        now: number
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Nodes this agent refuses: it forgets them and absorbs nothing they gossip, whatever credential they hold. Unlike a
     * revoked join token, a block outlives the token, so a revoked node cannot rejoin by minting a new one.
     *
     * The block is a replicated roster entry, not a local list: `by` names the writer and `approvedBy` carries the
     * cosigners, so gossip can propagate the block (and the unblock that lifts it) to every member.
     */
    readonly blockNode: (
        nodeId: string,
        by?: string,
        approvedBy?: readonly string[]
    ) => Effect.Effect<void, AgentStoreError>
    readonly unblockNode: (
        nodeId: string,
        by?: string
    ) => Effect.Effect<void, AgentStoreError>
    readonly blockedNodes: () => Effect.Effect<
        readonly string[],
        AgentStoreError
    >
    /** Every replicated block entry, tombstones included: what gossip publishes and the status exposes. */
    readonly blockEntries: () => Effect.Effect<
        readonly StoredBlock[],
        AgentStoreError
    >
    /** Merges one entry from gossip: the newest stamp per node id wins, in both directions. Returns whether it was stored. */
    readonly putBlockEntry: (
        entry: StoredBlock
    ) => Effect.Effect<boolean, AgentStoreError>
    /** The admission this member holds, or null when it joined before admissions existed. */
    readonly admission: () => Effect.Effect<
        StoredAdmission | null,
        AgentStoreError
    >
    readonly putAdmission: (
        admission: StoredAdmission
    ) => Effect.Effect<void, AgentStoreError>
    /** Forgets the local admission: a revoke (or a re-join that replaces it). */
    readonly deleteAdmission: () => Effect.Effect<void, AgentStoreError>
    /**
     * The audit trail (NET-078): a grow-only map of signed, hash-chained entries. Appending an entry that already exists
     * changes nothing and returns `false`, which is what makes a gossip receiver idempotent.
     */
    readonly appendEvent: (
        event: MeshRosterEvent
    ) => Effect.Effect<boolean, AgentStoreError>
    readonly events: () => Effect.Effect<
        readonly MeshRosterEvent[],
        AgentStoreError
    >
    /** Pins every actor's chain head, so a pruned trail can still be verified from its cut-off. */
    readonly putCheckpoint: (
        checkpoint: AuditCheckpoint
    ) => Effect.Effect<void, AgentStoreError>
    readonly checkpoints: () => Effect.Effect<
        readonly AuditCheckpoint[],
        AgentStoreError
    >
    /**
     * This node's configuration, as JSON, or null while the node has never been configured.
     *
     * Written only through `node.configure`, so a node is created by a write to its database — never by a variable in its
     * environment. Local: unlike `settings`, it is never gossiped.
     */
    readonly nodeConfig: () => Effect.Effect<
        StoredNodeConfig | null,
        AgentStoreError
    >
    readonly putNodeConfig: (
        config: string,
        updatedAt?: number
    ) => Effect.Effect<void, AgentStoreError>
    /** A durable secret this agent generated (the WireGuard private key, the overlay address salt). */
    readonly secret: (
        name: string
    ) => Effect.Effect<string | undefined, AgentStoreError>
    readonly putSecret: (
        name: string,
        value: string
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Stores a secret only when the name is absent, and says whether this call stored it. Two concurrent first uses of
     * a generated key (a settings write and a gossip view on a fresh node) therefore converge on one key, not two.
     */
    readonly putSecretIfAbsent: (
        name: string,
        value: string
    ) => Effect.Effect<boolean, AgentStoreError>
    /** Drops a secret this agent generated (NET-062: the overlay identity of a revoked member is removed). */
    readonly deleteSecret: (
        name: string
    ) => Effect.Effect<void, AgentStoreError>
    /**
     * Replaces the node's workload credential projection with one synced
     * snapshot, transactionally, and records the sync instant. Rows a snapshot
     * no longer names are dropped; revoked rows arrive explicitly as revoked.
     */
    readonly replaceWorkloadCredentials: (
        credentials: readonly StoredWorkloadCredential[],
        syncedAt: number
    ) => Effect.Effect<void, AgentStoreError>
    readonly workloadCredentials: () => Effect.Effect<
        readonly StoredWorkloadCredential[],
        AgentStoreError
    >
    readonly workloadCredential: (
        credentialId: string
    ) => Effect.Effect<StoredWorkloadCredential | null, AgentStoreError>
    /** Null until the node has received its first credential projection snapshot. */
    readonly workloadCredentialSyncState: () => Effect.Effect<
        { readonly syncedAt: number } | null,
        AgentStoreError
    >
    /** A read that touches nothing: the readiness probe's "the file is open and answers". */
    readonly ping: () => Effect.Effect<void, AgentStoreError>
    readonly close: () => Effect.Effect<void>
}

/**
 * Schema steps, applied in order and recorded in `PRAGMA user_version`. A step is never edited once shipped: a change
 * is a new step, so every node, whatever version it last ran, reaches the same schema.
 */
const MIGRATIONS: readonly string[] = [
    `CREATE TABLE identity (id INTEGER PRIMARY KEY CHECK (id = 1), node_id TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE credential (id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL, swarm_id TEXT, installed_at INTEGER NOT NULL);
   CREATE TABLE seeds (address TEXT PRIMARY KEY, added_at INTEGER NOT NULL);`,
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);`,
    `CREATE TABLE revoked_tokens (token TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);`,
    `CREATE TABLE node_config (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL, updated_at INTEGER NOT NULL);`,
    `CREATE TABLE secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL, created_at INTEGER NOT NULL);`,
    `CREATE TABLE blocked_nodes (node_id TEXT PRIMARY KEY, blocked_at INTEGER NOT NULL);`,
    // A rotation keeps the secret it replaces for a grace window, so a peer that has not learned the new one yet still
    // opens its connection.
    `ALTER TABLE credential ADD COLUMN previous_secret TEXT;
   ALTER TABLE credential ADD COLUMN previous_valid_until INTEGER;`,
    // F-01: every replicated setting records who signed it. A pre-signing row keeps two empty strings and is refused by
    // a peer's ingest check rather than silently trusted.
    `ALTER TABLE settings ADD COLUMN writer TEXT NOT NULL DEFAULT '';
   ALTER TABLE settings ADD COLUMN signature TEXT NOT NULL DEFAULT '';`,
    // NET-075: the member's own admission (kind, scope, expiry). The audit of issue/redeem/revoke lives in the signed
    // roster audit trail (NET-078), not in a second log.
    `CREATE TABLE admission (id INTEGER PRIMARY KEY CHECK (id = 1), node_id TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER, issuer TEXT NOT NULL);`,
    // F-11: a block is a replicated roster entry, so the local list becomes a row with its writer, cosigners and stamp,
    // and an unblock is a tombstone rather than a delete. Existing blocks migrate as legacy rows (`by` empty).
    `CREATE TABLE roster_blocks (
       node_id TEXT PRIMARY KEY, blocked INTEGER NOT NULL, updated_at INTEGER NOT NULL,
       by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '[]');
   INSERT OR IGNORE INTO roster_blocks (node_id, blocked, updated_at, by)
       SELECT node_id, 1, blocked_at, '' FROM blocked_nodes;
   DROP TABLE blocked_nodes;`,
    // NET-076: the hybrid logical clock's counter and NET-049's revision, both part of what a writer signs. A row written
    // before them keeps 0, which is exactly how the merge orders it (oldest of its millisecond).
    `ALTER TABLE settings ADD COLUMN counter INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE settings ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;`,
    // NET-078: the audit trail. `(actor, seq)` is the key, so the same entry arriving twice is a no-op and an actor's
    // chain can never fork; the payload is a digest, never the value.
    `CREATE TABLE audit_events (
       actor TEXT NOT NULL, seq INTEGER NOT NULL, prev TEXT NOT NULL, kind TEXT NOT NULL,
       subject TEXT NOT NULL, payload_hash TEXT NOT NULL, issued_at INTEGER NOT NULL,
       public_key TEXT NOT NULL, hash TEXT NOT NULL, signature TEXT NOT NULL,
       PRIMARY KEY (actor, seq));
   CREATE TABLE audit_checkpoints (digest TEXT PRIMARY KEY, heads TEXT NOT NULL, created_at INTEGER NOT NULL);`,
    // F-10: a join token is refused by its `jti`, and for two reasons: an operator revoked it, or a first redemption spent
    // it. The old table keyed rows by the whole token, which only ever held a v1 token — and a v1 token carried the swarm
    // secret, so it is refused as malformed after this migration anyway. Dropping it loses nothing worth keeping.
    `CREATE TABLE join_token_rejections (
       jti TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('revoked', 'used')),
       expires_at INTEGER NOT NULL, recorded_at INTEGER NOT NULL);
   DROP TABLE IF EXISTS revoked_tokens;`,
    // F01: workload credential projection synced from the runtime over the admin socket. Hashes and claims only, never
    // the plaintext token. The sync-state row distinguishes "never synced" from "unknown credential".
    `CREATE TABLE workload_credentials (
       credential_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, organization_id TEXT NOT NULL,
       project_id TEXT NOT NULL, workload_id TEXT NOT NULL, service_id TEXT NOT NULL,
       deployment_id TEXT NOT NULL, environment TEXT NOT NULL, node_id TEXT NOT NULL,
       scopes TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('active', 'retiring', 'revoked')),
       generation INTEGER NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
       rotated_from TEXT, overlap_expires_at INTEGER, revoked_at INTEGER, synced_at INTEGER NOT NULL);
   CREATE INDEX workload_credentials_token_hash_idx ON workload_credentials (token_hash);
   CREATE INDEX workload_credentials_workload_idx ON workload_credentials (workload_id, status);
   CREATE TABLE workload_credential_sync_state (
       id INTEGER PRIMARY KEY CHECK (id = 1), synced_at INTEGER NOT NULL);`,
]

function migrate(handle: SqliteHandle): void {
    const row = handle.prepare('PRAGMA user_version').get() as {
        user_version: number
    }
    for (
        let version = row.user_version;
        version < MIGRATIONS.length;
        version += 1
    ) {
        handle.exec('BEGIN')
        try {
            handle.exec(MIGRATIONS[version] ?? '')
            handle.exec(`PRAGMA user_version = ${String(version + 1)}`)
            handle.exec('COMMIT')
        } catch (error) {
            handle.exec('ROLLBACK')
            throw error
        }
    }
}

const attempt = <A>(operation: string, run: () => A) =>
    Effect.try({
        try: run,
        catch: (cause) => new AgentStoreError({ operation, cause }),
    })

/** One replicated block row, written as-is: the caller already decided that its stamp wins. */
function putBlock(handle: SqliteHandle, entry: StoredBlock): void {
    handle
        .prepare(
            `INSERT INTO roster_blocks (node_id, blocked, updated_at, by, approved_by) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (node_id) DO UPDATE SET blocked = excluded.blocked, updated_at = excluded.updated_at,
               by = excluded.by, approved_by = excluded.approved_by`
        )
        .run(
            entry.nodeId,
            entry.blocked ? 1 : 0,
            entry.updatedAt,
            entry.by,
            JSON.stringify(entry.approvedBy)
        )
}

/** A local write is always newer than the row it replaces, even when both land in the same millisecond. */
function nextBlockStamp(
    handle: SqliteHandle,
    nodeId: string,
    now: () => number
): number {
    const row = handle
        .prepare('SELECT updated_at FROM roster_blocks WHERE node_id = ?')
        .get(nodeId) as { updated_at: number } | undefined
    return Math.max(now(), (row?.updated_at ?? -1) + 1)
}

/** One workload credential projection row as SQLite holds it. */
type WorkloadCredentialSqlRow = {
    readonly credential_id: string
    readonly token_hash: string
    readonly organization_id: string
    readonly project_id: string
    readonly workload_id: string
    readonly service_id: string
    readonly deployment_id: string
    readonly environment: string
    readonly node_id: string
    readonly scopes: string
    readonly status: string
    readonly generation: number
    readonly issued_at: number
    readonly expires_at: number
    readonly rotated_from: string | null
    readonly overlap_expires_at: number | null
    readonly revoked_at: number | null
}

/** A damaged scopes value reads as none rather than admitting scopes the row does not hold. */
function parseScopes(raw: string): readonly string[] {
    try {
        const value: unknown = JSON.parse(raw)
        return Array.isArray(value)
            ? value.filter(
                  (scope): scope is string => typeof scope === 'string'
              )
            : []
    } catch {
        return []
    }
}

function workloadCredentialFromRow(
    row: WorkloadCredentialSqlRow
): StoredWorkloadCredential {
    return {
        credentialId: row.credential_id,
        tokenHash: row.token_hash,
        organizationId: row.organization_id,
        projectId: row.project_id,
        workloadId: row.workload_id,
        serviceId: row.service_id,
        deploymentId: row.deployment_id,
        environment: row.environment,
        nodeId: row.node_id,
        scopes: parseScopes(row.scopes),
        status:
            row.status === 'retiring'
                ? 'retiring'
                : row.status === 'revoked'
                  ? 'revoked'
                  : 'active',
        generation: row.generation,
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        rotatedFrom: row.rotated_from,
        overlapExpiresAt: row.overlap_expires_at,
        revokedAt: row.revoked_at,
    }
}

/** The cosigners a row carries. A damaged value reads as none rather than stopping the roster. */
function parseApprovers(raw: string): readonly string[] {
    try {
        const value: unknown = JSON.parse(raw)
        return Array.isArray(value)
            ? value.filter((id): id is string => typeof id === 'string')
            : []
    } catch {
        return []
    }
}

/** Store over an open handle. Separate from `openAgentStore` so a test gives it an in-memory database. */
export function agentStoreOver(
    handle: SqliteHandle,
    now: () => number = () => Date.now()
): AgentStoreShape {
    migrate(handle)

    return {
        identity: (seedId) =>
            attempt('identity', () => {
                const existing = handle
                    .prepare(
                        'SELECT node_id, created_at FROM identity WHERE id = 1'
                    )
                    .get() as
                    { node_id: string; created_at: number } | undefined
                if (existing) {
                    return {
                        nodeId: existing.node_id,
                        createdAt: existing.created_at,
                    }
                }
                const created = {
                    nodeId: seedId ?? `node-${randomUUID()}`,
                    createdAt: now(),
                }
                handle
                    .prepare(
                        'INSERT INTO identity (id, node_id, created_at) VALUES (1, ?, ?)'
                    )
                    .run(created.nodeId, created.createdAt)
                return created
            }),

        credential: () =>
            attempt('credential', () => {
                const existing = handle
                    .prepare(
                        'SELECT secret, swarm_id, installed_at, previous_secret, previous_valid_until FROM credential WHERE id = 1'
                    )
                    .get() as
                    | {
                          secret: string
                          swarm_id: string | null
                          installed_at: number
                          previous_secret: string | null
                          previous_valid_until: number | null
                      }
                    | undefined
                if (existing) {
                    return {
                        secret: existing.secret,
                        swarmId: existing.swarm_id,
                        installedAt: existing.installed_at,
                        previousSecret: existing.previous_secret,
                        previousValidUntil: existing.previous_valid_until,
                    }
                }
                // Standalone: a secret of its own, so nothing can reach the agent until a swarm's credential replaces it.
                const created = {
                    secret: randomBytes(32).toString('base64url'),
                    swarmId: null,
                    installedAt: now(),
                    previousSecret: null,
                    previousValidUntil: null,
                }
                handle
                    .prepare(
                        'INSERT INTO credential (id, secret, swarm_id, installed_at) VALUES (1, ?, NULL, ?)'
                    )
                    .run(created.secret, created.installedAt)
                return created
            }),

        installCredential: (secret, swarmId) =>
            attempt('installCredential', () => {
                // A join starts a new membership, so nothing of an earlier swarm's rotation survives it.
                handle
                    .prepare(
                        `INSERT INTO credential (id, secret, swarm_id, installed_at, previous_secret, previous_valid_until) VALUES (1, ?, ?, ?, NULL, NULL)
             ON CONFLICT (id) DO UPDATE SET secret = excluded.secret, swarm_id = excluded.swarm_id, installed_at = excluded.installed_at,
               previous_secret = NULL, previous_valid_until = NULL`
                    )
                    .run(secret, swarmId, now())
            }),

        rotateCredential: (secret, validUntil, installedAt, previousSecret) =>
            attempt('rotateCredential', () => {
                // The previous secret is the one the caller's cell held, not necessarily the row's: a dev-pinned secret lives in
                // the cell without being written, and rotating it must still leave the old one verifiable during the window.
                handle
                    .prepare(
                        `INSERT INTO credential (id, secret, swarm_id, installed_at, previous_secret, previous_valid_until) VALUES (1, ?, NULL, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET previous_secret = COALESCE(?, credential.secret), previous_valid_until = excluded.previous_valid_until,
               secret = excluded.secret, installed_at = excluded.installed_at`
                    )
                    .run(
                        secret,
                        installedAt ?? now(),
                        previousSecret ?? null,
                        validUntil,
                        previousSecret ?? null
                    )
            }),

        seeds: () =>
            attempt('seeds', () =>
                (
                    handle
                        .prepare(
                            'SELECT address FROM seeds ORDER BY added_at, address'
                        )
                        .all() as { address: string }[]
                ).map((row) => row.address)
            ),

        addSeed: (address) =>
            attempt('addSeed', () => {
                handle
                    .prepare(
                        'INSERT OR IGNORE INTO seeds (address, added_at) VALUES (?, ?)'
                    )
                    .run(address, now())
            }),

        setting: (key) =>
            attempt('setting', () => {
                const row = handle
                    .prepare('SELECT value FROM settings WHERE key = ?')
                    .get(key) as { value: string } | undefined
                return row?.value
            }),

        settings: () =>
            attempt(
                'settings',
                () =>
                    handle
                        .prepare(
                            'SELECT key, value, updated_at, counter, revision, writer, signature FROM settings ORDER BY key'
                        )
                        .all() as {
                        key: string
                        value: string
                        updated_at: number
                        counter: number
                        revision: number
                        writer: string
                        signature: string
                    }[]
            ).pipe(
                Effect.map((rows) =>
                    rows.map((row) => ({
                        key: row.key,
                        value: row.value,
                        updatedAt: row.updated_at,
                        counter: row.counter,
                        revision: row.revision,
                        writer: row.writer,
                        signature: row.signature,
                    }))
                )
            ),

        putSetting: (
            key,
            value,
            updatedAt,
            writer,
            signature,
            counter,
            revision
        ) =>
            attempt('putSetting', () => {
                handle
                    .prepare(
                        `INSERT INTO settings (key, value, updated_at, counter, revision, writer, signature) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
               counter = excluded.counter, revision = excluded.revision,
               writer = excluded.writer, signature = excluded.signature`
                    )
                    .run(
                        key,
                        value,
                        updatedAt ?? now(),
                        counter ?? 0,
                        revision ?? 0,
                        writer ?? '',
                        signature ?? ''
                    )
            }),

        compareAndSetSetting: (expectedRevision, setting) =>
            attempt('compareAndSetSetting', () => {
                const row = handle
                    .prepare(
                        'SELECT key, value, updated_at, counter, revision, writer, signature FROM settings WHERE key = ?'
                    )
                    .get(setting.key) as
                    | {
                          key: string
                          value: string
                          updated_at: number
                          counter: number
                          revision: number
                          writer: string
                          signature: string
                      }
                    | null
                    | undefined
                // `bun:sqlite` answers a missing row with `null`, never `undefined`: a guard on one of them crashes on
                // the other, which is how the first write of a key that did not exist yet failed in the running agent.
                const current: StoredSetting | null =
                    row === null || row === undefined
                        ? null
                        : {
                              key: row.key,
                              value: row.value,
                              updatedAt: row.updated_at,
                              counter: row.counter,
                              revision: row.revision,
                              writer: row.writer,
                              signature: row.signature,
                          }
                const matches =
                    expectedRevision === null
                        ? current === null
                        : current?.revision === expectedRevision
                // The caller signs the revision it expects to install; a mismatch means it read another row than the one
                // this store holds, so the write is the stale one — refuse it instead of relabelling the signature.
                if (
                    !matches ||
                    setting.revision !== (current?.revision ?? 0) + 1
                ) {
                    return { applied: false as const, current }
                }
                handle
                    .prepare(
                        `INSERT INTO settings (key, value, updated_at, counter, revision, writer, signature)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
               counter = excluded.counter, revision = excluded.revision,
               writer = excluded.writer, signature = excluded.signature`
                    )
                    .run(
                        setting.key,
                        setting.value,
                        setting.updatedAt,
                        setting.counter,
                        setting.revision,
                        setting.writer,
                        setting.signature
                    )
                return {
                    applied: true as const,
                    setting: {
                        key: setting.key,
                        value: setting.value,
                        updatedAt: setting.updatedAt,
                        counter: setting.counter,
                        revision: setting.revision,
                        writer: setting.writer,
                        signature: setting.signature,
                    },
                }
            }),

        deleteSetting: (key) =>
            attempt('deleteSetting', () => {
                handle.prepare('DELETE FROM settings WHERE key = ?').run(key)
            }),

        rejectJoinToken: (rejection) =>
            attempt('rejectJoinToken', () => {
                const result = handle
                    .prepare(
                        'INSERT OR IGNORE INTO join_token_rejections (jti, kind, expires_at, recorded_at) VALUES (?, ?, ?, ?)'
                    )
                    .run(
                        rejection.jti,
                        rejection.kind,
                        rejection.expiresAt,
                        now()
                    ) as { readonly changes?: number } | undefined
                if ((result?.changes ?? 0) > 0) return true
                // A token that was already redeemed keeps its `used` row; an explicit revocation is
                // stronger and must still take effect, or the operator's revoke would be a silent no-op.
                if (rejection.kind === 'revoked') {
                    handle
                        .prepare(
                            "UPDATE join_token_rejections SET kind = 'revoked' WHERE jti = ? AND kind != 'revoked'"
                        )
                        .run(rejection.jti)
                }
                return false
            }),

        joinTokenRejection: (jti, at) =>
            attempt('joinTokenRejection', () => {
                const row = handle
                    .prepare(
                        'SELECT kind FROM join_token_rejections WHERE jti = ? AND expires_at > ?'
                    )
                    .get(jti, at) as { kind: string } | null | undefined
                // `bun:sqlite` returns null for no row, `node:sqlite` undefined: both mean "not refused".
                if (row === null || row === undefined) return undefined
                return row.kind === 'revoked' ? 'revoked' : 'used'
            }),

        joinTokenRejections: (at) =>
            attempt('joinTokenRejections', () =>
                (
                    handle
                        .prepare(
                            'SELECT jti, kind, expires_at FROM join_token_rejections WHERE expires_at > ? ORDER BY expires_at'
                        )
                        .all(at) as {
                        jti: string
                        kind: string
                        expires_at: number
                    }[]
                ).map((row) => ({
                    jti: row.jti,
                    kind: row.kind === 'revoked' ? 'revoked' : 'used',
                    expiresAt: row.expires_at,
                }))
            ),

        pruneJoinTokenRejections: (at) =>
            attempt('pruneJoinTokenRejections', () => {
                handle
                    .prepare(
                        'DELETE FROM join_token_rejections WHERE expires_at <= ?'
                    )
                    .run(at)
            }),

        blockNode: (nodeId, by, approvedBy) =>
            attempt('blockNode', () => {
                putBlock(handle, {
                    nodeId,
                    blocked: true,
                    updatedAt: nextBlockStamp(handle, nodeId, now),
                    by: by ?? '',
                    approvedBy: approvedBy ?? [],
                })
            }),

        unblockNode: (nodeId, by) =>
            attempt('unblockNode', () => {
                putBlock(handle, {
                    nodeId,
                    blocked: false,
                    updatedAt: nextBlockStamp(handle, nodeId, now),
                    by: by ?? '',
                    approvedBy: [],
                })
            }),

        blockedNodes: () =>
            attempt('blockedNodes', () =>
                (
                    handle
                        .prepare(
                            'SELECT node_id FROM roster_blocks WHERE blocked = 1 ORDER BY node_id'
                        )
                        .all() as { node_id: string }[]
                ).map((row) => row.node_id)
            ),

        blockEntries: () =>
            attempt('blockEntries', () =>
                (
                    handle
                        .prepare(
                            'SELECT node_id, blocked, updated_at, by, approved_by FROM roster_blocks ORDER BY node_id'
                        )
                        .all() as {
                        node_id: string
                        blocked: number
                        updated_at: number
                        by: string
                        approved_by: string
                    }[]
                ).map((row) => ({
                    nodeId: row.node_id,
                    blocked: row.blocked === 1,
                    updatedAt: row.updated_at,
                    by: row.by,
                    approvedBy: parseApprovers(row.approved_by),
                }))
            ),

        putBlockEntry: (entry) =>
            attempt('putBlockEntry', () => {
                const current = handle
                    .prepare(
                        'SELECT updated_at FROM roster_blocks WHERE node_id = ?'
                    )
                    .get(entry.nodeId) as
                    { updated_at: number } | null | undefined
                // Newest wins, in both directions: an unblock only lands over the block it replaces, and a replayed
                // block never resurrects itself over a newer tombstone.
                if (
                    current !== null &&
                    current !== undefined &&
                    current.updated_at >= entry.updatedAt
                ) {
                    return false
                }
                putBlock(handle, entry)
                return true
            }),

        admission: () =>
            attempt('admission', () => {
                const row = handle
                    .prepare(
                        'SELECT node_id, kind, scope, issued_at, expires_at, issuer FROM admission WHERE id = 1'
                    )
                    .get() as
                    | {
                          node_id: string
                          kind: string
                          scope: string
                          issued_at: number
                          expires_at: number | null
                          issuer: string
                      }
                    | null
                    | undefined
                return row === null || row === undefined
                    ? null
                    : {
                          nodeId: row.node_id,
                          kind: row.kind === 'operator' ? 'operator' : 'node',
                          scope: JSON.parse(row.scope) as string[],
                          issuedAt: row.issued_at,
                          expiresAt: row.expires_at,
                          issuer: row.issuer,
                      }
            }),

        putAdmission: (admission) =>
            attempt('putAdmission', () => {
                handle
                    .prepare(
                        `INSERT INTO admission (id, node_id, kind, scope, issued_at, expires_at, issuer)
                         VALUES (1, ?, ?, ?, ?, ?, ?)
                         ON CONFLICT (id) DO UPDATE SET node_id = excluded.node_id, kind = excluded.kind,
                           scope = excluded.scope, issued_at = excluded.issued_at,
                           expires_at = excluded.expires_at, issuer = excluded.issuer`
                    )
                    .run(
                        admission.nodeId,
                        admission.kind,
                        JSON.stringify(admission.scope),
                        admission.issuedAt,
                        admission.expiresAt,
                        admission.issuer
                    )
            }),

        deleteAdmission: () =>
            attempt('deleteAdmission', () => {
                handle.prepare('DELETE FROM admission WHERE id = 1').run()
            }),

        appendEvent: (event) =>
            attempt('appendEvent', () => {
                const result = handle
                    .prepare(
                        `INSERT OR IGNORE INTO audit_events
               (actor, seq, prev, kind, subject, payload_hash, issued_at, public_key, hash, signature)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                    )
                    .run(
                        event.actor,
                        event.seq,
                        event.prev,
                        event.kind,
                        event.subject,
                        event.payloadHash,
                        event.issuedAt,
                        event.publicKey,
                        event.hash,
                        event.signature
                    ) as { changes?: number | bigint }
                return Number(result.changes ?? 0) > 0
            }),

        events: () =>
            attempt(
                'events',
                () =>
                    handle
                        .prepare(
                            `SELECT actor, seq, prev, kind, subject, payload_hash, issued_at, public_key, hash, signature
               FROM audit_events ORDER BY actor, seq`
                        )
                        .all() as {
                        actor: string
                        seq: number
                        prev: string
                        kind: MeshRosterEvent['kind']
                        subject: string
                        payload_hash: string
                        issued_at: number
                        public_key: string
                        hash: string
                        signature: string
                    }[]
            ).pipe(
                Effect.map((rows) =>
                    rows.map((row): MeshRosterEvent => ({
                        actor: row.actor,
                        seq: row.seq,
                        prev: row.prev,
                        kind: row.kind,
                        subject: row.subject,
                        payloadHash: row.payload_hash,
                        issuedAt: row.issued_at,
                        publicKey: row.public_key,
                        hash: row.hash,
                        signature: row.signature,
                    }))
                )
            ),

        putCheckpoint: (checkpoint) =>
            attempt('putCheckpoint', () => {
                handle
                    .prepare(
                        `INSERT OR REPLACE INTO audit_checkpoints (digest, heads, created_at) VALUES (?, ?, ?)`
                    )
                    .run(
                        checkpoint.digest,
                        JSON.stringify(checkpoint.heads),
                        checkpoint.createdAt
                    )
            }),

        checkpoints: () =>
            attempt(
                'checkpoints',
                () =>
                    handle
                        .prepare(
                            'SELECT digest, heads, created_at FROM audit_checkpoints ORDER BY created_at DESC'
                        )
                        .all() as {
                        digest: string
                        heads: string
                        created_at: number
                    }[]
            ).pipe(
                Effect.map((rows) =>
                    rows.map((row): AuditCheckpoint => ({
                        digest: row.digest,
                        // A row this store wrote is JSON by construction; a corrupt value is not a checkpoint.
                        heads: JSON.parse(
                            row.heads
                        ) as AuditCheckpoint['heads'],
                        createdAt: row.created_at,
                    }))
                )
            ),

        nodeConfig: () =>
            attempt('nodeConfig', () => {
                const row = handle
                    .prepare(
                        'SELECT config, updated_at FROM node_config WHERE id = 1'
                    )
                    .get() as { config: string; updated_at: number } | undefined
                return row
                    ? { config: row.config, updatedAt: row.updated_at }
                    : null
            }),

        putNodeConfig: (config, updatedAt) =>
            attempt('putNodeConfig', () => {
                handle
                    .prepare(
                        `INSERT INTO node_config (id, config, updated_at) VALUES (1, ?, ?)
             ON CONFLICT (id) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`
                    )
                    .run(config, updatedAt ?? now())
            }),

        secret: (name) =>
            attempt('secret', () => {
                const row = handle
                    .prepare('SELECT value FROM secrets WHERE name = ?')
                    .get(name) as { value: string } | undefined
                return row?.value
            }),

        putSecret: (name, value) =>
            attempt('putSecret', () => {
                handle
                    .prepare(
                        `INSERT INTO secrets (name, value, created_at) VALUES (?, ?, ?)
             ON CONFLICT (name) DO UPDATE SET value = excluded.value`
                    )
                    .run(name, value, now())
            }),

        putSecretIfAbsent: (name, value) =>
            attempt('putSecretIfAbsent', () => {
                const result = handle
                    .prepare(
                        'INSERT OR IGNORE INTO secrets (name, value, created_at) VALUES (?, ?, ?)'
                    )
                    .run(name, value, now()) as { changes?: number | bigint }
                return Number(result.changes ?? 0) > 0
            }),

        deleteSecret: (name) =>
            attempt('deleteSecret', () => {
                handle.prepare('DELETE FROM secrets WHERE name = ?').run(name)
            }),

        replaceWorkloadCredentials: (credentials, syncedAt) =>
            attempt('replaceWorkloadCredentials', () => {
                handle.exec('BEGIN')
                try {
                    handle.prepare('DELETE FROM workload_credentials').run()
                    const insert = handle.prepare(
                        `INSERT INTO workload_credentials
             (credential_id, token_hash, organization_id, project_id, workload_id, service_id,
              deployment_id, environment, node_id, scopes, status, generation, issued_at, expires_at,
              rotated_from, overlap_expires_at, revoked_at, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                    )
                    for (const credential of credentials) {
                        insert.run(
                            credential.credentialId,
                            credential.tokenHash,
                            credential.organizationId,
                            credential.projectId,
                            credential.workloadId,
                            credential.serviceId,
                            credential.deploymentId,
                            credential.environment,
                            credential.nodeId,
                            JSON.stringify(credential.scopes),
                            credential.status,
                            credential.generation,
                            credential.issuedAt,
                            credential.expiresAt,
                            credential.rotatedFrom,
                            credential.overlapExpiresAt,
                            credential.revokedAt,
                            syncedAt
                        )
                    }
                    handle
                        .prepare(
                            `INSERT INTO workload_credential_sync_state (id, synced_at) VALUES (1, ?)
             ON CONFLICT (id) DO UPDATE SET synced_at = excluded.synced_at`
                        )
                        .run(syncedAt)
                    handle.exec('COMMIT')
                } catch (error) {
                    handle.exec('ROLLBACK')
                    throw error
                }
            }),

        workloadCredentials: () =>
            attempt('workloadCredentials', () =>
                (
                    handle
                        .prepare(
                            `SELECT credential_id, token_hash, organization_id, project_id, workload_id, service_id,
                deployment_id, environment, node_id, scopes, status, generation, issued_at, expires_at,
                rotated_from, overlap_expires_at, revoked_at
             FROM workload_credentials ORDER BY issued_at, credential_id`
                        )
                        .all() as WorkloadCredentialSqlRow[]
                ).map(workloadCredentialFromRow)
            ),

        workloadCredential: (credentialId) =>
            attempt('workloadCredential', () => {
                const row = handle
                    .prepare(
                        `SELECT credential_id, token_hash, organization_id, project_id, workload_id, service_id,
                deployment_id, environment, node_id, scopes, status, generation, issued_at, expires_at,
                rotated_from, overlap_expires_at, revoked_at
             FROM workload_credentials WHERE credential_id = ?`
                    )
                    .get(credentialId) as
                    WorkloadCredentialSqlRow | null | undefined
                return row === null || row === undefined
                    ? null
                    : workloadCredentialFromRow(row)
            }),

        workloadCredentialSyncState: () =>
            attempt('workloadCredentialSyncState', () => {
                const row = handle
                    .prepare(
                        'SELECT synced_at FROM workload_credential_sync_state WHERE id = 1'
                    )
                    .get() as { synced_at: number } | null | undefined
                return row === null || row === undefined
                    ? null
                    : { syncedAt: row.synced_at }
            }),

        ping: () =>
            attempt('ping', () => {
                handle.prepare('SELECT 1 AS ok').get()
            }),

        close: () =>
            Effect.sync(() => {
                handle.close()
            }),
    }
}

/** Opens (creating the directory with owner-only permissions) the agent's file in `directory` and migrates it. */
export async function openAgentStore(
    directory: string,
    fileName = 'agent.db'
): Promise<AgentStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = `${directory}/${fileName}`
    mkdirSync(dirname(path), { recursive: true })
    const handle = await openSqlite(path)
    // The file holds this node's credential: owner-only, like the directory. A new file is created here, so the chmod
    // runs after the open; the pragmas were already applied by `openSqlite`.
    chmodSync(path, 0o600)
    return agentStoreOver(handle)
}

/** The node's own state, owned by its agent: identity, credential and the swarm it is meant to be part of. */
export class AgentStore extends Context.Service<AgentStore, AgentStoreShape>()(
    'node-agent/AgentStore'
) {}
