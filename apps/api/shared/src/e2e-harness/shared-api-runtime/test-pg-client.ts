import {
    layer as pgClientLayer,
    PgClient as PgClientTag,
} from '@effect/sql-pg/PgClient'
import { Effect } from 'effect'
import * as Redacted from 'effect/Redacted'

import {
    DynamicDatabaseClient,
    POOL_SIZING,
} from '../../core/modules/database/global/global-database-clients'

import type { RuntimeTestDatabase } from './types'

/**
 * Test-only Effect PgClient helpers for the e2e harness.
 *
 * Nothing under `e2e-harness/` is imported by production code. Each single-shot
 * helper builds a scoped PgClient (one connection, no warm minimum, bounded
 * connect/acquire) and lets the Effect scope close its pool on success or
 * failure, so retries and failed assertions never leak sockets.
 */
const TEST_PG_TIMEOUT_MS = 5_000

function testPgClientLayer(url: string) {
    return pgClientLayer({
        url: Redacted.make(url),
        maxConnections: 1,
        minConnections: 0,
        connectTimeout: TEST_PG_TIMEOUT_MS,
        acquireTimeout: TEST_PG_TIMEOUT_MS,
    })
}

export async function runTestPgQuery<
    T extends Record<string, unknown> = Record<string, unknown>,
>(
    url: string,
    query: string,
    params?: ReadonlyArray<unknown>
): Promise<ReadonlyArray<T>> {
    return await Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const client = yield* PgClientTag
                return yield* client.unsafe<T>(query, params)
            }).pipe(Effect.provide(testPgClientLayer(url)))
        )
    )
}

/**
 * Test-only Promise face used by e2e specs for direct database assertions.
 * Backed by one DynamicDatabaseClient over the Effect PgClient; `close()`
 * closes every scope it opened and never fails.
 */
export function createRuntimeTestDatabase(
    databaseUrl: string
): RuntimeTestDatabase {
    const client = new DynamicDatabaseClient({
        label: 'e2e-runtime-assertions',
        sizing: POOL_SIZING,
        resolveUrl: () => databaseUrl,
    })

    return {
        async query<T extends Record<string, unknown> = Record<string, unknown>>(
            sql: string,
            params?: ReadonlyArray<unknown>
        ): Promise<{ rows: T[] }> {
            const rows = await Effect.runPromise(
                client.client.unsafe<T>(sql, params)
            )
            return { rows: [...rows] }
        },
        async close(): Promise<void> {
            await Effect.runPromise(client.closeAll())
        },
    }
}
