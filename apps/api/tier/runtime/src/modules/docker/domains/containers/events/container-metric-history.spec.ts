import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'


import { DockerEngine } from '@deployer/docker'

import { DockerContainers } from '../orchestration/docker-containers/docker-containers.service'

import {
    ContainerMetricHistoryRepository,
    DrizzleContainerMetricHistoryRepository,
    type ContainerMetricHistoryRepositoryShape,
} from './container-metric-history.repository'
import { toContainerMetricEvent } from './container-metrics'
import {
    DockerContainerMetricsStreamService,
    METRIC_HISTORY_PERSIST_INTERVAL_MS,
} from './docker-container-metrics-stream.service'

describe('DrizzleContainerMetricHistoryRepository', () => {
    function makeFakeDb(rows: unknown[] = []) {
        const inserts: unknown[][] = []
        const deletes: unknown[] = []
        let selectWhere: unknown
        const db = {
            insert: () => ({
                values: (values: unknown[]) => {
                    inserts.push(values)
                    return Promise.resolve()
                },
            }),
            select: () => ({
                from: () => ({
                    where: (where: unknown) => {
                        selectWhere = where
                        return {
                            orderBy: () => ({
                                limit: () => Promise.resolve(rows),
                            }),
                        }
                    },
                }),
            }),
            delete: () => ({
                where: (where: unknown) => {
                    deletes.push(where)
                    return Promise.resolve({ rowCount: rows.length })
                },
            }),
        }
        return { db, inserts, deletes, where: () => selectWhere }
    }

    it('records samples, reads a bounded newest window oldest-first, and prunes older rows', async () => {
        const samples = [
            {
                containerId: 'c1',
                containerName: 'api',
                nodeId: null,
                cpu: 12,
                memory: 34,
                networkRxKb: 1,
                networkTxKb: 2,
                ioReadKb: 3,
                ioWriteKb: 4,
                sampledAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ]
        const fake = makeFakeDb([
            {
                id: 'm1',
                containerId: 'c1',
                containerName: 'api',
                nodeId: null,
                cpu: 1,
                memory: 2,
                networkRxKb: 3,
                networkTxKb: 4,
                ioReadKb: 5,
                ioWriteKb: 6,
                sampledAt: new Date('2026-01-01T00:00:01.000Z'),
                createdAt: new Date(),
            },
            {
                id: 'm2',
                containerId: 'c1',
                containerName: 'api',
                nodeId: null,
                cpu: 2,
                memory: 3,
                networkRxKb: 4,
                networkTxKb: 5,
                ioReadKb: 6,
                ioWriteKb: 7,
                sampledAt: new Date('2026-01-01T00:00:03.000Z'),
                createdAt: new Date(),
            },
        ])
        const repository = new DrizzleContainerMetricHistoryRepository({
            db: fake.db,
        } as never)
        const run = <A>(effect: Effect.Effect<A, unknown>) =>
            Effect.runPromise(effect)

        expect(await run(repository.recordSamples(samples))).toBe(1)
        expect(fake.inserts[0]?.[0]).toMatchObject({
            containerId: 'c1',
            cpu: 12,
            sampledAt: samples[0]?.sampledAt,
        })

        const listed = await run(
            repository.listSamples({
                containerId: 'c1',
                since: new Date('2026-01-01T00:00:00.000Z'),
                until: new Date('2026-01-01T00:01:00.000Z'),
                limit: 5000,
            })
        )
        // Newest-first source rows are reversed to oldest-first for charting.
        expect(listed.map((sample) => sample.cpu)).toEqual([2, 1])
        const where = fake.where()
        const query = new PgDialect().sqlToQuery(where as never)
        expect(query.sql).toContain('"sampled_at" >=')
        expect(query.sql).toContain('"sampled_at" <=')
        expect(query.sql).toContain('"container_id" =')

        expect(
            await run(
                repository.pruneOlderThan(new Date('2026-01-01T00:00:00.000Z'))
            )
        ).toBe(2)
        expect(fake.deletes).toHaveLength(1)

        expect(await run(repository.recordSamples([]))).toBe(0)
    })
})

describe('DockerContainers.metricsHistory', () => {
    const containers = new DockerContainers.live()

    it('reads persisted samples and maps timestamps', async () => {
        const repository: ContainerMetricHistoryRepositoryShape = {
            recordSamples: () => Effect.succeed(0),
            listSamples: () =>
                Effect.succeed([
                    {
                        containerId: 'c1',
                        containerName: 'api',
                        nodeId: null,
                        cpu: 10,
                        memory: 20,
                        networkRxKb: 1,
                        networkTxKb: 2,
                        ioReadKb: 3,
                        ioWriteKb: 4,
                        sampledAt: new Date('2026-01-01T00:00:00.000Z'),
                    },
                ]),
            pruneOlderThan: () => Effect.succeed(0),
        }
        const result = await Effect.runPromise(
            containers
                .metricsHistory({ containerId: 'c1', limit: 50 })
                .pipe(
                    Effect.provideService(
                        ContainerMetricHistoryRepository,
                        repository as never
                    ),
                    Effect.provideService(DockerEngine, {} as never)
                )
        )
        expect(result.containerId).toBe('c1')
        expect(result.samples).toHaveLength(1)
        expect(result.samples[0]).toMatchObject({
            cpu: 10,
            at: new Date('2026-01-01T00:00:00.000Z'),
        })
    })

    it('fails typed instead of returning fabricated empty samples on DB failure', async () => {
        const failing: ContainerMetricHistoryRepositoryShape = {
            recordSamples: () => Effect.fail(new Error('db down')),
            listSamples: () => Effect.fail(new Error('db down')),
            pruneOlderThan: () => Effect.fail(new Error('db down')),
        }
        await expect(
            Effect.runPromise(
                containers
                    .metricsHistory({ containerId: 'c1' })
                    .pipe(
                        Effect.provideService(
                            ContainerMetricHistoryRepository,
                            failing as never
                        ),
                        Effect.provideService(DockerEngine, {} as never)
                    )
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeConflict',
            reason: expect.stringContaining(
                'Container metric history read failed'
            ) as string,
        })
    })
})

describe('metrics stream history persistence', () => {
    it('throttles per-container writes, prunes on a bounded interval, and logs failures without throwing', async () => {
        const service = new DockerContainerMetricsStreamService(
            {} as never,
            {} as never
        ) as unknown as {
            persistMetricEvents: (
                events: unknown[],
                nowMs: number
            ) => Promise<void>
            historyWriter?: unknown
            lastPersistedAt: Map<string, number>
            lastPruneAt: number
            logger: { warn: ReturnType<typeof vi.fn> }
        }
        const event = toContainerMetricEvent(
            { id: 'c1', name: 'api', cpuPercent: 10, memPercent: 20 },
            undefined,
            '2026-01-01T00:00:00.000Z',
            1_000
        )
        const recordSamples = vi.fn(() => Promise.resolve(1))
        const pruneOlderThan = vi.fn(() => Promise.resolve(0))
        service.historyWriter = { recordSamples, pruneOlderThan }
        service.logger = { warn: vi.fn() }
        await service.persistMetricEvents([event], 1_000)
        expect(recordSamples).toHaveBeenCalledTimes(1)
        // Within the throttle window: skipped.
        await service.persistMetricEvents([event], 2_000)
        expect(recordSamples).toHaveBeenCalledTimes(1)
        // After the throttle/prune windows: recorded again and pruned once.
        await service.persistMetricEvents([event], 100_000)
        expect(recordSamples).toHaveBeenCalledTimes(2)
        expect(pruneOlderThan).toHaveBeenCalledTimes(1)
        expect(METRIC_HISTORY_PERSIST_INTERVAL_MS).toBeLessThan(100_000)

        service.historyWriter = {
            recordSamples: vi.fn(() => Promise.reject(new Error('db down'))),
        }
        service.lastPersistedAt = new Map<string, number>()
        await expect(
            service.persistMetricEvents([event], 10_000)
        ).resolves.toBeUndefined()
        expect(service.logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('Container metric history write failed')
        )
    })
})
