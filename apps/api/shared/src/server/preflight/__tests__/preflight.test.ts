import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { checkDatabase, checkMigrations, checkRedis } from '../checks'
import { PreflightService } from '../preflight.service'
import { runPreflight } from '../runner'
import { PreflightDependency, type CheckContext } from '../types'

/**
 * A context that answers however the test wants, recording what was asked.
 *
 * The checks are pure functions over a {@link CheckContext} precisely so they can
 * be exercised like this — no database, no Redis, no Nest container.
 */
function contextOf(options: {
    query?: (sql: string) => Promise<Record<string, unknown>[]>
    tcp?: () => Promise<void>
    env?: Record<string, string>
}): CheckContext {
    return {
        env: (key) => options.env?.[key],
        query: options.query ?? (() => Promise.resolve([])),
        tcp: options.tcp ?? (() => Promise.resolve(undefined)),
        log: () => undefined,
    }
}

describe('checkDatabase', () => {
    it('passes when the query succeeds', async () => {
        const result = await checkDatabase(
            contextOf({ query: () => Promise.resolve([{ '?column?': 1 }]) })
        )

        expect(result.outcome).toBe('ok')
        expect(result.dependency).toBe(PreflightDependency.Database)
    })

    it("fails with the driver's message when the query throws", async () => {
        const result = await checkDatabase(
            contextOf({
                query: () =>
                    Promise.reject(
                        new Error('connect ECONNREFUSED 127.0.0.1:5432')
                    ),
            })
        )

        // The message is kept verbatim: it is the most useful thing an operator gets.
        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('ECONNREFUSED')
    })
})

describe('checkMigrations', () => {
    it('passes when at least one migration is recorded', async () => {
        const result = await checkMigrations(
            contextOf({ query: () => Promise.resolve([{ applied: 38 }]) })
        )

        expect(result.outcome).toBe('ok')
        expect(result.detail).toContain('38')
    })

    it('fails when the journal exists but is empty', async () => {
        // The case reachability cannot catch: a fresh Postgres accepts connections
        // and every query fails with `relation ... does not exist`.
        const result = await checkMigrations(
            contextOf({ query: () => Promise.resolve([{ applied: 0 }]) })
        )

        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('no migrations applied')
    })

    it('fails when the journal table does not exist', async () => {
        const result = await checkMigrations(
            contextOf({
                query: () =>
                    Promise.reject(
                        new Error(
                            'relation "drizzle.__drizzle_migrations" does not exist'
                        )
                    ),
            })
        )

        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('does not exist')
    })

    it('fails on an unreadable count rather than assuming zero', async () => {
        const result = await checkMigrations(
            contextOf({ query: () => Promise.resolve([]) })
        )

        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('unreadable')
    })
})

describe('checkRedis', () => {
    it('passes when the TCP connect succeeds at the managed endpoint', async () => {
        const tcp = vi.fn(() => Promise.resolve(undefined))
        const result = await checkRedis(
            contextOf({
                tcp,
                env: {
                    MANAGED_REDIS_ENABLED: 'true',
                    MANAGED_REDIS_HOST: 'redis',
                    MANAGED_REDIS_PORT: '6379',
                },
            })
        )

        expect(result.outcome).toBe('ok')
        expect(tcp).toHaveBeenCalledWith('redis', 6379, expect.any(Number))
    })

    it('defaults to the supervised service name when nothing is managed', async () => {
        const tcp = vi.fn(() => Promise.resolve(undefined))
        await checkRedis(contextOf({ tcp, env: {} }))

        expect(tcp).toHaveBeenCalledWith(
            'deployer-redis',
            6379,
            expect.any(Number)
        )
    })

    it('fails on an unparseable URL instead of throwing', async () => {
        const result = await checkRedis(
            contextOf({
                env: {
                    MANAGED_REDIS_ENABLED: 'true',
                    MANAGED_REDIS_URL: 'not a url',
                },
            })
        )

        expect(result.outcome).toBe('failed')
        expect(result.detail).toContain('unparseable')
    })
})

describe('runPreflight', () => {
    it('is ready when every dependency passes', async () => {
        const report = await runPreflight({
            context: contextOf({
                query: () => Promise.resolve([{ applied: 3 }]),
                tcp: () => Promise.resolve(undefined),
                env: {
                    MANAGED_REDIS_ENABLED: 'true',
                    MANAGED_REDIS_HOST: 'redis',
                    MANAGED_REDIS_PORT: '6379',
                },
            }),
            dependencies: [
                PreflightDependency.Database,
                PreflightDependency.Migrations,
                PreflightDependency.Redis,
            ],
            policy: { waitMs: 0, retryEveryMs: 0 },
        })

        expect(report.ready).toBe(true)
        expect(report.results).toHaveLength(3)
        expect(report.results.every((result) => result.outcome === 'ok')).toBe(
            true
        )
    })

    it('reports every failing dependency rather than stopping at the first', async () => {
        const report = await runPreflight({
            context: contextOf({
                query: () => Promise.reject(new Error('no database')),
                tcp: () => Promise.reject(new Error('no redis')),
                env: {},
            }),
            dependencies: [
                PreflightDependency.Database,
                PreflightDependency.Migrations,
                PreflightDependency.Redis,
            ],
            policy: { waitMs: 0, retryEveryMs: 0 },
        })

        expect(report.ready).toBe(false)
        // "Is the database down?" and "are migrations applied?" are different
        // questions with different fixes, so both answers are reported.
        expect(
            report.results.filter((result) => result.outcome === 'failed')
        ).toHaveLength(3)
    })

    it('retries until the deadline, then reports', async () => {
        let attempts = 0
        const report = await runPreflight({
            context: contextOf({
                query: () => {
                    attempts += 1
                    // Fail the first pass, succeed on the second — the case a boot must
                    // survive (a dependency still starting).
                    return attempts <= 2
                        ? Promise.reject(new Error('not yet'))
                        : Promise.resolve([{ applied: 1 }])
                },
            }),
            dependencies: [
                PreflightDependency.Database,
                PreflightDependency.Migrations,
            ],
            policy: { waitMs: 5_000, retryEveryMs: 1 },
        })

        expect(report.ready).toBe(true)
        expect(attempts).toBeGreaterThan(2)
    })

    it('gives up when the deadline passes', async () => {
        const started = Date.now()
        const report = await runPreflight({
            context: contextOf({
                query: () => Promise.reject(new Error('still down')),
            }),
            dependencies: [PreflightDependency.Database],
            policy: { waitMs: 30, retryEveryMs: 10 },
        })

        expect(report.ready).toBe(false)
        expect(Date.now() - started).toBeGreaterThanOrEqual(30)
    })

    it('is ready when there is nothing to check', async () => {
        const report = await runPreflight({
            context: contextOf({}),
            dependencies: [],
            policy: { waitMs: 0, retryEveryMs: 0 },
        })

        expect(report.ready).toBe(true)
        expect(report.results).toEqual([])
    })
})

describe('PreflightService with a PgClient', () => {
    it('runs the database and migrations checks through queryTextValues', async () => {
        const queryTextValues = vi.fn((sql: string) =>
            Effect.succeed(
                sql.includes('drizzle.__drizzle_migrations')
                    ? {
                          fields: [{ name: 'applied', dataTypeId: 23 }],
                          values: [['3']],
                      }
                    : { fields: [], values: [[]] }
            )
        )
        const service = new PreflightService.live({
            dependencies: [
                PreflightDependency.Database,
                PreflightDependency.Migrations,
            ],
            policy: { waitMs: 0, retryEveryMs: 0 },
            client: { queryTextValues } as never,
        })

        const report = await Effect.runPromise(service.run())

        expect(report.ready).toBe(true)
        expect(queryTextValues).toHaveBeenCalledWith('SELECT 1')
        expect(queryTextValues).toHaveBeenCalledWith(
            expect.stringContaining('drizzle.__drizzle_migrations')
        )
    })
})
