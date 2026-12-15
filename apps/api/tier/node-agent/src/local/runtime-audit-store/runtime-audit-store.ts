import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    RUNTIME_AUDIT_GENESIS_HASH,
    runtimeAuditCheckpointDigest,
    runtimeAuditEventFields,
    runtimeAuditEventHash,
    verifyRuntimeAudit,
    type RuntimeAuditCheckpoint,
    type RuntimeAuditEvent,
    type RuntimeAuditEventInput,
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
    readonly acquireQuota: (
        input: RuntimeQuotaAcquireInput
    ) => Effect.Effect<RuntimeQuotaAcquireResult, RuntimeGovernanceStoreError>
    readonly releaseQuotaLease: (input: {
        readonly workloadKey: string
        readonly leaseId: string
    }) => Effect.Effect<void, RuntimeGovernanceStoreError>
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
    readonly prev_hash: string
    readonly hash: string
}

const AUDIT_COLUMNS =
    'seq, occurred_at, workload_id, service_id, deployment_id, project_id, environment, node_id, action, procedure, method, path, scope, decision, status, error_code, target_hash, request_id, prev_hash, hash'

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

function rollbackQuietly(handle: SqliteHandle): void {
    try {
        handle.exec('ROLLBACK')
    } catch {
        // The transaction may already have been closed or the handle may be
        // gone; the original error is what the caller receives.
    }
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
                    const head = handle
                        .prepare(
                            'SELECT seq, hash FROM runtime_audit_events ORDER BY seq DESC LIMIT 1'
                        )
                        .get() as
                        | { readonly seq: number; readonly hash: string }
                        | null
                        | undefined
                    const seq = (head?.seq ?? 0) + 1
                    const prevHash = head?.hash ?? RUNTIME_AUDIT_GENESIS_HASH
                    const hash = runtimeAuditEventHash({
                        ...fields,
                        seq,
                        prevHash,
                    })
                    const event: RuntimeAuditEvent = {
                        ...fields,
                        seq,
                        prevHash,
                        hash,
                    }
                    handle
                        .prepare(
                            `INSERT INTO runtime_audit_events (${AUDIT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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

        auditEvents: () =>
            attempt('auditEvents', () =>
                (
                    handle
                        .prepare(
                            `SELECT ${AUDIT_COLUMNS} FROM runtime_audit_events ORDER BY seq ASC`
                        )
                        .all() as AuditRow[]
                ).map(rowToEvent)
            ),

        auditCheckpoints: () =>
            attempt('auditCheckpoints', () =>
                (
                    handle
                        .prepare(
                            'SELECT id, head_seq, head_hash, digest, created_at FROM runtime_audit_checkpoints ORDER BY id ASC'
                        )
                        .all() as CheckpointRow[]
                ).map(rowToCheckpoint)
            ),

        appendAuditCheckpoint: (createdAt) =>
            attempt('appendAuditCheckpoint', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const head = handle
                        .prepare(
                            'SELECT seq, hash FROM runtime_audit_events ORDER BY seq DESC LIMIT 1'
                        )
                        .get() as
                        | { readonly seq: number; readonly hash: string }
                        | null
                        | undefined
                    const headSeq = head?.seq ?? 0
                    const headHash = head?.hash ?? RUNTIME_AUDIT_GENESIS_HASH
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
                        id: Number(idRow?.id ?? 0),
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
            attempt('verifyAudit', () => {
                const events = (
                    handle
                        .prepare(
                            `SELECT ${AUDIT_COLUMNS} FROM runtime_audit_events ORDER BY seq ASC`
                        )
                        .all() as AuditRow[]
                ).map(rowToEvent)
                const checkpoints = (
                    handle
                        .prepare(
                            'SELECT id, head_seq, head_hash, digest, created_at FROM runtime_audit_checkpoints ORDER BY id ASC'
                        )
                        .all() as CheckpointRow[]
                ).map(rowToCheckpoint)
                return verifyRuntimeAudit(events, checkpoints)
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
                        const count = Number(row?.count ?? 0)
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
                    const active = Number(activeRow?.count ?? 0)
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
