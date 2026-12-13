import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { MeteringRepositoryPort } from './metering.ports'
import {
    MeteringCollector,
    meteringSleepDelayMs,
    volumeServiceId,
    volumeUsage,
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
        getRegistryReclaimedBytes: vi.fn(() => Promise.resolve(0)),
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

describe('volume attribution', () => {
    it('attributes an unlabelled platform volume by its stable name', () => {
        expect(volumeServiceId(`deployer-storage-${SERVICE}`, [SERVICE])).toBe(
            SERVICE
        )
        expect(
            volumeServiceId(
                `deployer_${SERVICE.replaceAll('-', '').slice(0, 8)}_app_data`,
                [SERVICE]
            )
        ).toBe(SERVICE)
        expect(volumeServiceId('someone-elses-volume', [SERVICE])).toBeNull()
    })

    it('sums bytes from labelled and name-attributed volumes for one service', () => {
        const usage = volumeUsage(
            [
                {
                    Name: 'labelled',
                    Labels: {
                        'deployer.service_id': SERVICE,
                        'deployer.environment': 'production',
                    },
                    UsageData: { Size: 100 },
                },
                {
                    Name: `deployer-storage-${SERVICE}`,
                    UsageData: { Size: 50 },
                },
            ],
            [
                {
                    projectId: PROJECT,
                    serviceId: SERVICE,
                    environment: 'production',
                },
            ]
        )

        expect(usage).toEqual([
            {
                serviceId: SERVICE,
                environment: 'production',
                bytes: 150,
            },
        ])
    })
})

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
        let releaseAll = false
        const waiters: (() => void)[] = []
        let signalTwoActive: () => void = () => undefined
        const twoActive = new Promise<void>((resolve) => {
            signalTwoActive = resolve
        })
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
                        if (active === 2) signalTwoActive()
                        if (releaseAll) {
                            active -= 1
                            return stats()
                        }
                        await new Promise<void>((resolve) => {
                            waiters.push(() => {
                                active -= 1
                                resolve()
                            })
                        })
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

        const collection = runCollect(collector, engine, repository)
        // Two calls are in flight and blocked, exactly the configured cap.
        await twoActive
        expect(maxActive).toBe(2)

        releaseAll = true
        for (const release of waiters.splice(0)) release()
        const result = await collection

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

describe('meteringSleepDelayMs', () => {
    it('adds up to 20 % jitter after a successful tick', () => {
        expect(meteringSleepDelayMs(60_000, 0, () => 0)).toBe(60_000)
        expect(meteringSleepDelayMs(60_000, 0, () => 0.5)).toBe(66_000)
        expect(meteringSleepDelayMs(60_000, 0, () => 1)).toBe(72_000)
    })

    it('backs off exponentially after failed ticks, capped at 60 s', () => {
        expect(meteringSleepDelayMs(60_000, 1, () => 0.7)).toBe(1_000)
        expect(meteringSleepDelayMs(60_000, 2, () => 0.7)).toBe(2_000)
        expect(meteringSleepDelayMs(60_000, 3, () => 0.7)).toBe(4_000)
        expect(meteringSleepDelayMs(60_000, 6, () => 0.7)).toBe(32_000)
        expect(meteringSleepDelayMs(60_000, 7, () => 0.7)).toBe(60_000)
        expect(meteringSleepDelayMs(60_000, 50, () => 0.7)).toBe(60_000)
    })
})
