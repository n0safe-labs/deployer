import { Effect } from 'effect'

import {
    ConnectorDriverPort,
    type ConnectorConnection,
    type ConnectorDriverQueryResult,
    type ConnectorDriverShape,
    type ConnectorDriverTestResult,
    type ConnectorDriverUnavailable,
} from './connectors.port'
import {
    buildBoundedReadOnlySql,
    driverManualPath,
    normalizeConnectorDialect,
    sanitizeConnectorError,
    validateReadOnlySql,
    type ConnectorDialect,
} from './connectors.rules'

/**
 * Live Bun.SQL connector driver.
 *
 * Bun 1.4 ships `Bun.SQL` natively for Postgres, MySQL and SQLite, so this
 * adapter needs no npm dependency. It is injected through `ConnectorDriverPort`
 * and unit tests use a fake port; the real adapter can be exercised against
 * SQLite in memory without a server.
 *
 * Every call opens a short-lived SQL client, runs with a hard timeout, closes
 * the client, normalizes values into JSON-safe shapes and returns a typed
 * result. It never throws raw driver errors: failures are sanitized with the
 * connection password scrubbed before the service persists or returns them.
 */
type BunSqlClient = {
    unsafe(query: string): unknown
    close(): Promise<void> | void
}

type BunSqlConstructor = new (url: string) => BunSqlClient

const sqlConstructor = (): BunSqlConstructor | null => {
    const bun = (globalThis as { Bun?: { SQL?: BunSqlConstructor } }).Bun
    return bun?.SQL ?? null
}

class ConnectorDriverTimeoutError extends Error {
    constructor(readonly timeoutMs: number) {
        super(`query timed out after ${String(timeoutMs)} ms`)
        this.name = 'ConnectorDriverTimeoutError'
    }
}

/** Supported dialects for the Bun.SQL adapter; anything else is unavailable. */
export function driverSupportsDialect(dialect: string): boolean {
    return normalizeConnectorDialect(dialect) !== null
}

/** Build the connection URL from validated metadata. Never logged or returned. */
export function buildConnectorDriverUrl(
    connection: ConnectorConnection
): string | null {
    const dialect = normalizeConnectorDialect(connection.dialect)
    if (dialect === null) return null
    if (dialect === 'sqlite') {
        if (connection.database === '') return null
        return `sqlite://${connection.database}`
    }
    if (
        connection.host === null ||
        connection.host === '' ||
        connection.username === null ||
        connection.username === ''
    ) {
        return null
    }
    const port = connection.port ?? (dialect === 'postgres' ? 5432 : 3306)
    const host =
        connection.host.includes(':') && !connection.host.startsWith('[')
            ? `[${connection.host}]`
            : connection.host
    const user = encodeURIComponent(connection.username)
    const auth =
        connection.password === null || connection.password === ''
            ? user
            : `${user}:${encodeURIComponent(connection.password)}`
    const database = encodeURIComponent(connection.database)
    if (dialect === 'postgres') {
        const ssl =
            connection.sslMode === 'prefer'
                ? ''
                : `?sslmode=${encodeURIComponent(connection.sslMode)}`
        return `postgres://${auth}@${host}:${String(port)}/${database}${ssl}`
    }
    const ssl =
        connection.sslMode === 'disable' || connection.sslMode === 'prefer'
            ? ''
            : '?ssl=true'
    return `mysql://${auth}@${host}:${String(port)}/${database}${ssl}`
}

function normalizeValue(value: unknown, depth = 0): unknown {
    if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean'
    ) {
        return value
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : String(value)
    }
    if (typeof value === 'bigint') return value.toString()
    if (value instanceof Date) return value.toISOString()
    if (value instanceof Uint8Array) {
        return Buffer.from(value).toString('base64')
    }
    if (depth >= 3) return JSON.stringify(value)
    if (Array.isArray(value)) {
        return value.map((item) => normalizeValue(item, depth + 1))
    }
    if (typeof value === 'object') {
        const out: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(
            value as Record<string, unknown>
        )) {
            out[key] = normalizeValue(child, depth + 1)
        }
        return out
    }
    if (typeof value === 'symbol') return value.toString()
    if (typeof value === 'function') return value.toString()
    return 'undefined'
}

function normalizeRows(
    raw: readonly unknown[],
    maxRows: number
): {
    columns: string[]
    rows: Record<string, unknown>[]
    truncated: boolean
} {
    const columns: string[] = []
    const seen = new Set<string>()
    const rows: Record<string, unknown>[] = []
    let truncated = false
    for (const entry of raw) {
        if (rows.length >= maxRows) {
            truncated = true
            break
        }
        if (
            entry === null ||
            typeof entry !== 'object' ||
            Array.isArray(entry)
        ) {
            continue
        }
        const row: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(
            entry as Record<string, unknown>
        )) {
            if (!seen.has(key)) {
                seen.add(key)
                columns.push(key)
            }
            row[key] = normalizeValue(value)
        }
        rows.push(row)
    }
    return { columns, rows, truncated }
}

const unavailableFor = (dialect: string): ConnectorDriverUnavailable => ({
    kind: 'unavailable',
    dialect,
    manualPath: driverManualPath(dialect),
})

class BunSqlConnectorDriver implements ConnectorDriverShape {
    constructor(
        private readonly resolveSqlConstructor: () => BunSqlConstructor | null = sqlConstructor
    ) {}

    private async runQuery(
        connection: ConnectorConnection,
        sqlText: string,
        timeoutMs: number
    ): Promise<
        | { kind: 'ok'; raw: unknown[] }
        | { kind: 'failed'; reason: string }
        | ConnectorDriverUnavailable
    > {
        const normalized = normalizeConnectorDialect(connection.dialect)
        if (normalized === null) {
            return unavailableFor(connection.dialect)
        }
        const ctor = this.resolveSqlConstructor()
        if (ctor === null) {
            return unavailableFor(normalized)
        }
        const url = buildConnectorDriverUrl({
            ...connection,
            dialect: normalized,
        })
        if (url === null) {
            return {
                kind: 'failed',
                reason: `driver=${normalized} connection metadata is incomplete`,
            }
        }
        let client: BunSqlClient | undefined
        let closed = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const closeQuietly = async () => {
            if (closed || client === undefined) return
            closed = true
            try {
                await Promise.resolve(client.close())
            } catch {
                // Closing a broken connection is best-effort; the original error wins.
            }
        }
        try {
            const activeClient = new ctor(url)
            client = activeClient
            const queryPromise = Promise.resolve().then(() =>
                activeClient.unsafe(sqlText)
            )
            // A timed-out query may reject later after the race is lost; keep
            // that rejection observed so it never becomes unhandled.
            void queryPromise.catch(() => undefined)
            const result = await Promise.race([
                queryPromise,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => {
                        reject(new ConnectorDriverTimeoutError(timeoutMs))
                    }, timeoutMs)
                }),
            ])
            if (!Array.isArray(result)) {
                return {
                    kind: 'failed',
                    reason: `driver=${normalized} returned an unexpected result shape`,
                }
            }
            return { kind: 'ok', raw: result }
        } catch (error) {
            if (error instanceof ConnectorDriverTimeoutError) {
                await closeQuietly()
                return {
                    kind: 'failed',
                    reason: `driver=${normalized} ${error.message}`,
                }
            }
            return {
                kind: 'failed',
                reason: `driver=${normalized} ${sanitizeConnectorError(error, [connection.password])}`,
            }
        } finally {
            if (timer !== undefined) clearTimeout(timer)
            await closeQuietly()
        }
    }

    testConnection(input: {
        readonly connection: ConnectorConnection
        readonly timeoutMs: number
    }): Effect.Effect<ConnectorDriverTestResult> {
        return Effect.promise(async (): Promise<ConnectorDriverTestResult> => {
            try {
                const startedAt = Date.now()
                const result = await this.runQuery(
                    input.connection,
                    'SELECT 1',
                    input.timeoutMs
                )
                if (result.kind === 'unavailable') return result
                if (result.kind === 'failed') {
                    return { kind: 'failed', reason: result.reason }
                }
                return {
                    kind: 'ok',
                    latencyMs: Math.max(0, Date.now() - startedAt),
                }
            } catch (error) {
                return {
                    kind: 'failed',
                    reason: sanitizeConnectorError(error, [
                        input.connection.password,
                    ]),
                }
            }
        })
    }

    executeReadOnlyQuery(input: {
        readonly connection: ConnectorConnection
        readonly sql: string
        readonly maxRows: number
        readonly timeoutMs: number
    }): Effect.Effect<ConnectorDriverQueryResult> {
        return Effect.promise(async (): Promise<ConnectorDriverQueryResult> => {
            try {
                const dialect = normalizeConnectorDialect(
                    input.connection.dialect
                )
                if (dialect === null) {
                    return unavailableFor(input.connection.dialect)
                }
                const validation = validateReadOnlySql(input.sql, dialect)
                if (!validation.ok) {
                    return {
                        kind: 'failed',
                        reason: `query_not_read_only: ${validation.reason}`,
                    }
                }
                const result = await this.runQuery(
                    input.connection,
                    buildBoundedReadOnlySql(validation, input.maxRows),
                    input.timeoutMs
                )
                if (result.kind === 'unavailable') return result
                if (result.kind === 'failed') return result
                const capped = normalizeRows(result.raw, input.maxRows)
                return {
                    kind: 'ok',
                    columns: capped.columns,
                    rows: capped.rows,
                    truncated: capped.truncated,
                }
            } catch (error) {
                return {
                    kind: 'failed',
                    reason: sanitizeConnectorError(error, [
                        input.connection.password,
                    ]),
                }
            }
        })
    }
}

export class BunSqlConnectorDriverLive extends BunSqlConnectorDriver {
    static readonly live = BunSqlConnectorDriver
}

export { ConnectorDriverPort }
export type { ConnectorDialect }
