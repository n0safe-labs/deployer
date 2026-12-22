import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    EXEC_SESSION_GENESIS_HASH,
    execSessionEventHash,
    execSessionPayloadDigest,
    redactExecPayload,
    verifyExecSessionChain,
    type ExecSessionEventKind,
    type ExecSessionEventRecord,
    type ExecSessionState,
    type ExecSessionVerification,
} from '../../modules/exec-sessions/rules/exec-session'
import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's exec session store could not be read or written. */
export class ExecSessionStoreError extends domainError(
    'ExecSessionStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's exec session store failed during ${this.operation}`
    }
}

export type ExecSessionRecord = {
    readonly sessionId: string
    readonly nodeId: string
    readonly actorId: string
    readonly organizationId: string
    readonly elevationId: string
    readonly grantId: string
    readonly processId: string | null
    readonly commandDigest: string
    readonly permissions: readonly string[]
    readonly state: ExecSessionState
    readonly startedAt: number
    readonly expiresAt: number
    readonly endedAt: number | null
    readonly killedAt: number | null
    readonly killReason: string | null
    readonly eventCount: number
    readonly headHash: string
    readonly createdAt: number
}

export type ExecSessionCreateInput = {
    readonly sessionId: string
    readonly nodeId: string
    readonly actorId: string
    readonly organizationId: string
    readonly elevationId: string
    readonly grantId: string
    readonly processId?: string | null
    readonly commandDigest: string
    readonly permissions: readonly string[]
    readonly startedAt: number
    readonly expiresAt: number
    readonly createdAt: number
    readonly state?: ExecSessionState
}

export type ExecSessionEventInput = {
    readonly sessionId: string
    readonly at: number
    readonly kind: ExecSessionEventKind
    readonly payload: unknown
}

export type ExecSessionEvent = ExecSessionEventRecord

export type ExecSessionFilter = {
    readonly state?: ExecSessionState
    readonly nodeId?: string
    readonly actorId?: string
    readonly organizationId?: string
    readonly limit?: number
}

export type ExecSessionKillSwitch = {
    readonly engaged: boolean
    readonly reason: string | null
    readonly actorId: string | null
    readonly updatedAt: number
}

export type ExecSessionStoreShape = {
    readonly createSession: (
        input: ExecSessionCreateInput
    ) => Effect.Effect<ExecSessionRecord, ExecSessionStoreError>
    readonly session: (
        sessionId: string
    ) => Effect.Effect<ExecSessionRecord | null, ExecSessionStoreError>
    readonly listSessions: (
        filter?: ExecSessionFilter
    ) => Effect.Effect<readonly ExecSessionRecord[], ExecSessionStoreError>
    readonly appendEvent: (
        input: ExecSessionEventInput
    ) => Effect.Effect<ExecSessionEvent, ExecSessionStoreError>
    readonly events: (
        sessionId: string
    ) => Effect.Effect<readonly ExecSessionEvent[], ExecSessionStoreError>
    readonly verifySession: (
        sessionId: string
    ) => Effect.Effect<ExecSessionVerification, ExecSessionStoreError>
    readonly setSessionState: (
        sessionId: string,
        state: ExecSessionState,
        input: { readonly at: number; readonly reason?: string | null }
    ) => Effect.Effect<ExecSessionRecord, ExecSessionStoreError>
    readonly endSession: (
        sessionId: string,
        at: number
    ) => Effect.Effect<ExecSessionRecord, ExecSessionStoreError>
    readonly killSession: (
        sessionId: string,
        at: number,
        reason: string | null
    ) => Effect.Effect<ExecSessionRecord, ExecSessionStoreError>
    readonly expireSession: (
        sessionId: string,
        at: number
    ) => Effect.Effect<ExecSessionRecord, ExecSessionStoreError>
    readonly killSwitch: () => Effect.Effect<
        ExecSessionKillSwitch,
        ExecSessionStoreError
    >
    readonly engageKillSwitch: (input: {
        readonly reason?: string | null
        readonly actorId?: string | null
        readonly at: number
    }) => Effect.Effect<ExecSessionKillSwitch, ExecSessionStoreError>
    readonly disengageKillSwitch: (input: {
        readonly actorId?: string | null
        readonly at: number
    }) => Effect.Effect<ExecSessionKillSwitch, ExecSessionStoreError>
    readonly killAllActive: (input: {
        readonly reason: string
        readonly actorId?: string | null
        readonly at: number
    }) => Effect.Effect<number, ExecSessionStoreError>
    readonly ping: () => Effect.Effect<void, ExecSessionStoreError>
    readonly close: () => Effect.Effect<void>
}

/**
 * Schema steps, applied in order and recorded in `PRAGMA user_version`.
 * Append-only: never edit a shipped step; add a new one.
 */
const MIGRATIONS: readonly string[] = [
    `CREATE TABLE exec_sessions (
       session_id TEXT PRIMARY KEY,
       node_id TEXT NOT NULL,
       actor_id TEXT NOT NULL,
       organization_id TEXT NOT NULL,
       elevation_id TEXT NOT NULL,
       grant_id TEXT NOT NULL,
       process_id TEXT,
       command_digest TEXT NOT NULL,
       permissions_json TEXT NOT NULL,
       state TEXT NOT NULL CHECK (state IN ('active', 'ended', 'killed', 'expired')),
       started_at INTEGER NOT NULL,
       expires_at INTEGER NOT NULL,
       ended_at INTEGER,
       killed_at INTEGER,
       kill_reason TEXT,
       event_count INTEGER NOT NULL DEFAULT 0,
       head_hash TEXT NOT NULL,
       created_at INTEGER NOT NULL
     );
     CREATE TABLE exec_session_events (
       session_id TEXT NOT NULL REFERENCES exec_sessions (session_id) ON DELETE CASCADE,
       seq INTEGER NOT NULL,
       at INTEGER NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN ('command', 'output', 'exit', 'error', 'kill', 'system')),
       payload TEXT NOT NULL,
       payload_hash TEXT NOT NULL,
       prev_hash TEXT NOT NULL,
       hash TEXT NOT NULL,
       PRIMARY KEY (session_id, seq)
     );
     CREATE TABLE exec_session_controls (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       kill_switch_engaged INTEGER NOT NULL DEFAULT 0 CHECK (kill_switch_engaged IN (0, 1)),
       reason TEXT,
       actor_id TEXT,
       updated_at INTEGER NOT NULL
     );
     INSERT OR IGNORE INTO exec_session_controls
       (id, kill_switch_engaged, reason, actor_id, updated_at)
       VALUES (1, 0, NULL, NULL, 0);
     CREATE INDEX exec_sessions_state_idx ON exec_sessions (state, expires_at);`,
]

function migrate(handle: SqliteHandle): void {
    handle.exec('PRAGMA foreign_keys = ON')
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
): Effect.Effect<A, ExecSessionStoreError> =>
    Effect.try({
        try: run,
        catch: (cause) => new ExecSessionStoreError({ operation, cause }),
    })

function rollbackQuietly(handle: SqliteHandle): void {
    try {
        handle.exec('ROLLBACK')
    } catch {
        // The transaction may already be closed; the original error wins.
    }
}

type SessionRow = {
    readonly session_id: string
    readonly node_id: string
    readonly actor_id: string
    readonly organization_id: string
    readonly elevation_id: string
    readonly grant_id: string
    readonly process_id: string | null
    readonly command_digest: string
    readonly permissions_json: string
    readonly state: ExecSessionState
    readonly started_at: number
    readonly expires_at: number
    readonly ended_at: number | null
    readonly killed_at: number | null
    readonly kill_reason: string | null
    readonly event_count: number
    readonly head_hash: string
    readonly created_at: number
}

type EventRow = {
    readonly session_id: string
    readonly seq: number
    readonly at: number
    readonly kind: ExecSessionEventKind
    readonly payload: string
    readonly payload_hash: string
    readonly prev_hash: string
    readonly hash: string
}

const SESSION_COLUMNS =
    'session_id, node_id, actor_id, organization_id, elevation_id, grant_id, process_id, command_digest, permissions_json, state, started_at, expires_at, ended_at, killed_at, kill_reason, event_count, head_hash, created_at'

const EVENT_COLUMNS =
    'session_id, seq, at, kind, payload, payload_hash, prev_hash, hash'

function parsePermissions(raw: string): readonly string[] {
    try {
        const value: unknown = JSON.parse(raw)
        return Array.isArray(value)
            ? value.filter(
                  (entry): entry is string => typeof entry === 'string'
              )
            : []
    } catch {
        return []
    }
}

function rowToSession(row: SessionRow): ExecSessionRecord {
    return {
        sessionId: row.session_id,
        nodeId: row.node_id,
        actorId: row.actor_id,
        organizationId: row.organization_id,
        elevationId: row.elevation_id,
        grantId: row.grant_id,
        processId: row.process_id,
        commandDigest: row.command_digest,
        permissions: parsePermissions(row.permissions_json),
        state: row.state,
        startedAt: row.started_at,
        expiresAt: row.expires_at,
        endedAt: row.ended_at,
        killedAt: row.killed_at,
        killReason: row.kill_reason,
        eventCount: row.event_count,
        headHash: row.head_hash,
        createdAt: row.created_at,
    }
}

function rowToEvent(row: EventRow): ExecSessionEvent {
    return {
        sessionId: row.session_id,
        seq: row.seq,
        at: row.at,
        kind: row.kind,
        payload: row.payload,
        payloadHash: row.payload_hash,
        prevHash: row.prev_hash,
        hash: row.hash,
    }
}

function readSessionRow(
    handle: SqliteHandle,
    sessionId: string
): SessionRow | null {
    const row = handle
        .prepare(
            `SELECT ${SESSION_COLUMNS} FROM exec_sessions WHERE session_id = ?`
        )
        .get(sessionId) as SessionRow | null | undefined
    return row ?? null
}

function readSession(
    handle: SqliteHandle,
    sessionId: string
): ExecSessionRecord | null {
    const row = readSessionRow(handle, sessionId)
    return row === null ? null : rowToSession(row)
}

function readEvents(
    handle: SqliteHandle,
    sessionId: string
): ExecSessionEvent[] {
    return (
        handle
            .prepare(
                `SELECT ${EVENT_COLUMNS} FROM exec_session_events WHERE session_id = ? ORDER BY seq ASC`
            )
            .all(sessionId) as EventRow[]
    ).map(rowToEvent)
}

function readKillSwitch(handle: SqliteHandle): ExecSessionKillSwitch {
    const row = handle
        .prepare(
            'SELECT kill_switch_engaged, reason, actor_id, updated_at FROM exec_session_controls WHERE id = 1'
        )
        .get() as
        | {
              kill_switch_engaged: number
              reason: string | null
              actor_id: string | null
              updated_at: number
          }
        | null
        | undefined
    if (row === null || row === undefined) {
        return { engaged: false, reason: null, actorId: null, updatedAt: 0 }
    }
    return {
        engaged: row.kill_switch_engaged === 1,
        reason: row.reason,
        actorId: row.actor_id,
        updatedAt: row.updated_at,
    }
}

function redactedPayloadText(payload: unknown): string {
    const serialized = JSON.stringify(redactExecPayload(payload))
    return serialized === undefined ? 'null' : serialized
}

/** Appends one event inside the caller's transaction and advances the session head. */
function appendEventInTransaction(
    handle: SqliteHandle,
    input: ExecSessionEventInput
): ExecSessionEvent {
    const session = readSessionRow(handle, input.sessionId)
    if (session === null) {
        throw new Error(`exec session '${input.sessionId}' not found`)
    }
    const seq = session.event_count + 1
    const prevHash = session.head_hash
    const payload = redactedPayloadText(input.payload)
    const payloadHash = execSessionPayloadDigest(payload)
    const hash = execSessionEventHash({
        sessionId: input.sessionId,
        seq,
        at: input.at,
        kind: input.kind,
        payloadHash,
        prevHash,
    })
    handle
        .prepare(
            `INSERT INTO exec_session_events
               (session_id, seq, at, kind, payload, payload_hash, prev_hash, hash)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            input.sessionId,
            seq,
            input.at,
            input.kind,
            payload,
            payloadHash,
            prevHash,
            hash
        )
    handle
        .prepare(
            'UPDATE exec_sessions SET event_count = ?, head_hash = ? WHERE session_id = ?'
        )
        .run(seq, hash, input.sessionId)
    return {
        sessionId: input.sessionId,
        seq,
        at: input.at,
        kind: input.kind,
        payload,
        payloadHash,
        prevHash,
        hash,
    }
}

/** Store over an open handle, opening the schema on construction. */
export class ExecSessionStore extends Context.Service<
    ExecSessionStore,
    ExecSessionStoreShape
>()('node-agent/ExecSessionStore') {
    static readonly live = class ExecSessionStoreImpl implements ExecSessionStoreShape {
        private closed = false

        constructor(private readonly handle: SqliteHandle) {
            migrate(handle)
        }

        createSession(
            input: ExecSessionCreateInput
        ): Effect.Effect<ExecSessionRecord, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('createSession', () => {
                const state = input.state ?? 'active'
                handle
                    .prepare(
                        `INSERT INTO exec_sessions
                           (session_id, node_id, actor_id, organization_id, elevation_id, grant_id,
                            process_id, command_digest, permissions_json, state, started_at, expires_at,
                            ended_at, killed_at, kill_reason, event_count, head_hash, created_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, ?, ?)`
                    )
                    .run(
                        input.sessionId,
                        input.nodeId,
                        input.actorId,
                        input.organizationId,
                        input.elevationId,
                        input.grantId,
                        input.processId ?? null,
                        input.commandDigest,
                        JSON.stringify(input.permissions),
                        state,
                        input.startedAt,
                        input.expiresAt,
                        EXEC_SESSION_GENESIS_HASH,
                        input.createdAt
                    )
                const created = readSession(handle, input.sessionId)
                if (created === null) {
                    throw new Error(
                        'created exec session could not be read back'
                    )
                }
                return created
            })
        }

        session(
            sessionId: string
        ): Effect.Effect<ExecSessionRecord | null, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('session', () => readSession(handle, sessionId))
        }

        listSessions(
            filter: ExecSessionFilter = {}
        ): Effect.Effect<readonly ExecSessionRecord[], ExecSessionStoreError> {
            const handle = this.handle
            return attempt('listSessions', () => {
                const clauses: string[] = []
                const params: unknown[] = []
                if (filter.state !== undefined) {
                    clauses.push('state = ?')
                    params.push(filter.state)
                }
                if (filter.nodeId !== undefined) {
                    clauses.push('node_id = ?')
                    params.push(filter.nodeId)
                }
                if (filter.actorId !== undefined) {
                    clauses.push('actor_id = ?')
                    params.push(filter.actorId)
                }
                if (filter.organizationId !== undefined) {
                    clauses.push('organization_id = ?')
                    params.push(filter.organizationId)
                }
                const limit = Math.min(
                    Math.max(Math.floor(filter.limit ?? 100), 1),
                    500
                )
                const where =
                    clauses.length === 0
                        ? ''
                        : ` WHERE ${clauses.join(' AND ')}`
                const rows = handle
                    .prepare(
                        `SELECT ${SESSION_COLUMNS} FROM exec_sessions${where}
                         ORDER BY started_at DESC, session_id DESC LIMIT ?`
                    )
                    .all(...params, limit) as SessionRow[]
                return rows.map(rowToSession)
            })
        }

        appendEvent(
            input: ExecSessionEventInput
        ): Effect.Effect<ExecSessionEvent, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('appendEvent', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const event = appendEventInTransaction(handle, input)
                    handle.exec('COMMIT')
                    return event
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            })
        }

        events(
            sessionId: string
        ): Effect.Effect<readonly ExecSessionEvent[], ExecSessionStoreError> {
            const handle = this.handle
            return attempt('events', () => readEvents(handle, sessionId))
        }

        verifySession(
            sessionId: string
        ): Effect.Effect<ExecSessionVerification, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('verifySession', () => {
                const session = readSession(handle, sessionId)
                if (session === null) {
                    throw new Error(`exec session '${sessionId}' not found`)
                }
                return verifyExecSessionChain({
                    sessionId,
                    events: readEvents(handle, sessionId),
                    eventCount: session.eventCount,
                    headHash: session.headHash,
                })
            })
        }

        setSessionState(
            sessionId: string,
            state: ExecSessionState,
            input: { readonly at: number; readonly reason?: string | null }
        ): Effect.Effect<ExecSessionRecord, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('setSessionState', () => {
                handle
                    .prepare(
                        `UPDATE exec_sessions
                         SET state = ?,
                             ended_at = CASE WHEN ? = 'active' THEN ended_at ELSE COALESCE(ended_at, ?) END,
                             killed_at = CASE WHEN ? = 'killed' THEN ? ELSE killed_at END,
                             kill_reason = CASE WHEN ? = 'killed' THEN ? ELSE kill_reason END
                         WHERE session_id = ?`
                    )
                    .run(
                        state,
                        state,
                        input.at,
                        state,
                        input.at,
                        state,
                        input.reason ?? null,
                        sessionId
                    )
                const updated = readSession(handle, sessionId)
                if (updated === null) {
                    throw new Error(`exec session '${sessionId}' not found`)
                }
                return updated
            })
        }

        endSession(
            sessionId: string,
            at: number
        ): Effect.Effect<ExecSessionRecord, ExecSessionStoreError> {
            return this.setSessionState(sessionId, 'ended', { at })
        }

        killSession(
            sessionId: string,
            at: number,
            reason: string | null
        ): Effect.Effect<ExecSessionRecord, ExecSessionStoreError> {
            return this.setSessionState(sessionId, 'killed', { at, reason })
        }

        expireSession(
            sessionId: string,
            at: number
        ): Effect.Effect<ExecSessionRecord, ExecSessionStoreError> {
            return this.setSessionState(sessionId, 'expired', { at })
        }

        killSwitch(): Effect.Effect<
            ExecSessionKillSwitch,
            ExecSessionStoreError
        > {
            const handle = this.handle
            return attempt('killSwitch', () => readKillSwitch(handle))
        }

        engageKillSwitch(input: {
            readonly reason?: string | null
            readonly actorId?: string | null
            readonly at: number
        }): Effect.Effect<ExecSessionKillSwitch, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('engageKillSwitch', () => {
                handle
                    .prepare(
                        `INSERT INTO exec_session_controls
                           (id, kill_switch_engaged, reason, actor_id, updated_at)
                         VALUES (1, 1, ?, ?, ?)
                         ON CONFLICT (id) DO UPDATE SET
                           kill_switch_engaged = 1,
                           reason = excluded.reason,
                           actor_id = excluded.actor_id,
                           updated_at = excluded.updated_at`
                    )
                    .run(input.reason ?? null, input.actorId ?? null, input.at)
                return readKillSwitch(handle)
            })
        }

        disengageKillSwitch(input: {
            readonly actorId?: string | null
            readonly at: number
        }): Effect.Effect<ExecSessionKillSwitch, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('disengageKillSwitch', () => {
                handle
                    .prepare(
                        `UPDATE exec_session_controls
                         SET kill_switch_engaged = 0, reason = NULL, actor_id = ?, updated_at = ?
                         WHERE id = 1`
                    )
                    .run(input.actorId ?? null, input.at)
                return readKillSwitch(handle)
            })
        }

        killAllActive(input: {
            readonly reason: string
            readonly actorId?: string | null
            readonly at: number
        }): Effect.Effect<number, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('killAllActive', () => {
                handle.exec('BEGIN IMMEDIATE')
                try {
                    const active = handle
                        .prepare(
                            "SELECT session_id FROM exec_sessions WHERE state = 'active' ORDER BY started_at, session_id"
                        )
                        .all() as { readonly session_id: string }[]
                    for (const row of active) {
                        appendEventInTransaction(handle, {
                            sessionId: row.session_id,
                            at: input.at,
                            kind: 'kill',
                            payload: {
                                reason: input.reason,
                                actorId: input.actorId ?? null,
                                scope: 'kill_switch',
                            },
                        })
                        handle
                            .prepare(
                                `UPDATE exec_sessions
                                 SET state = 'killed',
                                     ended_at = COALESCE(ended_at, ?),
                                     killed_at = ?,
                                     kill_reason = ?
                                 WHERE session_id = ?`
                            )
                            .run(
                                input.at,
                                input.at,
                                input.reason,
                                row.session_id
                            )
                    }
                    handle.exec('COMMIT')
                    return active.length
                } catch (error) {
                    rollbackQuietly(handle)
                    throw error
                }
            })
        }

        ping(): Effect.Effect<void, ExecSessionStoreError> {
            const handle = this.handle
            return attempt('ping', () => {
                handle.prepare('SELECT 1 AS ok').get()
            })
        }

        close(): Effect.Effect<void> {
            return Effect.sync(() => {
                if (this.closed) return
                this.closed = true
                this.handle.close()
            })
        }
    }
}

/** Opens (creating the directory owner-only) the exec session DB in `directory` and migrates it. */
export async function openExecSessionStore(
    directory: string,
    fileName = 'exec-sessions.db'
): Promise<ExecSessionStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = `${directory}/${fileName}`
    mkdirSync(dirname(path), { recursive: true })
    const handle = await openSqlite(path)
    chmodSync(path, 0o600)
    return new ExecSessionStore.live(handle)
}
