import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    RUNTIME_AUDIT_GENESIS_HASH,
    runtimeAuditCheckpointDigest,
    runtimeAuditEventBytes,
    runtimeAuditEventFields,
    runtimeAuditEventHash,
    verifyRuntimeAudit,
    type RuntimeAuditCheckpoint,
    type RuntimeAuditEvent,
    type RuntimeAuditEventInput,
    type RuntimeAuditRetentionApplyResult,
    type RuntimeAuditRetentionRequest,
    type RuntimeAuditRetentionStats,
    type RuntimeAuditVerification,
} from '../../modules/runtime/rules/runtime-audit/runtime-audit'
import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's runtime governance store (audit chain + quota budgets) could not be read or written. */
export class RuntimeGovernanceStoreError extends domainError(
    'RuntimeGovernanceStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's runtime governance store failed during ${this.operation}`
    }
}

export type RuntimeQuotaLeaseKind = 'concurrency' | 'stream'

export type RuntimeQuotaAcquireInput = {
    readonly workloadKey: string
    readonly now: number
    readonly mutation: boolean
    readonly mutationWindowMs: number
    readonly mutationMax: number
    readonly leaseKind: RuntimeQuotaLeaseKind
    readonly leaseMax: number
    readonly leaseRetryAfterMs: number
    readonly leaseId: string
}

export type RuntimeQuotaAcquireResult =
    | {
          readonly allowed: true
          readonly mutationRemaining: number | null
          readonly leaseRemaining: number
      }
    | {
          readonly allowed: false
          readonly kind: 'mutation' | RuntimeQuotaLeaseKind
          readonly code: 'QUOTA_EXCEEDED'
          readonly message: string
          readonly retryAfterMs: number
      }

export type RuntimeIdempotencyBeginInput = {
    readonly workloadKey: string
    readonly key: string
    readonly bodyHash: string
    readonly now: number
    readonly ttlMs: number
    readonly requestId: string
}

export type RuntimeIdempotencyBeginResult =
    | { readonly kind: 'new' }
    | { readonly kind: 'in_progress' }
    | { readonly kind: 'conflict' }
    | {
          readonly kind: 'replay'
          readonly status: number
          readonly body: unknown
          readonly requestId: string
      }

export type RuntimeIdempotencyCompleteInput = {
    readonly workloadKey: string
    readonly key: string
    readonly bodyHash: string
    readonly status: number
    readonly body: string
    readonly now: number
}

export type RuntimeIdempotencyAbortInput = {
    readonly workloadKey: string
    readonly key: string
    readonly bodyHash: string
}

export type RuntimeGovernanceStoreShape = {
    readonly appendAuditEvent: (
        input: RuntimeAuditEventInput
    ) => Effect.Effect<RuntimeAuditEvent, RuntimeGovernanceStoreError>
    readonly auditEvents: () => Effect.Effect<
        readonly RuntimeAuditEvent[],
        RuntimeGovernanceStoreError
    >
    readonly auditCheckpoints: () => Effect.Effect<
        readonly RuntimeAuditCheckpoint[],
        RuntimeGovernanceStoreError
    >
    readonly appendAuditCheckpoint: (
        createdAt: number
    ) => Effect.Effect<RuntimeAuditCheckpoint, RuntimeGovernanceStoreError>
    readonly verifyAudit: () => Effect.Effect<
        RuntimeAuditVerification,
        RuntimeGovernanceStoreError
    >
    readonly auditRetentionStats: () => Effect.Effect<
        RuntimeAuditRetentionStats,
        RuntimeGovernanceStoreError
    >
    readonly applyAuditRetention: (
        input: RuntimeAuditRetentionRequest
    ) => Effect.Effect<
        RuntimeAuditRetentionApplyResult,
        RuntimeGovernanceStoreError
    >
    readonly acquireQuota: (
        input: RuntimeQuotaAcquireInput
    ) => Effect.Effect<RuntimeQuotaAcquireResult, RuntimeGovernanceStoreError>
    readonly releaseQuotaLease: (input: {
        readonly workloadKey: string
        readonly leaseId: string
    }) => Effect.Effect<void, RuntimeGovernanceStoreError>
    readonly beginIdempotency: (
        input: RuntimeIdempotencyBeginInput
    ) => Effect.Effect<
        RuntimeIdempotencyBeginResult,
        RuntimeGovernanceStoreError
    >
    readonly completeIdempotency: (
        input: RuntimeIdempotencyCompleteInput
    ) => Effect.Effect<boolean, RuntimeGovernanceStoreError>
    readonly abortIdempotency: (
        input: RuntimeIdempotencyAbortInput
    ) => Effect.Effect<boolean, RuntimeGovernanceStoreError>
    readonly pruneIdempotency: (
        now: number
    ) => Effect.Effect<number, RuntimeGovernanceStoreError>
    readonly ping: () => Effect.Effect<void, RuntimeGovernanceStoreError>
    readonly close: () => Effect.Effect<void>
}

/**
 * Schema steps, applied in order and recorded in `PRAGMA user_version`.
 * Append-only: never edit a shipped step; add a new one.
 */
const MIGRATIONS: readonly string[] = [
    `CREATE TABLE runtime_audit_events (
       seq INTEGER PRIMARY KEY,
       occurred_at INTEGER NOT NULL,
       workload_id TEXT NOT NULL,
       service_id TEXT NOT NULL,
       deployment_id TEXT NOT NULL,
       project_id TEXT NOT NULL,
       environment TEXT NOT NULL,
       node_id TEXT NOT NULL,
       action TEXT NOT NULL,
       procedure TEXT NOT NULL,
       method TEXT NOT NULL,
       path TEXT NOT NULL,
       scope TEXT,
       decision TEXT NOT NULL CHECK (decision IN ('allowed', 'denied', 'error')),
       status INTEGER,
       error_code TEXT,
       target_hash TEXT NOT NULL,
       request_id TEXT NOT NULL,
       prev_hash TEXT NOT NULL,
       hash TEXT NOT NULL UNIQUE
     );
     CREATE TABLE runtime_audit_checkpoints (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       head_seq INTEGER NOT NULL,
       head_hash TEXT NOT NULL,
       digest TEXT NOT NULL,
       created_at INTEGER NOT NULL
     );
     CREATE TABLE runtime_quota_budgets (
       workload_key TEXT NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN ('request_window', 'mutation_window')),
       window_start INTEGER NOT NULL,
       count INTEGER NOT NULL,
       updated_at INTEGER NOT NULL,
       PRIMARY KEY (workload_key, kind, window_start)
     );
     CREATE TABLE runtime_quota_leases (
       lease_id TEXT PRIMARY KEY,
       workload_key TEXT NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN ('concurrency', 'stream')),
       acquired_at INTEGER NOT NULL
     );
     CREATE INDEX runtime_quota_leases_workload_kind
       ON runtime_quota_leases (workload_key, kind);`,
    `CREATE TABLE runtime_idempotency_records (
       workload_key TEXT NOT NULL,
       idempotency_key TEXT NOT NULL,
       body_hash TEXT NOT NULL,
       state TEXT NOT NULL CHECK (state IN ('in_progress', 'completed')),
       response_status INTEGER,
       response_body TEXT,
       request_id TEXT NOT NULL,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       PRIMARY KEY (workload_key, idempotency_key)
     );
     CREATE INDEX runtime_idempotency_records_expires_at
       ON runtime_idempotency_records (expires_at);`,
    `ALTER TABLE runtime_audit_events ADD COLUMN traceparent TEXT;`,
    `CREATE TABLE runtime_audit_prune_log (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       pruned_through_seq INTEGER NOT NULL,
       pruned_count INTEGER NOT NULL,
       checkpoint_id INTEGER NOT NULL,
       created_at INTEGER NOT NULL
     );`,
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

const attempt = <A>(
    operation: string,
    run: () => A
): Effect.Effect<A, RuntimeGovernanceStoreError> =>
    Effect.try({
        try: run,
        catch: (cause) => new RuntimeGovernanceStoreError({ operation, cause }),
    })

type AuditRow = {
    readonly seq: number
    readonly occurred_at: number
    readonly workload_id: string
    readonly service_id: string
    readonly deployment_id: string
    readonly project_id: string
    readonly environment: string
    readonly node_id: string
    readonly action: string
    readonly procedure: string
    readonly method: string
    readonly path: string
    readonly scope: string | null
    readonly decision: RuntimeAuditEvent['decision']
    readonly status: number | null
    readonly error_code: string | null
    readonly target_hash: string
    readonly request_id: string
    readonly traceparent: string | null
    readonly prev_hash: string
    readonly hash: string
}

const AUDIT_COLUMNS =
    'seq, occurred_at, workload_id, service_id, deployment_id, project_id, environment, node_id, action, procedure, method, path, scope, decision, status, error_code, target_hash, request_id, traceparent, prev_hash, hash'

function rowToEvent(row: AuditRow): RuntimeAuditEvent {
    return {
        seq: row.seq,
        occurredAt: row.occurred_at,
        workloadId: row.workload_id,
        serviceId: row.service_id,
        deploymentId: row.deployment_id,
        projectId: row.project_id,
        environment: row.environment,
        nodeId: row.node_id,
        action: row.action,
        procedure: row.procedure,
        method: row.method,
        pathname: row.path,
        scope: row.scope,
        decision: row.decision,
        status: row.status,
        errorCode: row.error_code,
        targetHash: row.target_hash,
        requestId: row.request_id,
        traceparent: row.traceparent,
        prevHash: row.prev_hash,
        hash: row.hash,
    }
}

type CheckpointRow = {
    readonly id: number
    readonly head_seq: number
    readonly head_hash: string
    readonly digest: string
    readonly created_at: number
}

function rowToCheckpoint(row: CheckpointRow): RuntimeAuditCheckpoint {
    return {
        id: row.id,
        headSeq: row.head_seq,
        headHash: row.head_hash,
        digest: row.digest,
        createdAt: row.created_at,
    }
}

type IdempotencyRow = {
    readonly body_hash: string
    readonly state: 'in_progress' | 'completed'
    readonly response_status: number | null
    readonly response_body: string | null
    readonly request_id: string
    readonly expires_at: number
}

const BODY_HASH_PATTERN = /^[0-9a-fA-F]{64}$/

function assertIdempotencyIdentity(
    workloadKey: string,
    key: string,
    bodyHash: string
): void {
    if (typeof workloadKey !== 'string' || workloadKey.length === 0) {
        throw new Error('workloadKey must be a non-empty string')
    }
    if (typeof key !== 'string' || key.length === 0) {
        throw new Error('key must be a non-empty string')
    }
    if (typeof bodyHash !== 'string' || !BODY_HASH_PATTERN.test(bodyHash)) {
        throw new Error('bodyHash must be a 64-character hex string')
    }
}

function assertSafeInteger(name: string, value: number): void {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${name} must be a safe integer`)
    }
}

function changedRows(result: unknown): number {
    if (typeof result === 'number') return result
    if (typeof result === 'object' && result !== null && 'changes' in result) {
        return Number(
            (result as { readonly changes?: number | bigint }).changes ?? 0
        )
    }
    return 0
}

function rollbackQuietly(handle: SqliteHandle): void {
    try {
        handle.exec('ROLLBACK')
    } catch {
        // The transaction may already have been closed or the handle may be
        // gone; the original error is what the caller receives.
    }
}

function countOf(row: unknown): number {
    if (typeof row !== 'object' || row === null) return 0
    const value = (row as { readonly count?: unknown }).count
    return typeof value === 'number' ? value : Number(value ?? 0)
}

function readEvents(handle: SqliteHandle): RuntimeAuditEvent[] {
    return (
        handle
            .prepare(
                `SELECT ${AUDIT_COLUMNS} FROM runtime_audit_events ORDER BY seq ASC`
            )
            .all() as AuditRow[]
    ).map(rowToEvent)
}

function readCheckpoints(handle: SqliteHandle): RuntimeAuditCheckpoint[] {
    return (
        handle
            .prepare(
                'SELECT id, head_seq, head_hash, digest, created_at FROM runtime_audit_checkpoints ORDER BY id ASC'
            )
            .all() as CheckpointRow[]
    ).map(rowToCheckpoint)
}

/**
 * The chain head to link the next event/checkpoint to. After a retention prune
 * removed every event, the newest checkpoint is the retained head so the chain
 * continues contiguously instead of restarting at genesis.
 */
function currentHead(handle: SqliteHandle): {
    readonly seq: number
    readonly hash: string
} {
    const event = handle
        .prepare(
            'SELECT seq, hash FROM runtime_audit_events ORDER BY seq DESC LIMIT 1'
        )
        .get() as
        { readonly seq: number; readonly hash: string } | null | undefined
    if (event !== null && event !== undefined) {
        return { seq: event.seq, hash: event.hash }
    }
    const checkpoint = handle
        .prepare(
            'SELECT head_seq, head_hash FROM runtime_audit_checkpoints ORDER BY id DESC LIMIT 1'
        )
        .get() as
        | { readonly head_seq: number; readonly head_hash: string }
        | null
        | undefined
    if (checkpoint !== null && checkpoint !== undefined) {
        return {
            seq: checkpoint.head_seq,
            hash: checkpoint.head_hash,
        }
    }
    return { seq: 0, hash: RUNTIME_AUDIT_GENESIS_HASH }
}

/** Store over an open handle. Separate from `openRuntimeGovernanceStore` so tests can use memory/file handles. */
export function runtimeGovernanceStoreOver(
    handle: SqliteHandle
): RuntimeGovernanceStoreShape {
    migrate(handle)
    let closed = false

    return {
        appendAuditEvent: (input) =>
            attempt('appendAuditEvent', () => {
                const fields = runtimeAuditEventFields(input)
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const head = currentHead(handle)
                    const seq = head.seq + 1
                    const prevHash = head.hash
                    const hash = runtimeAuditEventHash({
                        ...fields,
                        seq,
                        prevHash,
                    })
                    const event: RuntimeAuditEvent = {
                        ...fields,
                        traceparent: fields.traceparent ?? null,
                        seq,
                        prevHash,
                        hash,
                    }
                    handle
                        .prepare(
                            `INSERT INTO runtime_audit_events (${AUDIT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                        )
                        .run(
                            event.seq,
                            event.occurredAt,
                            event.workloadId,
                            event.serviceId,
                            event.deploymentId,
                            event.projectId,
                            event.environment,
                            event.nodeId,
                            event.action,
                            event.procedure,
                            event.method,
                            event.pathname,
                            event.scope,
                            event.decision,
                            event.status,
                            event.errorCode,
                            event.targetHash,
                            event.requestId,
                            event.traceparent,
                            event.prevHash,
                            event.hash
                        )
                    handle.exec('COMMIT')
                    return event
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        auditEvents: () => attempt('auditEvents', () => readEvents(handle)),

        auditCheckpoints: () =>
            attempt('auditCheckpoints', () => readCheckpoints(handle)),

        appendAuditCheckpoint: (createdAt) =>
            attempt('appendAuditCheckpoint', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const head = currentHead(handle)
                    const headSeq = head.seq
                    const headHash = head.hash
                    const digest = runtimeAuditCheckpointDigest({
                        headSeq,
                        headHash,
                    })
                    handle
                        .prepare(
                            'INSERT INTO runtime_audit_checkpoints (head_seq, head_hash, digest, created_at) VALUES (?, ?, ?, ?)'
                        )
                        .run(headSeq, headHash, digest, createdAt)
                    const idRow = handle
                        .prepare('SELECT last_insert_rowid() AS id')
                        .get() as { readonly id: number } | null | undefined
                    handle.exec('COMMIT')
                    return {
                        id: idRow?.id ?? 0,
                        headSeq,
                        headHash,
                        digest,
                        createdAt,
                    }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        verifyAudit: () =>
            attempt('verifyAudit', () =>
                verifyRuntimeAudit(readEvents(handle), readCheckpoints(handle))
            ),

        auditRetentionStats: () =>
            attempt('auditRetentionStats', () => {
                const events = readEvents(handle)
                const checkpointCount = countOf(
                    handle
                        .prepare(
                            'SELECT COUNT(*) AS count FROM runtime_audit_checkpoints'
                        )
                        .get()
                )
                const prunedCount = countOf(
                    handle
                        .prepare(
                            'SELECT COALESCE(SUM(pruned_count), 0) AS count FROM runtime_audit_prune_log'
                        )
                        .get()
                )
                const oldest = events[0]
                const newest = events.at(-1)
                return {
                    eventCount: events.length,
                    bytes: events.reduce(
                        (total, event) => total + runtimeAuditEventBytes(event),
                        0
                    ),
                    oldestSeq: oldest?.seq ?? null,
                    newestSeq: newest?.seq ?? null,
                    oldestOccurredAt: oldest?.occurredAt ?? null,
                    newestOccurredAt: newest?.occurredAt ?? null,
                    checkpointCount,
                    prunedCount,
                }
            }),

        applyAuditRetention: (input) =>
            attempt('applyAuditRetention', () => {
                assertSafeInteger('now', input.now)
                for (const [name, value] of [
                    ['maxAgeMs', input.maxAgeMs],
                    ['maxEvents', input.maxEvents],
                    ['maxBytes', input.maxBytes],
                ] as const) {
                    if (value !== undefined && value !== null) {
                        assertSafeInteger(name, value)
                        if (value < 1) {
                            throw new Error(`${name} must be positive`)
                        }
                    }
                }
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const events = readEvents(handle)
                    const checkpoints = readCheckpoints(handle)
                    const verification = verifyRuntimeAudit(events, checkpoints)
                    if (!verification.ok) {
                        handle.exec('COMMIT')
                        return {
                            ok: false,
                            pruned: 0,
                            prunedThroughSeq: null,
                            retained: events.length,
                            reason: 'chain_invalid' as const,
                        }
                    }
                    if (events.length === 0) {
                        handle.exec('COMMIT')
                        return {
                            ok: true,
                            pruned: 0,
                            prunedThroughSeq: null,
                            retained: 0,
                        }
                    }
                    const boundaries: number[] = []
                    if (typeof input.maxAgeMs === 'number') {
                        const cutoff = input.now - input.maxAgeMs
                        const expired = events.filter(
                            (event) => event.occurredAt < cutoff
                        )
                        if (expired.length > 0) {
                            boundaries.push(expired.at(-1)?.seq ?? 0)
                        }
                    }
                    if (
                        typeof input.maxEvents === 'number' &&
                        events.length > input.maxEvents
                    ) {
                        const boundary =
                            events[events.length - input.maxEvents - 1]?.seq
                        if (boundary !== undefined) boundaries.push(boundary)
                    }
                    if (typeof input.maxBytes === 'number') {
                        const sizes = events.map(runtimeAuditEventBytes)
                        const total = sizes.reduce((sum, size) => sum + size, 0)
                        if (total > input.maxBytes) {
                            let remaining = total
                            let removeCount = 0
                            while (
                                remaining > input.maxBytes &&
                                removeCount < events.length
                            ) {
                                remaining -= sizes[removeCount] ?? 0
                                removeCount += 1
                            }
                            const boundary = events[removeCount - 1]?.seq
                            if (boundary !== undefined)
                                boundaries.push(boundary)
                        }
                    }
                    if (boundaries.length === 0) {
                        handle.exec('COMMIT')
                        return {
                            ok: true,
                            pruned: 0,
                            prunedThroughSeq: null,
                            retained: events.length,
                            reason: 'nothing_to_prune' as const,
                        }
                    }
                    const targetSeq = Math.max(...boundaries)
                    const anchor = checkpoints
                        .filter(
                            (checkpoint) =>
                                checkpoint.headSeq > 0 &&
                                checkpoint.headSeq <= targetSeq
                        )
                        .sort(
                            (left, right) =>
                                left.headSeq - right.headSeq ||
                                left.id - right.id
                        )
                        .at(-1)
                    if (anchor === undefined) {
                        handle.exec('COMMIT')
                        return {
                            ok: true,
                            pruned: 0,
                            prunedThroughSeq: null,
                            retained: events.length,
                            reason: 'no_anchored_checkpoint' as const,
                        }
                    }
                    const boundary = anchor.headSeq
                    const candidateCount = events.filter(
                        (event) => event.seq <= boundary
                    ).length
                    if (input.dryRun === true) {
                        handle.exec('COMMIT')
                        return {
                            ok: true,
                            pruned: candidateCount,
                            prunedThroughSeq:
                                candidateCount > 0 ? boundary : null,
                            retained: events.length - candidateCount,
                        }
                    }
                    const result = handle
                        .prepare(
                            'DELETE FROM runtime_audit_events WHERE seq <= ?'
                        )
                        .run(boundary)
                    const pruned = changedRows(result)
                    if (pruned > 0) {
                        handle
                            .prepare(
                                `INSERT INTO runtime_audit_prune_log
                                   (pruned_through_seq, pruned_count, checkpoint_id, created_at)
                                 VALUES (?, ?, ?, ?)`
                            )
                            .run(boundary, pruned, anchor.id, input.now)
                    }
                    handle.exec('COMMIT')
                    return {
                        ok: true,
                        pruned,
                        prunedThroughSeq: pruned > 0 ? boundary : null,
                        retained: events.length - pruned,
                    }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        acquireQuota: (input) =>
            attempt('acquireQuota', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    let mutationRemaining: number | null = null
                    let windowStart = 0
                    if (input.mutation) {
                        windowStart =
                            Math.floor(input.now / input.mutationWindowMs) *
                            input.mutationWindowMs
                        const row = handle
                            .prepare(
                                `SELECT count FROM runtime_quota_budgets
                                 WHERE workload_key = ? AND kind = 'mutation_window' AND window_start = ?`
                            )
                            .get(input.workloadKey, windowStart) as
                            { readonly count: number } | null | undefined
                        const count = row?.count ?? 0
                        if (count >= input.mutationMax) {
                            rollbackQuietly(handle)
                            return {
                                allowed: false as const,
                                kind: 'mutation' as const,
                                code: 'QUOTA_EXCEEDED' as const,
                                message: 'Mutation quota exceeded',
                                retryAfterMs: Math.max(
                                    0,
                                    windowStart +
                                        input.mutationWindowMs -
                                        input.now
                                ),
                            }
                        }
                        mutationRemaining = input.mutationMax - (count + 1)
                    }

                    const activeRow = handle
                        .prepare(
                            `SELECT COUNT(*) AS count FROM runtime_quota_leases
                             WHERE workload_key = ? AND kind = ?`
                        )
                        .get(input.workloadKey, input.leaseKind) as
                        { readonly count: number } | null | undefined
                    const active = activeRow?.count ?? 0
                    if (active >= input.leaseMax) {
                        rollbackQuietly(handle)
                        return {
                            allowed: false as const,
                            kind: input.leaseKind,
                            code: 'QUOTA_EXCEEDED' as const,
                            message:
                                input.leaseKind === 'stream'
                                    ? 'Stream quota exceeded'
                                    : 'Concurrency quota exceeded',
                            retryAfterMs: input.leaseRetryAfterMs,
                        }
                    }

                    if (input.mutation) {
                        handle
                            .prepare(
                                `INSERT INTO runtime_quota_budgets
                                   (workload_key, kind, window_start, count, updated_at)
                                 VALUES (?, 'mutation_window', ?, 1, ?)
                                 ON CONFLICT (workload_key, kind, window_start)
                                 DO UPDATE SET count = runtime_quota_budgets.count + 1,
                                               updated_at = excluded.updated_at`
                            )
                            .run(input.workloadKey, windowStart, input.now)
                    }
                    handle
                        .prepare(
                            `INSERT INTO runtime_quota_leases
                               (lease_id, workload_key, kind, acquired_at)
                             VALUES (?, ?, ?, ?)`
                        )
                        .run(
                            input.leaseId,
                            input.workloadKey,
                            input.leaseKind,
                            input.now
                        )
                    handle.exec('COMMIT')
                    return {
                        allowed: true as const,
                        mutationRemaining,
                        leaseRemaining: input.leaseMax - (active + 1),
                    }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        releaseQuotaLease: (input) =>
            attempt('releaseQuotaLease', () => {
                handle
                    .prepare(
                        'DELETE FROM runtime_quota_leases WHERE lease_id = ? AND workload_key = ?'
                    )
                    .run(input.leaseId, input.workloadKey)
            }),

        beginIdempotency: (input) =>
            attempt('beginIdempotency', () => {
                assertIdempotencyIdentity(
                    input.workloadKey,
                    input.key,
                    input.bodyHash
                )
                assertSafeInteger('ttlMs', input.ttlMs)
                if (input.ttlMs <= 0) {
                    throw new Error('ttlMs must be positive')
                }
                assertSafeInteger('now', input.now)
                const expiresAt = input.now + input.ttlMs
                assertSafeInteger('expiresAt', expiresAt)
                if (
                    typeof input.requestId !== 'string' ||
                    input.requestId.length === 0
                ) {
                    throw new Error('requestId must be a non-empty string')
                }
                handle.exec('BEGIN IMMEDIATE')
                try {
                    handle
                        .prepare(
                            'DELETE FROM runtime_idempotency_records WHERE expires_at <= ?'
                        )
                        .run(input.now)
                    const row = handle
                        .prepare(
                            `SELECT body_hash, state, response_status, response_body, request_id, expires_at
                             FROM runtime_idempotency_records
                             WHERE workload_key = ? AND idempotency_key = ?`
                        )
                        .get(input.workloadKey, input.key) as
                        IdempotencyRow | null | undefined
                    if (row !== null && row !== undefined) {
                        if (row.expires_at <= input.now) {
                            handle
                                .prepare(
                                    'DELETE FROM runtime_idempotency_records WHERE workload_key = ? AND idempotency_key = ?'
                                )
                                .run(input.workloadKey, input.key)
                        } else if (row.body_hash !== input.bodyHash) {
                            handle.exec('COMMIT')
                            return { kind: 'conflict' as const }
                        } else if (row.state === 'in_progress') {
                            handle.exec('COMMIT')
                            return { kind: 'in_progress' as const }
                        } else {
                            if (
                                row.response_status === null ||
                                row.response_body === null
                            ) {
                                throw new Error(
                                    'idempotency record is missing its stored response'
                                )
                            }
                            let body: unknown
                            try {
                                body = JSON.parse(row.response_body)
                            } catch {
                                throw new Error(
                                    'idempotency record has malformed response JSON'
                                )
                            }
                            handle.exec('COMMIT')
                            return {
                                kind: 'replay' as const,
                                status: row.response_status,
                                body,
                                requestId: row.request_id,
                            }
                        }
                    }
                    handle
                        .prepare(
                            `INSERT INTO runtime_idempotency_records
                               (workload_key, idempotency_key, body_hash, state,
                                response_status, response_body, request_id,
                                created_at, updated_at, expires_at)
                             VALUES (?, ?, ?, 'in_progress', NULL, NULL, ?, ?, ?, ?)`
                        )
                        .run(
                            input.workloadKey,
                            input.key,
                            input.bodyHash,
                            input.requestId,
                            input.now,
                            input.now,
                            expiresAt
                        )
                    handle.exec('COMMIT')
                    return { kind: 'new' as const }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        completeIdempotency: (input) =>
            attempt('completeIdempotency', () => {
                assertIdempotencyIdentity(
                    input.workloadKey,
                    input.key,
                    input.bodyHash
                )
                assertSafeInteger('status', input.status)
                assertSafeInteger('now', input.now)
                if (typeof input.body !== 'string') {
                    throw new Error('body must be a JSON string')
                }
                try {
                    JSON.parse(input.body)
                } catch {
                    throw new Error('body must be valid JSON')
                }
                const result = handle
                    .prepare(
                        `UPDATE runtime_idempotency_records
                         SET state = 'completed',
                             response_status = ?,
                             response_body = ?,
                             updated_at = ?
                         WHERE workload_key = ? AND idempotency_key = ?
                           AND body_hash = ? AND state = 'in_progress'`
                    )
                    .run(
                        input.status,
                        input.body,
                        input.now,
                        input.workloadKey,
                        input.key,
                        input.bodyHash
                    )
                return changedRows(result) > 0
            }),

        abortIdempotency: (input) =>
            attempt('abortIdempotency', () => {
                assertIdempotencyIdentity(
                    input.workloadKey,
                    input.key,
                    input.bodyHash
                )
                const result = handle
                    .prepare(
                        `DELETE FROM runtime_idempotency_records
                         WHERE workload_key = ? AND idempotency_key = ?
                           AND body_hash = ? AND state = 'in_progress'`
                    )
                    .run(input.workloadKey, input.key, input.bodyHash)
                return changedRows(result) > 0
            }),

        pruneIdempotency: (now) =>
            attempt('pruneIdempotency', () => {
                assertSafeInteger('now', now)
                const result = handle
                    .prepare(
                        'DELETE FROM runtime_idempotency_records WHERE expires_at <= ?'
                    )
                    .run(now)
                return changedRows(result)
            }),

        ping: () =>
            attempt('ping', () => {
                handle.prepare('SELECT 1 AS ok').get()
            }),

        close: () =>
            Effect.sync(() => {
                if (closed) return
                closed = true
                handle.close()
            }),
    }
}

/** Opens (creating the directory owner-only) the runtime governance DB in `directory` and migrates it. */
export async function openRuntimeGovernanceStore(
    directory: string,
    fileName = 'runtime-governance.db'
): Promise<RuntimeGovernanceStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = `${directory}/${fileName}`
    mkdirSync(dirname(path), { recursive: true })
    const handle = await openSqlite(path)
    chmodSync(path, 0o600)
    return runtimeGovernanceStoreOver(handle)
}

/** The node's runtime governance state: hash-chained audit events, checkpoints and quota leases/budgets. */
export class RuntimeGovernanceStore extends Context.Service<
    RuntimeGovernanceStore,
    RuntimeGovernanceStoreShape
>()('node-agent/RuntimeGovernanceStore') {}
