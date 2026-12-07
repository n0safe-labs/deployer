import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { MeteringRepositoryPort } from './metering.ports'
import {
    MeteringCollector,
    type MeteringCollectorShape,
} from './services/metering-collector.service'

import type { MeteringRepositoryShape, MeteringSample } from './metering.types'

const SERVICE = '22222222-2222-4222-8222-222222222222'
const PROJECT = '11111111-1111-4111-8111-111111111111'

function container(id: string, serviceId = SERVICE) {
    return {
        Id: id,
        Names: [`/${id}`],
        State: 'running',
        Labels: {
            'deployer.project_id': PROJECT,
            'deployer.service_id': serviceId,
            'deployer.environment': 'production',
        },
    }
}

function stats(
    overrides: {
        cpu?: number
        rx?: number
        tx?: number
        read?: number
        write?: number
    } = {}
) {
    return {
        cpu_stats: {
            cpu_usage: { total_usage: overrides.cpu ?? 1_000_000_000 },
        },
        memory_stats: {
            usage: 200 * 1024 * 1024,
            stats: { cache: 50 * 1024 * 1024 },
        },
        networks: {
            eth0: {
                rx_bytes: overrides.rx ?? 1000,
                tx_bytes: overrides.tx ?? 2000,
            },
        },
        blkio_stats: {
            io_service_bytes_recursive: [
                { op: 'Read', value: overrides.read ?? 3000 },
                { op: 'Write', value: overrides.write ?? 4000 },
            ],
        },
    }
}

function fakeRepository() {
    const samples: MeteringSample[] = []
    const repository: MeteringRepositoryShape = {
        recordSamples: vi.fn((rows) => {
            samples.push(...rows)
            return Promise.resolve(rows.length)
        }),
        listSamples: vi.fn(() => Promise.resolve([])),
        upsertRollups: vi.fn(() => Promise.resolve(0)),
        listRollups: vi.fn(() => Promise.resolve([])),
        deleteSamplesBefore: vi.fn(() => Promise.resolve(0)),
        deleteRollupsBefore: vi.fn(() => Promise.resolve(0)),
        getProjectStorageBytes: vi.fn(() => Promise.resolve(null)),
    }
    return { repository, samples }
}

function runCollect(
    collector: MeteringCollectorShape,
    engine: unknown,
    repository: MeteringRepositoryShape
) {
    return Effect.runPromise(
        collector
            .collectOnce()
            .pipe(
                Effect.provideService(DockerEngine, engine as never),
                Effect.provideService(MeteringRepositoryPort, repository)
            )
    )
}

describe('MeteringCollector', () => {
    it('writes counter deltas, not cumulative readings, across ticks', async () => {
        let now = 1_000_000
        const current = stats()
        const engine = {
            containers: {
                list: vi.fn(() => Effect.succeed([container('c1')])),
                stats: vi.fn(() => Effect.succeed(current)),
            },
            volumes: {
                list: vi.fn(() =>
                    Effect.succeed([
                        {
                            Name: 'data',
                            Labels: {
                                'deployer.service_id': SERVICE,
                                'deployer.environment': 'production',
                            },
                            UsageData: { Size: 1000 },
                        },
                    ])
                ),
            },
        }
        const { repository, samples } = fakeRepository()
        const collector = new MeteringCollector.live({
            now: () => now,
            hostDisk: () =>
                Promise.resolve({
                    usedBytes: 500,
                    totalBytes: 1000,
                }),
        })

        await runCollect(collector, engine, repository)
        expect(samples).toHaveLength(1)
        expect(samples[0]).toMatchObject({
            cpuCoreSeconds: 0,
            memoryByteSeconds: 0,
            networkRxBytes: 0,
            networkTxBytes: 0,
            runningReplicas: 1,
            storageBytes: 1000,
        })

        now += 60_000
        Object.assign(
            current,
            stats({
                cpu: 31_000_000_000,
                rx: 4_000,
                tx: 8_000,
                read: 9_000,
                write: 14_000,
            })
        )
        await runCollect(collector, engine, repository)

        expect(samples).toHaveLength(2)
        expect(samples[1]).toMatchObject({
            projectId: PROJECT,
            serviceId: SERVICE,
            environment: 'production',
            cpuCoreSeconds: 30,
            memoryByteSeconds: 150 * 1024 * 1024 * 60,
            networkRxBytes: 3000,
            networkTxBytes: 6000,
            blockReadBytes: 6000,
            blockWriteBytes: 10000,
            runningReplicas: 1,
            hostDiskUsedBytes: 500,
            hostDiskTotalBytes: 1000,
            storageBytes: 1000,
            source: 'docker',
        })
    })

    it('reports no sample when stats fail, instead of inventing zero usage', async () => {
        const engine = {
            containers: {
                list: vi.fn(() => Effect.succeed([container('c1')])),
                stats: vi.fn(() => Effect.fail(new Error('engine down'))),
            },
            volumes: { list: vi.fn(() => Effect.succeed([])) },
        }
        const { repository, samples } = fakeRepository()
        const collector = new MeteringCollector.live({
            now: () => 1_000_000,
            hostDisk: () =>
                Promise.resolve({ usedBytes: null, totalBytes: null }),
        })

        const result = await runCollect(collector, engine, repository)

        expect(result.samples).toBe(0)
        expect(result.failed).toBe(1)
        expect(samples).toHaveLength(0)
    })

    it('bounds stats calls to the configured concurrency', async () => {
        let active = 0
        let maxActive = 0
        const containers = Array.from({ length: 10 }, (_, index) =>
            container(`c${String(index)}`, `service-${String(index)}`)
        )
        const engine = {
            containers: {
                list: vi.fn(() => Effect.succeed(containers)),
                stats: vi.fn(() =>
                    Effect.promise(async () => {
                        active += 1
                        maxActive = Math.max(maxActive, active)
                        await new Promise((resolve) => setTimeout(resolve, 5))
                        active -= 1
                        return stats()
                    })
                ),
            },
            volumes: { list: vi.fn(() => Effect.succeed([])) },
        }
        const { repository } = fakeRepository()
        const collector = new MeteringCollector.live({
            now: () => 1_000_000,
            concurrency: 2,
            hostDisk: () =>
                Promise.resolve({ usedBytes: null, totalBytes: null }),
        })

        const result = await runCollect(collector, engine, repository)

        expect(result.containers).toBe(10)
        expect(maxActive).toBeLessThanOrEqual(2)
    })

    it('caps the number of containers and reports the skipped remainder', async () => {
        const containers = Array.from({ length: 5 }, (_, index) =>
            container(`c${String(index)}`, `service-${String(index)}`)
        )
        const engine = {
            containers: {
                list: vi.fn(() => Effect.succeed(containers)),
                stats: vi.fn(() => Effect.succeed(stats())),
            },
            volumes: { list: vi.fn(() => Effect.succeed([])) },
        }
        const { repository } = fakeRepository()
        const collector = new MeteringCollector.live({
            now: () => 1_000_000,
            maxContainers: 2,
            hostDisk: () =>
                Promise.resolve({ usedBytes: null, totalBytes: null }),
        })

        const result = await runCollect(collector, engine, repository)

        expect(result.containers).toBe(2)
        expect(result.skipped).toBe(3)
        expect(engine.containers.stats).toHaveBeenCalledTimes(2)
    })
})
