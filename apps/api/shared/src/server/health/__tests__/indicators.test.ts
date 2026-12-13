import { statfs } from 'node:fs/promises'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { Pool } from 'pg'

// `statfs` delegates to the real one unless a test overrides it, so the unreadable-path
// case stays real while the free-space case does not depend on how full this machine is.
vi.mock('node:fs/promises', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:fs/promises')>()
    return { ...actual, statfs: vi.fn(actual.statfs) }
})

import { DatabaseHealthIndicator } from '../indicators/database.indicator'
import { DiskHealthIndicator } from '../indicators/disk.indicator'
import { MemoryHealthIndicator } from '../indicators/memory.indicator'
import { MigrationsHealthIndicator } from '../indicators/migrations.indicator'
import { RedisHealthIndicator } from '../indicators/redis.indicator'

/** The status a result reports for its own key. */
function statusOf(result: Record<string, { status: string }>): string {
    return Object.values(result)[0]?.status ?? 'missing'
}

describe('DatabaseHealthIndicator', () => {
    it('reports up with the server version when the pool answers', async () => {
        const pool = {
            query: vi.fn(() =>
                Promise.resolve({
                    rows: [
                        {
                            version:
                                'PostgreSQL 16.4 (Debian 16.4-1) on x86_64-pc-linux-gnu',
                        },
                    ],
                })
            ),
        }
        const indicator = new DatabaseHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('up')
        // The version is the fact that tells an operator they are pointed at the
        // wrong database — a bare "up" would not.
        expect(Object.values(result)[0]?.version).toBe('PostgreSQL 16.4')
        expect(Object.values(result)[0]?.latencyMs).toEqual(expect.any(Number))
    })

    it('reports down with a classification when the connection is refused', async () => {
        const pool = {
            query: vi.fn(() =>
                Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5432'))
            ),
        }
        const indicator = new DatabaseHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.cause).toContain('refused')
    })

    it('never throws — a down dependency is an answer, not an error', async () => {
        const pool = {
            query: vi.fn(() => Promise.reject(new Error('boom'))),
        }
        const indicator = new DatabaseHealthIndicator.live(
            pool as unknown as never
        )

        await expect(
            Effect.runPromise(indicator.check())
        ).resolves.toBeDefined()
    })

    it('reports down with guidance when no pool is bound', async () => {
        // `@Optional()` injects `undefined`, and a service that declared the
        // database without wiring it must get an actionable message — not a
        // TypeError from reading `query` off undefined.
        const indicator = new DatabaseHealthIndicator.live(undefined)

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.hint).toContain('DatabaseModule')
    })
})

describe('MigrationsHealthIndicator', () => {
    it('reports up with the applied count', async () => {
        const pool = {
            query: vi.fn(() =>
                Promise.resolve({
                    rows: [{ applied: 38, latest: '2026-10-01' }],
                })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('up')
        expect(Object.values(result)[0]?.applied).toBe(38)
    })

    it('reports down when nothing has been migrated', async () => {
        // The case reachability cannot catch: the database is up and every real
        // query would fail with `relation ... does not exist`.
        const pool = {
            query: vi.fn(() =>
                Promise.resolve({ rows: [{ applied: 0, latest: null }] })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.hint).toContain('migrate')
    })

    it("coerces a string count rather than trusting a truthy '0'", async () => {
        const pool = {
            query: vi.fn(() =>
                Promise.resolve({ rows: [{ applied: '0', latest: null }] })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
    })

    describe('with an expected count (a service on its own database)', () => {
        const poolWith = (applied: number) => ({
            query: vi.fn(() =>
                Promise.resolve({ rows: [{ applied, latest: '2026-11-19' }] })
            ),
        })

        it('is down while migrations are still pending, saying how many', async () => {
            const indicator = new MigrationsHealthIndicator.live(
                poolWith(2) as unknown as Pool,
                3
            )

            const result = await Effect.runPromise(indicator.check())

            expect(statusOf(result)).toBe('down')
            expect(Object.values(result)[0]?.message).toContain(
                '1 migration(s) still pending (2 of 3 applied)'
            )
        })

        it('is up once every expected migration is applied, reporting the expectation', async () => {
            const indicator = new MigrationsHealthIndicator.live(
                poolWith(3) as unknown as Pool,
                3
            )

            const result = await Effect.runPromise(indicator.check())

            expect(statusOf(result)).toBe('up')
            expect(Object.values(result)[0]?.expected).toBe(3)
        })

        it('keeps the original rule without an expectation: at least one applied is enough', async () => {
            const indicator = new MigrationsHealthIndicator.live(
                poolWith(2) as unknown as Pool
            )

            const result = await Effect.runPromise(indicator.check())

            expect(statusOf(result)).toBe('up')
            expect(Object.values(result)[0]).not.toHaveProperty('expected')
        })
    })

    it('explains a missing journal table instead of relaying the raw error', async () => {
        const pool = {
            query: vi.fn(() =>
                Promise.reject(
                    new Error(
                        'relation "drizzle.__drizzle_migrations" does not exist'
                    )
                )
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            pool as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.hint).toContain('never been migrated')
    })
})

describe('RedisHealthIndicator', () => {
    const clearManagedRedis = () => {
        for (const key of [
            'MANAGED_REDIS_ENABLED',
            'MANAGED_REDIS_URL',
            'MANAGED_REDIS_HOST',
            'MANAGED_REDIS_PORT',
            'MANAGED_REDIS_PASSWORD',
        ]) {
            Reflect.deleteProperty(process.env, key)
        }
    }

    it('derives the managed endpoint from the service topology', async () => {
        clearManagedRedis()
        process.env.MANAGED_REDIS_ENABLED = 'true'
        process.env.MANAGED_REDIS_HOST = '127.0.0.1'
        process.env.MANAGED_REDIS_PORT = '1'
        const indicator = new RedisHealthIndicator.live()

        const result = await Effect.runPromise(indicator.check())

        // Port 1 is reserved and never listening, so the connect fails fast.
        expect(statusOf(result)).toBe('down')
        clearManagedRedis()
    }, 10_000)
})

describe('MemoryHealthIndicator', () => {
    it('reports the heap ratio and RSS, and a status consistent with the ratio', async () => {
        const indicator = new MemoryHealthIndicator.live()

        const result = await Effect.runPromise(indicator.check())
        const detail = Object.values(result)[0]

        // ── WHY THIS DOES NOT ASSERT `up` ───────────────────────────────────────
        // This indicator reads the REAL process heap, so its status depends on how much
        // memory the worker happens to be holding. Asserting `up` unconditionally made the
        // test pass in isolation (14/14) and FAIL in a full run, because the other 900+
        // tests in the same worker inflate the heap past the threshold — a green suite that
        // turns red purely because of what ran before it.
        //
        // The contract worth pinning is that the fields are present and the status AGREES
        // with the ratio it reports, which is true on any machine and under any load. The
        // threshold logic itself is covered by the ratio/status relationship below rather
        // than by the host's current memory pressure.
        expect(['up', 'degraded', 'down']).toContain(statusOf(result))
        expect(detail?.heapRatio).toEqual(expect.any(Number))
        expect(detail?.rssMb).toEqual(expect.any(Number))
        expect(detail?.heapUsedMb).toEqual(expect.any(Number))

        // A ratio inside the healthy band must not be reported as down, and vice versa —
        // this is the part that would actually catch a broken comparison.
        const ratio = detail?.heapRatio as number
        if (ratio >= 0 && ratio < 0.75) {
            expect(statusOf(result)).not.toBe('down')
        }
    })

    /** A fake sample so the threshold is driven, not the worker's real heap. */
    const sample = (ratio: number): NodeJS.MemoryUsage => ({
        rss: 120,
        heapTotal: 100,
        heapUsed: ratio * 100,
        external: 0,
        arrayBuffers: 0,
    })

    const indicatorAt = (usage: () => NodeJS.MemoryUsage) =>
        new MemoryHealthIndicator.live(usage, () => Promise.resolve(undefined))

    it('stays up through two over-threshold samples, then reports down on the third', async () => {
        const indicator = indicatorAt(() => sample(0.96))

        const first = await Effect.runPromise(indicator.check())
        const second = await Effect.runPromise(indicator.check())
        const third = await Effect.runPromise(indicator.check())

        expect(statusOf(first)).toBe('up')
        expect(statusOf(second)).toBe('up')
        expect(statusOf(third)).toBe('down')
        expect(Object.values(third)[0]?.message).toContain(
            'consecutive samples'
        )
    })

    it('resets the counter when a sample is under the threshold', async () => {
        let ratio = 0.96
        const indicator = indicatorAt(() => sample(ratio))

        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')
        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')

        // One healthy sample clears the run, so the two spikes after it are not enough.
        ratio = 0.5
        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')

        ratio = 0.96
        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')
        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')
        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe(
            'down'
        )
    })
})

describe('DiskHealthIndicator', () => {
    it('reports up with free-space figures for a real path', async () => {
        const indicator = new DiskHealthIndicator.live()
        // 100 GB volume with 50 GB available, whatever the host's real disk looks like.
        vi.mocked(statfs).mockResolvedValueOnce({
            bsize: 4096,
            blocks: 26_214_400,
            bavail: 13_107_200,
        } as Awaited<ReturnType<typeof statfs>>)

        const result = await Effect.runPromise(indicator.check('/'))

        expect(statusOf(result)).toBe('up')
        const detail = Object.values(result)[0]
        expect(detail?.totalGb).toEqual(expect.any(Number))
        expect(detail?.freeRatio).toEqual(expect.any(Number))
    })

    it('reports down for a path that cannot be read', async () => {
        const indicator = new DiskHealthIndicator.live()

        const result = await Effect.runPromise(
            indicator.check('/definitely/not/a/real/path')
        )

        expect(statusOf(result)).toBe('down')
    })
})
