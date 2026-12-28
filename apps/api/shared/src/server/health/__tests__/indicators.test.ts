import { statfs } from 'node:fs/promises'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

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
    it('reports up with the server version when the client answers', async () => {
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.succeed({
                    values: [
                        [
                            'PostgreSQL 16.4 (Debian 16.4-1) on x86_64-pc-linux-gnu',
                        ],
                    ],
                })
            ),
        }
        const indicator = new DatabaseHealthIndicator.live(
            client as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('up')
        // The version is the fact that tells an operator they are pointed at the
        // wrong database — a bare "up" would not.
        expect(Object.values(result)[0]?.version).toBe('PostgreSQL 16.4')
        expect(Object.values(result)[0]?.latencyMs).toEqual(expect.any(Number))
    })

    it('reports down with a classification when the connection is refused', async () => {
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.fail(new Error('connect ECONNREFUSED 127.0.0.1:5432'))
            ),
        }
        const indicator = new DatabaseHealthIndicator.live(
            client as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.cause).toContain('refused')
    })

    it('never throws — a down dependency is an answer, not an error', async () => {
        const client = {
            queryTextValues: vi.fn(() => Effect.fail(new Error('boom'))),
        }
        const indicator = new DatabaseHealthIndicator.live(
            client as unknown as never
        )

        await expect(
            Effect.runPromise(indicator.check())
        ).resolves.toBeDefined()
    })

    it('reports down with guidance when no client is bound', async () => {
        // `@Optional()` injects `undefined`, and a service that declared the
        // database without wiring it must get an actionable message — not a
        // TypeError from reading `queryTextValues` off undefined.
        const indicator = new DatabaseHealthIndicator.live(undefined)

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.hint).toContain('DatabaseModule')
    })
})

describe('MigrationsHealthIndicator', () => {
    it('reports up with the applied count', async () => {
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.succeed({
                    values: [['38', '2026-10-01']],
                })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            client as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('up')
        expect(Object.values(result)[0]?.applied).toBe(38)
    })

    it('reports down when nothing has been migrated', async () => {
        // The case reachability cannot catch: the database is up and every real
        // query would fail with `relation ... does not exist`.
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.succeed({ values: [['0', null]] })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            client as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
        expect(Object.values(result)[0]?.hint).toContain('migrate')
    })

    it("coerces a string count rather than trusting a truthy '0'", async () => {
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.succeed({ values: [['0', null]] })
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            client as unknown as never
        )

        const result = await Effect.runPromise(indicator.check())

        expect(statusOf(result)).toBe('down')
    })

    describe('with an expected count (a service on its own database)', () => {
        const clientWith = (applied: number) => ({
            queryTextValues: vi.fn(() =>
                Effect.succeed({
                    values: [[String(applied), '2026-11-19']],
                })
            ),
        })

        it('is down while migrations are still pending, saying how many', async () => {
            const indicator = new MigrationsHealthIndicator.live(
                clientWith(2) as unknown as never,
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
                clientWith(3) as unknown as never,
                3
            )

            const result = await Effect.runPromise(indicator.check())

            expect(statusOf(result)).toBe('up')
            expect(Object.values(result)[0]?.expected).toBe(3)
        })

        it('keeps the original rule without an expectation: at least one applied is enough', async () => {
            const indicator = new MigrationsHealthIndicator.live(
                clientWith(2) as unknown as never
            )

            const result = await Effect.runPromise(indicator.check())

            expect(statusOf(result)).toBe('up')
            expect(Object.values(result)[0]).not.toHaveProperty('expected')
        })
    })

    it('explains a missing journal table instead of relaying the raw error', async () => {
        const client = {
            queryTextValues: vi.fn(() =>
                Effect.fail(
                    new Error(
                        'relation "drizzle.__drizzle_migrations" does not exist'
                    )
                )
            ),
        }
        const indicator = new MigrationsHealthIndicator.live(
            client as unknown as never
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
    it('reports heap ratio and RSS, and a status consistent with the real ceiling', async () => {
        const indicator = new MemoryHealthIndicator.live()

        const result = await Effect.runPromise(indicator.check())
        const detail = Object.values(result)[0]

        // This indicator reads the REAL process, so its status depends on the host's heap
        // and cgroup. Pin the fields and the ceiling contract instead of assuming `up`.
        expect(['up', 'down']).toContain(statusOf(result))
        expect(detail?.threshold).toBe(0.95)
        expect(detail?.heapRatio).toEqual(expect.any(Number))
        expect(detail?.heapUsedMb).toEqual(expect.any(Number))
        expect(detail?.heapTotalMb).toEqual(expect.any(Number))
        expect(detail?.rssMb).toEqual(expect.any(Number))
        expect(detail?.consecutiveOverThreshold).toEqual(expect.any(Number))

        // Without a readable cgroup limit the check is informational: heap ratio alone
        // must never make it down. With a limit, only a high RSS/limit ratio can.
        if (detail?.containerRatio === undefined) {
            expect(detail).not.toHaveProperty('containerLimitMb')
            expect(statusOf(result)).toBe('up')
        } else {
            expect(detail?.containerLimitMb).toEqual(expect.any(Number))
            const containerRatio = detail.containerRatio as number
            if (containerRatio < 0.95) {
                expect(statusOf(result)).not.toBe('down')
            }
        }
    })

    const mb = 1024 * 1024
    /** A fake sample so the threshold is driven, not the worker's real heap. */
    const sample = ({
        rssMb = 120,
        heapUsedMb = 50,
        heapTotalMb = 100,
    }: {
        rssMb?: number
        heapUsedMb?: number
        heapTotalMb?: number
    } = {}): NodeJS.MemoryUsage => ({
        rss: rssMb * mb,
        heapTotal: heapTotalMb * mb,
        heapUsed: heapUsedMb * mb,
        external: 0,
        arrayBuffers: 0,
    })

    const indicatorWith = (
        usage: () => NodeJS.MemoryUsage,
        limitMb: number | undefined
    ) =>
        new MemoryHealthIndicator.live(usage, () =>
            Promise.resolve(limitMb === undefined ? undefined : limitMb * mb)
        )

    it('stays informational and up when no cgroup limit exists even if heapRatio > 1', async () => {
        // Bun can report heapTotal < heapUsed; without a real cgroup ceiling that must
        // never drive the indicator down or accumulate over-threshold samples.
        const indicator = indicatorWith(
            () => sample({ rssMb: 200, heapUsedMb: 148, heapTotalMb: 140 }),
            undefined
        )

        for (let index = 0; index < 5; index += 1) {
            const result = await Effect.runPromise(indicator.check())
            expect(statusOf(result)).toBe('up')
        }

        const result = await Effect.runPromise(indicator.check())
        const detail = Object.values(result)[0]
        expect(statusOf(result)).toBe('up')
        expect(detail).toMatchObject({
            threshold: 0.95,
            heapRatio: 1.057,
            heapUsedMb: 148,
            heapTotalMb: 140,
            rssMb: 200,
            consecutiveOverThreshold: 0,
        })
        expect(detail).not.toHaveProperty('containerLimitMb')
        expect(detail).not.toHaveProperty('containerRatio')
    })

    it('stays up through two RSS-over-limit samples, then reports down on the third with metrics and threshold', async () => {
        const indicator = indicatorWith(
            () => sample({ rssMb: 96, heapUsedMb: 60, heapTotalMb: 100 }),
            100
        )

        const first = await Effect.runPromise(indicator.check())
        const second = await Effect.runPromise(indicator.check())
        const third = await Effect.runPromise(indicator.check())

        expect(statusOf(first)).toBe('up')
        expect(statusOf(second)).toBe('up')
        expect(statusOf(third)).toBe('down')
        expect(Object.values(first)[0]).toMatchObject({
            threshold: 0.95,
            heapRatio: 0.6,
            heapUsedMb: 60,
            heapTotalMb: 100,
            rssMb: 96,
            containerLimitMb: 100,
            containerRatio: 0.96,
            consecutiveOverThreshold: 1,
        })
        expect(Object.values(third)[0]).toMatchObject({
            threshold: 0.95,
            containerRatio: 0.96,
            consecutiveOverThreshold: 3,
        })
        const message = String(Object.values(third)[0]?.message)
        expect(message).toContain('container/RSS ratio is at 96%')
        expect(message).toContain('threshold 95%')
        expect(message).toContain('3 consecutive samples')
        expect(message).toContain('heap ratio 60%')
    })

    it('resets the counter when a sample is under the container threshold', async () => {
        let rssMb = 96
        const indicator = indicatorWith(
            () => sample({ rssMb, heapUsedMb: 60, heapTotalMb: 100 }),
            100
        )

        expect(statusOf(await Effect.runPromise(indicator.check()))).toBe('up')
        expect(
            Object.values(
                await Effect.runPromise(indicator.check())
            )[0]?.consecutiveOverThreshold
        ).toBe(2)

        // One healthy sample clears the run, so the two spikes after it are not enough.
        rssMb = 50
        const healthy = await Effect.runPromise(indicator.check())
        expect(statusOf(healthy)).toBe('up')
        expect(Object.values(healthy)[0]?.consecutiveOverThreshold).toBe(0)
        expect(Object.values(healthy)[0]?.containerRatio).toBe(0.5)

        rssMb = 96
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
