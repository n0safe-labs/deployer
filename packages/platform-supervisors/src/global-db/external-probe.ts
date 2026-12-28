import { layer as pgClientLayer, PgClient } from '@effect/sql-pg/PgClient'
import { Cause, Effect, Redacted } from 'effect'

import { sanitizeFailureCause } from '../errors'

export type ExternalDatabaseObservation = {
    readonly select1: {
        readonly ok: boolean
        readonly latencyMs: number | null
    }
    readonly tableCount: number
    readonly tables: string[]
    readonly database: string
    /** Sanitized reason the probe failed; observation-only, never part of the supervisor payload. */
    readonly failureReason?: string
}

const unreachable = (
    database: string,
    failureReason?: string
): ExternalDatabaseObservation => ({
    select1: { ok: false, latencyMs: null },
    tableCount: 0,
    tables: [],
    database,
    ...(failureReason === undefined ? {} : { failureReason }),
})

/**
 * `SELECT 1` plus the public table listing against an operator-provided database URL. Never fails: a
 * database that cannot be reached or queried is an observation (`select1.ok: false`), not an error.
 * The connection pool lives exactly as long as the probe, so interrupting it closes the connection
 * and cancels whatever is in flight.
 */
export const probeExternalDatabase = (
    databaseUrl: string
): Effect.Effect<ExternalDatabaseObservation> => {
    const url = databaseUrl.trim()
    const database = url.split('/').pop() ?? 'unknown'
    if (url === '')
        return Effect.succeed(unreachable(database, 'database URL is empty'))

    return Effect.scoped(
        Effect.gen(function* () {
            const client = yield* PgClient
            const startedAt = Date.now()
            yield* client.unsafe('SELECT 1')
            const latencyMs = Date.now() - startedAt
            const rows = yield* client.unsafe<{ table_name: string }>(
                `SELECT table_name FROM information_schema.tables
				 WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
				 ORDER BY table_name`
            )
            const tables = rows.map((row) => row.table_name)
            return {
                select1: { ok: true, latencyMs },
                tableCount: tables.length,
                tables,
                database,
            }
        })
    ).pipe(
        Effect.provide(
            pgClientLayer({
                url: Redacted.make(url),
                maxConnections: 1,
                connectTimeout: 5_000,
            })
        ),
        Effect.catchCause((cause) =>
            Effect.succeed(
                unreachable(database, sanitizeFailureCause(Cause.squash(cause)))
            )
        )
    )
}
