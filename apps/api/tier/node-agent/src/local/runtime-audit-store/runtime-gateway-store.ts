import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's runtime gateway session/nonce/rate store could not be read or written. */
export class RuntimeGatewayStoreError extends domainError(
    'RuntimeGatewayStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's runtime gateway store failed during ${this.operation}`
    }
}

export type RuntimeGatewayPrincipalKind = 'workload' | 'app_instance'

export type RuntimeGatewaySessionInput = {
    readonly sessionId: string
    readonly jti: string
    readonly tokenHash: string
    readonly principalKind: RuntimeGatewayPrincipalKind
    readonly workloadId?: string | null
    readonly serviceId?: string | null
    readonly deploymentId?: string | null
    readonly projectId?: string | null
    readonly environment?: string | null
    readonly appInstanceId?: string | null
    readonly appInstanceLabel?: string | null
    readonly organizationId?: string | null
    readonly nodeId: string
    readonly audience: string
    readonly scopes: readonly string[]
    readonly issuedAt: number
    readonly expiresAt: number
    readonly createdAt: number
}

export type RuntimeGatewaySessionRecord = {
    readonly sessionId: string
    readonly jti: string
    readonly tokenHash: string
    readonly principalKind: RuntimeGatewayPrincipalKind
    readonly workloadId: string | null
    readonly serviceId: string | null
    readonly deploymentId: string | null
    readonly projectId: string | null
    readonly environment: string | null
    readonly appInstanceId: string | null
    readonly appInstanceLabel: string | null
    readonly organizationId: string | null
    readonly nodeId: string
    readonly audience: string
    readonly scopes: readonly string[]
    readonly issuedAt: number
    readonly expiresAt: number
    readonly revokedAt: number | null
    readonly createdAt: number
}

export type RuntimeGatewayPrincipalRef = {
    readonly principalKind: RuntimeGatewayPrincipalKind
    readonly principalId: string
}

export type RuntimeGatewayRecordNonceInput = {
    readonly principalKey: string
    readonly nonceHash: string
    readonly expiresAt: number
    readonly now: number
}

export type RuntimeGatewayAcquireRateInput = {
    readonly principalKey: string
    readonly windowMs: number
    readonly max: number
    readonly now: number
}

export type RuntimeGatewayRateDecision = {
    readonly allowed: boolean
    readonly retryAfterMs: number
    readonly remaining: number
}

export type RuntimeGatewayPruneResult = {
    readonly sessions: number
    readonly nonces: number
    readonly rateWindows: number
}

export type RuntimeGatewayStoreShape = {
    readonly createSession: (
        input: RuntimeGatewaySessionInput
    ) => Effect.Effect<RuntimeGatewaySessionRecord, RuntimeGatewayStoreError>
    readonly findSessionByTokenHash: (
        tokenHash: string
    ) => Effect.Effect<
        RuntimeGatewaySessionRecord | null,
        RuntimeGatewayStoreError
    >
    readonly findSessionById: (
        sessionId: string
    ) => Effect.Effect<
        RuntimeGatewaySessionRecord | null,
        RuntimeGatewayStoreError
    >
    readonly revokeSession: (
        sessionId: string,
        now: number
    ) => Effect.Effect<boolean, RuntimeGatewayStoreError>
    readonly revokeSessionsForPrincipal: (
        input: RuntimeGatewayPrincipalRef & { readonly now: number }
    ) => Effect.Effect<number, RuntimeGatewayStoreError>
    readonly listSessionsForPrincipal: (
        input: RuntimeGatewayPrincipalRef
    ) => Effect.Effect<
        readonly RuntimeGatewaySessionRecord[],
        RuntimeGatewayStoreError
    >
    readonly recordNonce: (
        input: RuntimeGatewayRecordNonceInput
    ) => Effect.Effect<'recorded' | 'replayed', RuntimeGatewayStoreError>
    readonly acquireExchangeRate: (
        input: RuntimeGatewayAcquireRateInput
    ) => Effect.Effect<RuntimeGatewayRateDecision, RuntimeGatewayStoreError>
    readonly prune: (
        now: number
    ) => Effect.Effect<RuntimeGatewayPruneResult, RuntimeGatewayStoreError>
    readonly ping: () => Effect.Effect<void, RuntimeGatewayStoreError>
    readonly close: () => Effect.Effect<void>
}

/**
 * Schema steps, applied in order and recorded in `PRAGMA user_version`.
 * Append-only: never edit a shipped step; add a new one.
 *
 * Only token and nonce hashes are persisted: a raw gateway session token,
 * workload token or app-instance token never enters this file.
 */
const MIGRATIONS: readonly string[] = [
    `CREATE TABLE runtime_gateway_sessions (
       session_id TEXT PRIMARY KEY,
       jti TEXT NOT NULL UNIQUE,
       token_hash TEXT NOT NULL UNIQUE,
       principal_kind TEXT NOT NULL CHECK (principal_kind IN ('workload', 'app_instance')),
       workload_id TEXT NULL,
       service_id TEXT NULL,
       deployment_id TEXT NULL,
       project_id TEXT NULL,
       environment TEXT NULL,
       app_instance_id TEXT NULL,
       app_instance_label TEXT NULL,
       organization_id TEXT NULL,
       node_id TEXT NOT NULL,
       audience TEXT NOT NULL,
       scopes_json TEXT NOT NULL,
       issued_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       revoked_at INTEGER NULL,
       created_at INTEGER NOT NULL
     );
     CREATE INDEX runtime_gateway_sessions_expires_at
       ON runtime_gateway_sessions (expires_at);
     CREATE INDEX runtime_gateway_sessions_principal
       ON runtime_gateway_sessions (principal_kind, workload_id, app_instance_id);
     CREATE TABLE runtime_gateway_nonces (
       principal_key TEXT NOT NULL,
       nonce_hash TEXT NOT NULL,
       expires_at INTEGER NOT NULL,
       created_at INTEGER NOT NULL,
       PRIMARY KEY (principal_key, nonce_hash)
     );
     CREATE INDEX runtime_gateway_nonces_expires_at
       ON runtime_gateway_nonces (expires_at);
     CREATE TABLE runtime_gateway_rate_windows (
       principal_key TEXT NOT NULL,
       window_start INTEGER NOT NULL,
       count INTEGER NOT NULL,
       PRIMARY KEY (principal_key, window_start)
     );
     CREATE INDEX runtime_gateway_rate_windows_window_start
       ON runtime_gateway_rate_windows (window_start);`,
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
): Effect.Effect<A, RuntimeGatewayStoreError> =>
    Effect.try({
        try: run,
        catch: (cause) => new RuntimeGatewayStoreError({ operation, cause }),
    })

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
        // Keep the original error.
    }
}

function assertSafeInteger(name: string, value: number): void {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new Error(`${name} must be a safe integer`)
    }
}

function assertNonEmptyString(name: string, value: string): void {
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${name} must be a non-empty string`)
    }
}

const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/

function assertTokenHash(name: string, value: string): void {
    if (typeof value !== 'string' || !TOKEN_HASH_PATTERN.test(value)) {
        throw new Error(`${name} must be a 64-character lowercase hex hash`)
    }
}

type SessionRow = {
    readonly session_id: string
    readonly jti: string
    readonly token_hash: string
    readonly principal_kind: RuntimeGatewayPrincipalKind
    readonly workload_id: string | null
    readonly service_id: string | null
    readonly deployment_id: string | null
    readonly project_id: string | null
    readonly environment: string | null
    readonly app_instance_id: string | null
    readonly app_instance_label: string | null
    readonly organization_id: string | null
    readonly node_id: string
    readonly audience: string
    readonly scopes_json: string
    readonly issued_at: number
    readonly expires_at: number
    readonly revoked_at: number | null
    readonly created_at: number
}

const SESSION_COLUMNS =
    'session_id, jti, token_hash, principal_kind, workload_id, service_id, deployment_id, project_id, environment, app_instance_id, app_instance_label, organization_id, node_id, audience, scopes_json, issued_at, expires_at, revoked_at, created_at'

function rowToSession(row: SessionRow): RuntimeGatewaySessionRecord {
    let scopes: unknown
    try {
        scopes = JSON.parse(row.scopes_json) as unknown
    } catch {
        throw new Error('scopes_json is not valid JSON')
    }
    if (
        !Array.isArray(scopes) ||
        scopes.some((scope) => typeof scope !== 'string')
    ) {
        throw new Error('scopes_json must be a JSON string array')
    }
    return {
        sessionId: row.session_id,
        jti: row.jti,
        tokenHash: row.token_hash,
        principalKind: row.principal_kind,
        workloadId: row.workload_id,
        serviceId: row.service_id,
        deploymentId: row.deployment_id,
        projectId: row.project_id,
        environment: row.environment,
        appInstanceId: row.app_instance_id,
        appInstanceLabel: row.app_instance_label,
        organizationId: row.organization_id,
        nodeId: row.node_id,
        audience: row.audience,
        scopes: scopes as string[],
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
    }
}

function assertPrincipalKind(kind: string): 'workload' | 'app_instance' {
    if (kind !== 'workload' && kind !== 'app_instance') {
        throw new Error('principalKind must be workload or app_instance')
    }
    return kind
}

function assertSessionInput(input: RuntimeGatewaySessionInput): void {
    assertNonEmptyString('sessionId', input.sessionId)
    assertNonEmptyString('jti', input.jti)
    assertTokenHash('tokenHash', input.tokenHash)
    const principalKind = assertPrincipalKind(input.principalKind)
    if (principalKind === 'workload') {
        assertNonEmptyString('workloadId', input.workloadId ?? '')
        assertNonEmptyString('serviceId', input.serviceId ?? '')
        assertNonEmptyString('deploymentId', input.deploymentId ?? '')
        assertNonEmptyString('projectId', input.projectId ?? '')
        assertNonEmptyString('environment', input.environment ?? '')
    } else {
        assertNonEmptyString('appInstanceId', input.appInstanceId ?? '')
        assertNonEmptyString('appInstanceLabel', input.appInstanceLabel ?? '')
    }
    assertNonEmptyString('nodeId', input.nodeId)
    assertNonEmptyString('audience', input.audience)
    if (
        !Array.isArray(input.scopes) ||
        input.scopes.some(
            (scope) => typeof scope !== 'string' || scope.length === 0
        )
    ) {
        throw new Error('scopes must be an array of non-empty strings')
    }
    assertSafeInteger('issuedAt', input.issuedAt)
    assertSafeInteger('expiresAt', input.expiresAt)
    assertSafeInteger('createdAt', input.createdAt)
    if (input.expiresAt <= input.issuedAt) {
        throw new Error('expiresAt must be after issuedAt')
    }
}

/** Store over an open handle. Separate from `openRuntimeGatewayStore` so tests can use in-memory handles. */
export function runtimeGatewayStoreOver(
    handle: SqliteHandle
): RuntimeGatewayStoreShape {
    migrate(handle)
    let closed = false

    return {
        createSession: (input) =>
            attempt('createSession', () => {
                assertSessionInput(input)
                handle.exec('BEGIN IMMEDIATE')
                try {
                    handle
                        .prepare(
                            `INSERT INTO runtime_gateway_sessions (${SESSION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
                        )
                        .run(
                            input.sessionId,
                            input.jti,
                            input.tokenHash,
                            input.principalKind,
                            input.workloadId ?? null,
                            input.serviceId ?? null,
                            input.deploymentId ?? null,
                            input.projectId ?? null,
                            input.environment ?? null,
                            input.appInstanceId ?? null,
                            input.appInstanceLabel ?? null,
                            input.organizationId ?? null,
                            input.nodeId,
                            input.audience,
                            JSON.stringify(input.scopes),
                            input.issuedAt,
                            input.expiresAt,
                            input.createdAt
                        )
                    const row = handle
                        .prepare(
                            `SELECT ${SESSION_COLUMNS} FROM runtime_gateway_sessions WHERE session_id = ?`
                        )
                        .get(input.sessionId) as SessionRow | null | undefined
                    handle.exec('COMMIT')
                    if (row === null || row === undefined) {
                        throw new Error('inserted gateway session not found')
                    }
                    return rowToSession(row)
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        findSessionByTokenHash: (tokenHash) =>
            attempt('findSessionByTokenHash', () => {
                assertTokenHash('tokenHash', tokenHash)
                const row = handle
                    .prepare(
                        `SELECT ${SESSION_COLUMNS} FROM runtime_gateway_sessions WHERE token_hash = ?`
                    )
                    .get(tokenHash) as SessionRow | null | undefined
                return row === null || row === undefined
                    ? null
                    : rowToSession(row)
            }),

        findSessionById: (sessionId) =>
            attempt('findSessionById', () => {
                assertNonEmptyString('sessionId', sessionId)
                const row = handle
                    .prepare(
                        `SELECT ${SESSION_COLUMNS} FROM runtime_gateway_sessions WHERE session_id = ?`
                    )
                    .get(sessionId) as SessionRow | null | undefined
                return row === null || row === undefined
                    ? null
                    : rowToSession(row)
            }),

        revokeSession: (sessionId, now) =>
            attempt('revokeSession', () => {
                assertNonEmptyString('sessionId', sessionId)
                assertSafeInteger('now', now)
                const result = handle
                    .prepare(
                        `UPDATE runtime_gateway_sessions
                         SET revoked_at = ?
                         WHERE session_id = ? AND revoked_at IS NULL`
                    )
                    .run(now, sessionId)
                return changedRows(result) > 0
            }),

        revokeSessionsForPrincipal: (input) =>
            attempt('revokeSessionsForPrincipal', () => {
                assertNonEmptyString('principalId', input.principalId)
                assertSafeInteger('now', input.now)
                const principalKind = assertPrincipalKind(input.principalKind)
                const column =
                    principalKind === 'workload'
                        ? 'workload_id'
                        : 'app_instance_id'
                const result = handle
                    .prepare(
                        `UPDATE runtime_gateway_sessions
                         SET revoked_at = ?
                         WHERE principal_kind = ? AND ${column} = ?
                           AND revoked_at IS NULL`
                    )
                    .run(input.now, principalKind, input.principalId)
                return changedRows(result)
            }),

        listSessionsForPrincipal: (input) =>
            attempt('listSessionsForPrincipal', () => {
                assertNonEmptyString('principalId', input.principalId)
                const principalKind = assertPrincipalKind(input.principalKind)
                const column =
                    principalKind === 'workload'
                        ? 'workload_id'
                        : 'app_instance_id'
                const rows = handle
                    .prepare(
                        `SELECT ${SESSION_COLUMNS} FROM runtime_gateway_sessions
                         WHERE principal_kind = ? AND ${column} = ?
                         ORDER BY issued_at DESC, session_id ASC`
                    )
                    .all(principalKind, input.principalId) as SessionRow[]
                return rows.map(rowToSession)
            }),

        recordNonce: (input) =>
            attempt('recordNonce', () => {
                assertNonEmptyString('principalKey', input.principalKey)
                assertTokenHash('nonceHash', input.nonceHash)
                assertSafeInteger('expiresAt', input.expiresAt)
                assertSafeInteger('now', input.now)
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const existing = handle
                        .prepare(
                            `SELECT expires_at FROM runtime_gateway_nonces
                             WHERE principal_key = ? AND nonce_hash = ?`
                        )
                        .get(input.principalKey, input.nonceHash) as
                        { readonly expires_at: number } | null | undefined
                    if (existing !== null && existing !== undefined) {
                        if (existing.expires_at > input.now) {
                            handle.exec('COMMIT')
                            return 'replayed' as const
                        }
                        handle
                            .prepare(
                                `DELETE FROM runtime_gateway_nonces
                                 WHERE principal_key = ? AND nonce_hash = ?`
                            )
                            .run(input.principalKey, input.nonceHash)
                    }
                    handle
                        .prepare(
                            `INSERT INTO runtime_gateway_nonces (principal_key, nonce_hash, expires_at, created_at)
                             VALUES (?, ?, ?, ?)`
                        )
                        .run(
                            input.principalKey,
                            input.nonceHash,
                            input.expiresAt,
                            input.now
                        )
                    handle.exec('COMMIT')
                    return 'recorded' as const
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        acquireExchangeRate: (input) =>
            attempt('acquireExchangeRate', () => {
                assertNonEmptyString('principalKey', input.principalKey)
                assertSafeInteger('windowMs', input.windowMs)
                if (input.windowMs < 1) {
                    throw new Error('windowMs must be positive')
                }
                assertSafeInteger('max', input.max)
                if (input.max < 1) {
                    throw new Error('max must be positive')
                }
                assertSafeInteger('now', input.now)
                const windowStart =
                    Math.floor(input.now / input.windowMs) * input.windowMs
                const windowEnd = windowStart + input.windowMs
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const row = handle
                        .prepare(
                            `SELECT count FROM runtime_gateway_rate_windows
                             WHERE principal_key = ? AND window_start = ?`
                        )
                        .get(input.principalKey, windowStart) as
                        { readonly count: number } | null | undefined
                    const count = row?.count ?? 0
                    if (count >= input.max) {
                        handle.exec('COMMIT')
                        return {
                            allowed: false,
                            retryAfterMs: Math.max(0, windowEnd - input.now),
                            remaining: 0,
                        }
                    }
                    if (row === null || row === undefined) {
                        handle
                            .prepare(
                                `INSERT INTO runtime_gateway_rate_windows (principal_key, window_start, count)
                                 VALUES (?, ?, 1)`
                            )
                            .run(input.principalKey, windowStart)
                    } else {
                        handle
                            .prepare(
                                `UPDATE runtime_gateway_rate_windows
                                 SET count = count + 1
                                 WHERE principal_key = ? AND window_start = ?`
                            )
                            .run(input.principalKey, windowStart)
                    }
                    handle.exec('COMMIT')
                    const nextCount = count + 1
                    return {
                        allowed: true,
                        retryAfterMs: 0,
                        remaining: Math.max(0, input.max - nextCount),
                    }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            }),

        prune: (now) =>
            attempt('prune', () => {
                assertSafeInteger('now', now)
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const sessions = changedRows(
                        handle
                            .prepare(
                                `DELETE FROM runtime_gateway_sessions
                                 WHERE expires_at <= ?`
                            )
                            .run(now)
                    )
                    const nonces = changedRows(
                        handle
                            .prepare(
                                `DELETE FROM runtime_gateway_nonces
                                 WHERE expires_at <= ?`
                            )
                            .run(now)
                    )
                    const rateWindows = changedRows(
                        handle
                            .prepare(
                                `DELETE FROM runtime_gateway_rate_windows
                                 WHERE window_start <= ?`
                            )
                            .run(now - 24 * 60 * 60 * 1000)
                    )
                    handle.exec('COMMIT')
                    return { sessions, nonces, rateWindows }
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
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

async function openGatewayStoreAtPath(
    path: string
): Promise<RuntimeGatewayStoreShape> {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const handle = await openSqlite(path)
    chmodSync(path, 0o600)
    return runtimeGatewayStoreOver(handle)
}

/** Opens (creating the directory owner-only) the runtime gateway DB in `directory` and migrates it. */
export function openRuntimeGatewayStore(
    directory: string,
    fileName = 'runtime-gateway.db'
): Promise<RuntimeGatewayStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = `${directory}/${fileName}`
    return Promise.resolve(new RuntimeGatewayStoreImpl(path))
}

/**
 * Delegate wrapper for the Context service. Accepts a ready store, an open
 * SQLite handle, or a database file path (opened lazily on first use).
 */
export class RuntimeGatewayStoreImpl implements RuntimeGatewayStoreShape {
    private delegate: RuntimeGatewayStoreShape | null = null
    private readonly path: string | null = null
    private pending: Promise<RuntimeGatewayStoreShape> | null = null
    private closed = false

    constructor(source: RuntimeGatewayStoreShape | SqliteHandle | string) {
        if (typeof source === 'string') {
            this.path = source
        } else if ('createSession' in source) {
            this.delegate = source
        } else {
            this.delegate = runtimeGatewayStoreOver(source)
        }
    }

    private resolve(): Effect.Effect<
        RuntimeGatewayStoreShape,
        RuntimeGatewayStoreError
    > {
        if (this.closed) {
            return Effect.fail(
                new RuntimeGatewayStoreError({
                    operation: 'closed',
                    cause: new Error('RuntimeGatewayStore is closed'),
                })
            )
        }
        if (this.delegate !== null) {
            return Effect.succeed(this.delegate)
        }
        const path = this.path
        if (path === null) {
            return Effect.fail(
                new RuntimeGatewayStoreError({
                    operation: 'open',
                    cause: new Error('RuntimeGatewayStore has no database'),
                })
            )
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                this.pending ??= openGatewayStoreAtPath(path)
                const store = await this.pending
                this.delegate = store
                return store
            },
            catch: (cause) =>
                new RuntimeGatewayStoreError({ operation: 'open', cause }),
        })
    }

    private use<A>(
        fn: (
            store: RuntimeGatewayStoreShape
        ) => Effect.Effect<A, RuntimeGatewayStoreError>
    ): Effect.Effect<A, RuntimeGatewayStoreError> {
        return this.resolve().pipe(Effect.flatMap(fn))
    }

    readonly createSession: RuntimeGatewayStoreShape['createSession'] = (
        input
    ) => this.use((store) => store.createSession(input))
    readonly findSessionByTokenHash: RuntimeGatewayStoreShape['findSessionByTokenHash'] =
        (tokenHash) =>
            this.use((store) => store.findSessionByTokenHash(tokenHash))
    readonly findSessionById: RuntimeGatewayStoreShape['findSessionById'] = (
        sessionId
    ) => this.use((store) => store.findSessionById(sessionId))
    readonly revokeSession: RuntimeGatewayStoreShape['revokeSession'] = (
        sessionId,
        now
    ) => this.use((store) => store.revokeSession(sessionId, now))
    readonly revokeSessionsForPrincipal: RuntimeGatewayStoreShape['revokeSessionsForPrincipal'] =
        (input) => this.use((store) => store.revokeSessionsForPrincipal(input))
    readonly listSessionsForPrincipal: RuntimeGatewayStoreShape['listSessionsForPrincipal'] =
        (input) => this.use((store) => store.listSessionsForPrincipal(input))
    readonly recordNonce: RuntimeGatewayStoreShape['recordNonce'] = (input) =>
        this.use((store) => store.recordNonce(input))
    readonly acquireExchangeRate: RuntimeGatewayStoreShape['acquireExchangeRate'] =
        (input) => this.use((store) => store.acquireExchangeRate(input))
    readonly prune: RuntimeGatewayStoreShape['prune'] = (now) =>
        this.use((store) => store.prune(now))
    readonly ping: RuntimeGatewayStoreShape['ping'] = () =>
        this.use((store) => store.ping())
    readonly close: RuntimeGatewayStoreShape['close'] = () =>
        Effect.promise(async () => {
            if (this.closed) return
            this.closed = true
            if (this.pending !== null) {
                try {
                    this.delegate = await this.pending
                } catch {
                    // Nothing opened to close.
                }
                this.pending = null
            }
            const delegate = this.delegate
            this.delegate = null
            if (delegate !== null) {
                await Effect.runPromise(delegate.close())
            }
        })
}

/** The node's runtime gateway session/nonce/rate-limiting state. */
export class RuntimeGatewayStore extends Context.Service<
    RuntimeGatewayStore,
    RuntimeGatewayStoreShape
>()('node-agent/RuntimeGatewayStore') {
    static readonly live = RuntimeGatewayStoreImpl
}
