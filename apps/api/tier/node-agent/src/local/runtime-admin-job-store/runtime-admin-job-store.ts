import { chmodSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's runtime admin job store could not be read or written. */
export class RuntimeAdminJobStoreError extends domainError(
    'RuntimeAdminJobStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's runtime admin job store failed during ${this.operation}`
    }
}

export type RuntimeAdminJobStatus = 'running' | 'completed' | 'failed'

export type RuntimeAdminJobStoredResult = {
    readonly taskId: string
    readonly exitCode: number
    readonly outputTruncated: boolean
    readonly timedOut: boolean
    readonly durationMs: number
}

export type RuntimeAdminJobRecord = {
    readonly jobId: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly nodeId: string
    readonly leaseOwner: string
    readonly attempt: number
    readonly status: RuntimeAdminJobStatus
    readonly leaseExpiresAt: number
    readonly heartbeatAt: number
    readonly result: RuntimeAdminJobStoredResult | null
    readonly error: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export type RuntimeAdminJobBeginInput = {
    readonly jobId: string
    readonly nodeId: string
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly leaseOwner: string
    readonly attempt: number
    readonly leaseMs: number
    readonly now: number
}

export type RuntimeAdminJobBeginResult =
    | { readonly kind: 'acquired'; readonly takeover: boolean }
    | {
          readonly kind: 'replayed'
          readonly result: RuntimeAdminJobStoredResult
      }
    | {
          readonly kind: 'lease_held'
          readonly leaseOwner: string
          readonly attempt: number
          readonly leaseExpiresAt: number
      }
    | {
          readonly kind: 'conflict'
          readonly reason: 'idempotency_conflict' | 'node_mismatch'
      }

export type RuntimeAdminJobHeartbeatInput = {
    readonly jobId: string
    readonly leaseOwner: string
    readonly attempt: number
    readonly leaseMs: number
    readonly now: number
}

export type RuntimeAdminJobHeartbeatResult =
    | {
          readonly ok: true
          readonly leaseExpiresAt: number
          readonly heartbeatAt: number
      }
    | {
          readonly ok: false
          readonly reason:
              'not_found' | 'not_running' | 'lease_lost' | 'store_unavailable'
          readonly leaseExpiresAt: number | null
          readonly heartbeatAt: number | null
      }

export type RuntimeAdminJobFinishInput = {
    readonly jobId: string
    readonly leaseOwner: string
    readonly attempt: number
    readonly now: number
}

export type RuntimeAdminJobCompleteInput = RuntimeAdminJobFinishInput & {
    readonly result: RuntimeAdminJobStoredResult
}

export type RuntimeAdminJobFailInput = RuntimeAdminJobFinishInput & {
    readonly error: string
}

export type RuntimeAdminJobFinishResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: 'lease_lost' }

export type RuntimeAdminJobStoreShape = {
    readonly beginExec: (
        input: RuntimeAdminJobBeginInput
    ) => Effect.Effect<RuntimeAdminJobBeginResult, RuntimeAdminJobStoreError>
    readonly heartbeat: (
        input: RuntimeAdminJobHeartbeatInput
    ) => Effect.Effect<
        RuntimeAdminJobHeartbeatResult,
        RuntimeAdminJobStoreError
    >
    readonly complete: (
        input: RuntimeAdminJobCompleteInput
    ) => Effect.Effect<RuntimeAdminJobFinishResult, RuntimeAdminJobStoreError>
    readonly fail: (
        input: RuntimeAdminJobFailInput
    ) => Effect.Effect<RuntimeAdminJobFinishResult, RuntimeAdminJobStoreError>
    readonly getJob: (
        jobId: string
    ) => Effect.Effect<RuntimeAdminJobRecord | null, RuntimeAdminJobStoreError>
    readonly close: () => Effect.Effect<void>
}

const MIGRATIONS: readonly string[] = [
    `CREATE TABLE runtime_admin_jobs (
       job_id TEXT PRIMARY KEY,
       idempotency_key TEXT NOT NULL,
       request_hash TEXT NOT NULL,
       node_id TEXT NOT NULL,
       lease_owner TEXT NOT NULL,
       attempt INTEGER NOT NULL,
       status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
       lease_expires_at INTEGER NOT NULL,
       heartbeat_at INTEGER NOT NULL,
       result_json TEXT NULL,
       error TEXT NULL,
       created_at INTEGER NOT NULL,
       updated_at INTEGER NOT NULL
     );
     CREATE INDEX runtime_admin_jobs_status_idx
       ON runtime_admin_jobs (status, lease_expires_at);`,
]

type JobRow = {
    readonly job_id: string
    readonly idempotency_key: string
    readonly request_hash: string
    readonly node_id: string
    readonly lease_owner: string
    readonly attempt: number
    readonly status: string
    readonly lease_expires_at: number
    readonly heartbeat_at: number
    readonly result_json: string | null
    readonly error: string | null
    readonly created_at: number
    readonly updated_at: number
}

function migrate(handle: SqliteHandle): void {
    const row = handle.prepare('PRAGMA user_version').get() as {
        readonly user_version: number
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

function rollbackQuietly(handle: SqliteHandle): void {
    try {
        handle.exec('ROLLBACK')
    } catch {
        // The transaction may already have been rolled back by SQLite.
    }
}

function parseResult(json: string | null): RuntimeAdminJobStoredResult | null {
    if (json === null) return null
    let value: unknown
    try {
        value = JSON.parse(json) as unknown
    } catch {
        throw new Error('runtime admin job result_json is malformed')
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('runtime admin job result_json is not an object')
    }
    const record = value as Record<string, unknown>
    if (
        typeof record.taskId !== 'string' ||
        typeof record.exitCode !== 'number' ||
        typeof record.outputTruncated !== 'boolean' ||
        typeof record.timedOut !== 'boolean' ||
        typeof record.durationMs !== 'number'
    ) {
        throw new Error('runtime admin job result_json has an invalid shape')
    }
    return {
        taskId: record.taskId,
        exitCode: record.exitCode,
        outputTruncated: record.outputTruncated,
        timedOut: record.timedOut,
        durationMs: record.durationMs,
    }
}

function statusOf(value: string): RuntimeAdminJobStatus {
    if (value === 'running' || value === 'completed' || value === 'failed') {
        return value
    }
    throw new Error(`runtime admin job row has unknown status '${value}'`)
}

function recordOf(row: JobRow): RuntimeAdminJobRecord {
    return {
        jobId: row.job_id,
        idempotencyKey: row.idempotency_key,
        requestHash: row.request_hash,
        nodeId: row.node_id,
        leaseOwner: row.lease_owner,
        attempt: row.attempt,
        status: statusOf(row.status),
        leaseExpiresAt: row.lease_expires_at,
        heartbeatAt: row.heartbeat_at,
        result: parseResult(row.result_json),
        error: row.error,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

const attempt = <A>(
    operation: string,
    run: () => A
): Effect.Effect<A, RuntimeAdminJobStoreError> =>
    Effect.try({
        try: run,
        catch: (cause) => new RuntimeAdminJobStoreError({ operation, cause }),
    })

const readRow = (handle: SqliteHandle, jobId: string): JobRow | null => {
    const row = handle
        .prepare('SELECT * FROM runtime_admin_jobs WHERE job_id = ?')
        .get(jobId) as JobRow | null | undefined
    return row ?? null
}

/**
 * Store over an open handle. The idempotency key and request hash protect a
 * completed job's result from being replayed for a different request; a
 * failed row or an expired running lease can be taken over by a newer attempt.
 */
export function runtimeAdminJobStoreOver(
    handle: SqliteHandle
): RuntimeAdminJobStoreShape {
    migrate(handle)
    let closed = false

    return {
        beginExec: (input) =>
            attempt('beginExec', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const row = readRow(handle, input.jobId)
                    const leaseExpiresAt = input.now + input.leaseMs
                    if (row === null) {
                        handle
                            .prepare(
                                `INSERT INTO runtime_admin_jobs
                                   (job_id, idempotency_key, request_hash, node_id,
                                    lease_owner, attempt, status, lease_expires_at,
                                    heartbeat_at, result_json, error, created_at,
                                    updated_at)
                                 VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, NULL, NULL, ?, ?)`
                            )
                            .run(
                                input.jobId,
                                input.idempotencyKey,
                                input.requestHash,
                                input.nodeId,
                                input.leaseOwner,
                                input.attempt,
                                leaseExpiresAt,
                                input.now,
                                input.now,
                                input.now
                            )
                        handle.exec('COMMIT')
                        return { kind: 'acquired' as const, takeover: false }
                    }
                    if (row.node_id !== input.nodeId) {
                        handle.exec('COMMIT')
                        return {
                            kind: 'conflict' as const,
                            reason: 'node_mismatch' as const,
                        }
                    }
                    if (row.status === 'completed') {
                        if (
                            row.idempotency_key !== input.idempotencyKey ||
                            row.request_hash !== input.requestHash
                        ) {
                            handle.exec('COMMIT')
                            return {
                                kind: 'conflict' as const,
                                reason: 'idempotency_conflict' as const,
                            }
                        }
                        const result = parseResult(row.result_json)
                        if (result === null) {
                            throw new Error(
                                'completed runtime admin job has no stored result'
                            )
                        }
                        handle.exec('COMMIT')
                        return { kind: 'replayed' as const, result }
                    }
                    if (row.request_hash !== input.requestHash) {
                        handle.exec('COMMIT')
                        return {
                            kind: 'conflict' as const,
                            reason: 'idempotency_conflict' as const,
                        }
                    }
                    if (
                        row.status === 'running' &&
                        row.lease_expires_at > input.now
                    ) {
                        const sameAttempt =
                            row.lease_owner === input.leaseOwner &&
                            row.attempt === input.attempt
                        if (
                            row.idempotency_key !== input.idempotencyKey &&
                            sameAttempt
                        ) {
                            handle.exec('COMMIT')
                            return {
                                kind: 'conflict' as const,
                                reason: 'idempotency_conflict' as const,
                            }
                        }
                        handle.exec('COMMIT')
                        return {
                            kind: 'lease_held' as const,
                            leaseOwner: row.lease_owner,
                            attempt: row.attempt,
                            leaseExpiresAt: row.lease_expires_at,
                        }
                    }
                    if (
                        row.idempotency_key !== input.idempotencyKey &&
                        input.attempt <= row.attempt
                    ) {
                        handle.exec('COMMIT')
                        return {
                            kind: 'conflict' as const,
                            reason: 'idempotency_conflict' as const,
                        }
                    }
                    handle
                        .prepare(
                            `UPDATE runtime_admin_jobs
                             SET idempotency_key = ?,
                                 request_hash = ?,
                                 lease_owner = ?,
                                 attempt = ?,
                                 status = 'running',
                                 lease_expires_at = ?,
                                 heartbeat_at = ?,
                                 result_json = NULL,
                                 error = NULL,
                                 updated_at = ?
                             WHERE job_id = ?`
                        )
                        .run(
                            input.idempotencyKey,
                            input.requestHash,
                            input.leaseOwner,
                            input.attempt,
                            leaseExpiresAt,
                            input.now,
                            input.now,
                            input.jobId
                        )
                    handle.exec('COMMIT')
                    return { kind: 'acquired' as const, takeover: true }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        heartbeat: (input) =>
            attempt('heartbeat', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const row = readRow(handle, input.jobId)
                    if (row === null) {
                        handle.exec('COMMIT')
                        return {
                            ok: false as const,
                            reason: 'not_found' as const,
                            leaseExpiresAt: null,
                            heartbeatAt: null,
                        }
                    }
                    if (row.status !== 'running') {
                        handle.exec('COMMIT')
                        return {
                            ok: false as const,
                            reason: 'not_running' as const,
                            leaseExpiresAt: row.lease_expires_at,
                            heartbeatAt: row.heartbeat_at,
                        }
                    }
                    if (
                        row.lease_owner !== input.leaseOwner ||
                        row.attempt !== input.attempt ||
                        row.lease_expires_at <= input.now
                    ) {
                        handle.exec('COMMIT')
                        return {
                            ok: false as const,
                            reason: 'lease_lost' as const,
                            leaseExpiresAt: row.lease_expires_at,
                            heartbeatAt: row.heartbeat_at,
                        }
                    }
                    const leaseExpiresAt = input.now + input.leaseMs
                    handle
                        .prepare(
                            `UPDATE runtime_admin_jobs
                             SET lease_expires_at = ?,
                                 heartbeat_at = ?,
                                 updated_at = ?
                             WHERE job_id = ?`
                        )
                        .run(leaseExpiresAt, input.now, input.now, input.jobId)
                    handle.exec('COMMIT')
                    return {
                        ok: true as const,
                        leaseExpiresAt,
                        heartbeatAt: input.now,
                    }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        complete: (input) =>
            attempt('complete', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const row = readRow(handle, input.jobId)
                    if (
                        row === null ||
                        row.status !== 'running' ||
                        row.lease_owner !== input.leaseOwner ||
                        row.attempt !== input.attempt ||
                        row.lease_expires_at <= input.now
                    ) {
                        handle.exec('COMMIT')
                        return {
                            ok: false as const,
                            reason: 'lease_lost' as const,
                        }
                    }
                    handle
                        .prepare(
                            `UPDATE runtime_admin_jobs
                             SET status = 'completed',
                                 result_json = ?,
                                 error = NULL,
                                 updated_at = ?
                             WHERE job_id = ?`
                        )
                        .run(
                            JSON.stringify(input.result),
                            input.now,
                            input.jobId
                        )
                    handle.exec('COMMIT')
                    return { ok: true as const }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        fail: (input) =>
            attempt('fail', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const row = readRow(handle, input.jobId)
                    if (
                        row === null ||
                        row.status !== 'running' ||
                        row.lease_owner !== input.leaseOwner ||
                        row.attempt !== input.attempt ||
                        row.lease_expires_at <= input.now
                    ) {
                        handle.exec('COMMIT')
                        return {
                            ok: false as const,
                            reason: 'lease_lost' as const,
                        }
                    }
                    handle
                        .prepare(
                            `UPDATE runtime_admin_jobs
                             SET status = 'failed',
                                 result_json = NULL,
                                 error = ?,
                                 updated_at = ?
                             WHERE job_id = ?`
                        )
                        .run(input.error, input.now, input.jobId)
                    handle.exec('COMMIT')
                    return { ok: true as const }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        getJob: (jobId) =>
            attempt('getJob', () => {
                const row = readRow(handle, jobId)
                return row === null ? null : recordOf(row)
            }),

        close: () =>
            Effect.sync(() => {
                if (closed) return
                closed = true
                handle.close()
            }),
    }
}

/** Opens (creating the directory owner-only) the admin job store in `directory`. */
export async function openRuntimeAdminJobStore(
    directory: string,
    fileName = 'runtime-admin-jobs.sqlite'
): Promise<RuntimeAdminJobStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = join(directory, fileName)
    mkdirSync(dirname(path), { recursive: true })
    const handle = await openSqlite(path)
    chmodSync(path, 0o600)
    migrate(handle)
    return runtimeAdminJobStoreOver(handle)
}

/** The node's runtime admin job execution rows: leases and idempotent results. */
export class RuntimeAdminJobStore extends Context.Service<
    RuntimeAdminJobStore,
    RuntimeAdminJobStoreShape
>()('node-agent/RuntimeAdminJobStore') {}
