import { chmodSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { EngineBrokerCapability } from '@deployer/node-agent-contracts/node/engine-broker'

import { type SqliteHandle, openSqlite } from '../sqlite'

/** The node's engine broker grants/audit store could not be read or written. */
export class EngineBrokerStoreError extends domainError(
    'EngineBrokerStoreError',
    'dependency_missing'
)<{
    readonly operation: string
}>() {
    override publicMessage() {
        return `The node's engine broker store failed during ${this.operation}`
    }
}

export type EngineBrokerGrantInput = {
    readonly callerId: string
    readonly capability: EngineBrokerCapability
    readonly grantedBy: string
    readonly now: number
}

export type EngineBrokerRevokeInput = {
    readonly callerId: string
    readonly capability: EngineBrokerCapability
    readonly now: number
}

export type EngineBrokerAuditInput = {
    readonly callerId: string
    readonly capability: string
    readonly verb: string
    readonly allowed: boolean
    readonly reason: string
    readonly requestHash: string
    readonly createdAt: number
}

export type EngineBrokerAuditEntry = {
    readonly id: number
    readonly callerId: string
    readonly capability: string
    readonly verb: string
    readonly allowed: boolean
    readonly reason: string
    readonly requestHash: string
    readonly createdAt: number
}

export type EngineBrokerAuditListOptions = {
    readonly callerId?: string
    readonly limit?: number
}

export type EngineBrokerStoreShape = {
    readonly grant: (
        input: EngineBrokerGrantInput
    ) => Effect.Effect<void, EngineBrokerStoreError>
    readonly revoke: (
        input: EngineBrokerRevokeInput
    ) => Effect.Effect<boolean, EngineBrokerStoreError>
    readonly capabilitiesFor: (
        callerId: string
    ) => Effect.Effect<
        readonly EngineBrokerCapability[],
        EngineBrokerStoreError
    >
    readonly isGranted: (
        callerId: string,
        capability: EngineBrokerCapability
    ) => Effect.Effect<boolean, EngineBrokerStoreError>
    readonly recordAudit: (
        input: EngineBrokerAuditInput
    ) => Effect.Effect<EngineBrokerAuditEntry, EngineBrokerStoreError>
    readonly listAudit: (
        options?: EngineBrokerAuditListOptions
    ) => Effect.Effect<
        readonly EngineBrokerAuditEntry[],
        EngineBrokerStoreError
    >
    readonly ping: () => Effect.Effect<void, EngineBrokerStoreError>
    readonly close: () => Effect.Effect<void>
}

const MIGRATIONS: readonly string[] = [
    `CREATE TABLE engine_broker_grants (
       caller_id TEXT NOT NULL,
       capability TEXT NOT NULL,
       granted_by TEXT NOT NULL,
       granted_at INTEGER NOT NULL,
       revoked_at INTEGER NULL,
       PRIMARY KEY (caller_id, capability)
     );
     CREATE TABLE engine_broker_audit (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       caller_id TEXT NOT NULL,
       capability TEXT NOT NULL,
       verb TEXT NOT NULL,
       allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
       reason TEXT NOT NULL,
       request_hash TEXT NOT NULL,
       created_at INTEGER NOT NULL
     );
     CREATE INDEX engine_broker_audit_caller_id
       ON engine_broker_audit (caller_id, id DESC);`,
]

const REQUEST_HASH_PATTERN = /^[0-9a-f]{64}$/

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

function assertText(name: string, value: string, max: number): void {
    if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.length > max ||
        value.includes('\0')
    ) {
        throw new Error(
            `${name} must be a non-empty string up to ${String(max)}`
        )
    }
}

function assertSafeInteger(name: string, value: number): void {
    if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 0
    ) {
        throw new Error(`${name} must be a non-negative safe integer`)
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

const attempt = <A>(
    operation: string,
    run: () => A
): Effect.Effect<A, EngineBrokerStoreError> =>
    Effect.try({
        try: run,
        catch: (cause) => new EngineBrokerStoreError({ operation, cause }),
    })

type GrantRow = {
    readonly capability: string
}

type AuditRow = {
    readonly id: number
    readonly caller_id: string
    readonly capability: string
    readonly verb: string
    readonly allowed: number
    readonly reason: string
    readonly request_hash: string
    readonly created_at: number
}

function auditEntryOf(row: AuditRow): EngineBrokerAuditEntry {
    return {
        id: row.id,
        callerId: row.caller_id,
        capability: row.capability,
        verb: row.verb,
        allowed: row.allowed === 1,
        reason: row.reason,
        requestHash: row.request_hash,
        createdAt: row.created_at,
    }
}

/** Store over an open handle; specs use an in-memory handle through this entry point. */
export function engineBrokerStoreOver(
    handle: SqliteHandle
): EngineBrokerStoreShape {
    migrate(handle)
    let closed = false

    return {
        grant: (input) =>
            attempt('grant', () => {
                assertText('callerId', input.callerId, 128)
                assertText('capability', input.capability, 64)
                assertText('grantedBy', input.grantedBy, 128)
                assertSafeInteger('grantedAt', input.now)
                handle
                    .prepare(
                        `INSERT INTO engine_broker_grants
                           (caller_id, capability, granted_by, granted_at, revoked_at)
                         VALUES (?, ?, ?, ?, NULL)
                         ON CONFLICT (caller_id, capability)
                         DO UPDATE SET granted_by = excluded.granted_by,
                                       granted_at = excluded.granted_at,
                                       revoked_at = NULL`
                    )
                    .run(
                        input.callerId,
                        input.capability,
                        input.grantedBy,
                        input.now
                    )
            }),

        revoke: (input) =>
            attempt('revoke', () => {
                assertText('callerId', input.callerId, 128)
                assertText('capability', input.capability, 64)
                assertSafeInteger('revokedAt', input.now)
                const result = handle
                    .prepare(
                        `UPDATE engine_broker_grants
                         SET revoked_at = ?
                         WHERE caller_id = ? AND capability = ? AND revoked_at IS NULL`
                    )
                    .run(input.now, input.callerId, input.capability)
                return changedRows(result) > 0
            }),

        capabilitiesFor: (callerId) =>
            attempt('capabilitiesFor', () => {
                assertText('callerId', callerId, 128)
                const rows = handle
                    .prepare(
                        `SELECT capability FROM engine_broker_grants
                         WHERE caller_id = ? AND revoked_at IS NULL
                         ORDER BY capability ASC`
                    )
                    .all(callerId) as GrantRow[]
                return rows.map(
                    (row) => row.capability as EngineBrokerCapability
                )
            }),

        isGranted: (callerId, capability) =>
            attempt('isGranted', () => {
                assertText('callerId', callerId, 128)
                assertText('capability', capability, 64)
                const row = handle
                    .prepare(
                        `SELECT 1 AS granted FROM engine_broker_grants
                         WHERE caller_id = ? AND capability = ?
                           AND revoked_at IS NULL`
                    )
                    .get(callerId, capability) as
                    { readonly granted?: number } | null | undefined
                return row !== null && row !== undefined
            }),

        recordAudit: (input) =>
            attempt('recordAudit', () => {
                assertText('callerId', input.callerId, 128)
                assertText('capability', input.capability, 128)
                assertText('verb', input.verb, 64)
                assertText('reason', input.reason, 256)
                if (!REQUEST_HASH_PATTERN.test(input.requestHash)) {
                    throw new Error(
                        'requestHash must be a 64-character hex string'
                    )
                }
                assertSafeInteger('createdAt', input.createdAt)
                handle
                    .prepare(
                        `INSERT INTO engine_broker_audit
                           (caller_id, capability, verb, allowed, reason,
                            request_hash, created_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?)`
                    )
                    .run(
                        input.callerId,
                        input.capability,
                        input.verb,
                        input.allowed ? 1 : 0,
                        input.reason,
                        input.requestHash,
                        input.createdAt
                    )
                const row = handle
                    .prepare('SELECT last_insert_rowid() AS id')
                    .get() as { readonly id: number } | null | undefined
                return {
                    id: row?.id ?? 0,
                    callerId: input.callerId,
                    capability: input.capability,
                    verb: input.verb,
                    allowed: input.allowed,
                    reason: input.reason,
                    requestHash: input.requestHash,
                    createdAt: input.createdAt,
                }
            }),

        listAudit: (options = {}) =>
            attempt('listAudit', () => {
                const limit = options.limit ?? 100
                if (
                    typeof limit !== 'number' ||
                    !Number.isSafeInteger(limit) ||
                    limit < 1 ||
                    limit > 500
                ) {
                    throw new Error(
                        'limit must be an integer between 1 and 500'
                    )
                }
                if (options.callerId !== undefined) {
                    assertText('callerId', options.callerId, 128)
                }
                const rows =
                    options.callerId === undefined
                        ? (handle
                              .prepare(
                                  `SELECT id, caller_id, capability, verb,
                                          allowed, reason, request_hash, created_at
                                   FROM engine_broker_audit
                                   ORDER BY id DESC
                                   LIMIT ?`
                              )
                              .all(limit) as AuditRow[])
                        : (handle
                              .prepare(
                                  `SELECT id, caller_id, capability, verb,
                                          allowed, reason, request_hash, created_at
                                   FROM engine_broker_audit
                                   WHERE caller_id = ?
                                   ORDER BY id DESC
                                   LIMIT ?`
                              )
                              .all(options.callerId, limit) as AuditRow[])
                return rows.map(auditEntryOf)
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

/** Opens (creating the directory owner-only) the engine broker store in `directory`. */
export async function openEngineBrokerStore(
    directory: string,
    fileName = 'engine-broker.sqlite'
): Promise<EngineBrokerStoreShape> {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const path = join(directory, fileName)
    mkdirSync(dirname(path), { recursive: true })
    const handle = await openSqlite(path)
    chmodSync(path, 0o600)
    return engineBrokerStoreOver(handle)
}

/** The node's engine broker grants and audit trail. */
export class EngineBrokerStore extends Context.Service<
    EngineBrokerStore,
    EngineBrokerStoreShape
>()('node-agent/EngineBrokerStore') {}
