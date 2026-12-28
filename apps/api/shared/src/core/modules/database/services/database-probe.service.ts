import {
    layer as pgClientLayer,
    PgClient as PgClientTag,
} from '@effect/sql-pg/PgClient'
import { Context, Effect, Redacted } from 'effect'

export type ProbeResult = {
    reachable: boolean
    latencyMs: number
    error?: string
}

export type DatabaseProbeServiceShape = {
    /** One `SELECT 1` over a throwaway connection. Never fails: an unreachable database is the answer, with a categorised error. */
    readonly probe: (
        databaseUrl: string,
        options?: { timeout?: number }
    ) => Effect.Effect<ProbeResult>
    /** `probe` with backoff between attempts. */
    readonly probeWithRetry: (
        databaseUrl: string,
        maxRetries?: number
    ) => Effect.Effect<ProbeResult>
}

const categorizeError = (message: string): string => {
    if (message.includes('ECONNREFUSED'))
        return 'Connection refused — is the database running?'
    if (message.includes('ETIMEDOUT') || message.includes('timeout'))
        return 'Connection timed out — check network/firewall.'
    if (message.includes('ENOTFOUND'))
        return 'Hostname not resolved — check DNS.'
    if (message.includes('password') || message.includes('authentication'))
        return 'Authentication failed.'
    if (message.includes('does not exist')) return 'Database does not exist.'
    return `Database error: ${message}`
}

const probeOnce = (
    databaseUrl: string,
    timeout: number
): Effect.Effect<ProbeResult> =>
    Effect.suspend(() => {
        const start = Date.now()
        const failed = (cause: unknown): Effect.Effect<ProbeResult> => {
            const message =
                cause instanceof Error ? cause.message : String(cause)
            return Effect.succeed({
                reachable: false,
                latencyMs: Date.now() - start,
                error: categorizeError(message),
            })
        }

        return Effect.scoped(
            Effect.gen(function* () {
                const client = yield* PgClientTag
                yield* client.unsafe<Record<string, unknown>>('SELECT 1')
                return {
                    reachable: true,
                    latencyMs: Date.now() - start,
                }
            }).pipe(
                Effect.provide(
                    pgClientLayer({
                        url: Redacted.make(databaseUrl.trim()),
                        maxConnections: 1,
                        minConnections: 0,
                        connectTimeout: timeout,
                        acquireTimeout: timeout,
                        idleTimeout: 1_000,
                    })
                )
            )
        ).pipe(
            Effect.catch((error) => failed(error)),
            Effect.catchDefect((defect) => failed(defect))
        )
    })

export class DatabaseProbeService extends Context.Service<
    DatabaseProbeService,
    DatabaseProbeServiceShape
>()('shared/DatabaseProbeService') {
    static readonly live = class DatabaseProbeServiceImpl implements DatabaseProbeServiceShape {
        probe(
            databaseUrl: string,
            options?: { timeout?: number }
        ): ReturnType<DatabaseProbeServiceShape['probe']> {
            return probeOnce(databaseUrl, options?.timeout ?? 5_000)
        }

        probeWithRetry(
            databaseUrl: string,
            maxRetries = 3
        ): ReturnType<DatabaseProbeServiceShape['probeWithRetry']> {
            return Effect.gen({ self: this }, function* () {
                for (let attempt = 1; attempt <= maxRetries; attempt++) {
                    const result = yield* this.probe(databaseUrl, {
                        timeout: 5_000,
                    })
                    if (result.reachable) return result
                    if (attempt < maxRetries)
                        yield* Effect.sleep(1000 * Math.pow(2, attempt - 1))
                }
                return yield* this.probe(databaseUrl, { timeout: 5_000 })
            })
        }
    }
}
