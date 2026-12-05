import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { MeteringRepositoryPort } from './metering.ports'
import {
    MeteringRollupService,
    type MeteringRollupShape,
} from './services/metering-rollup.service'

import type {
    MeteringRepositoryShape,
    MeteringRollup,
    MeteringSample,
} from './metering.types'

const HOUR = 60 * 60 * 1000
const NOW = new Date('2026-01-01T12:20:00.000Z')

function sample(at: Date, cpu = 1): MeteringSample {
    return {
        sampledAt: at,
        projectId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        environment: 'production',
        nodeId: null,
        cpuCoreSeconds: cpu,
        memoryByteSeconds: 3600,
        networkRxBytes: 10,
        networkTxBytes: 20,
        blockReadBytes: 30,
        blockWriteBytes: 40,
        runningReplicas: 1,
        hostDiskUsedBytes: null,
        hostDiskTotalBytes: null,
        storageBytes: null,
        source: 'docker',
    }
}

function fakeRepository(samples: MeteringSample[]) {
    const stored = new Map<string, MeteringRollup>()
    const deleted: string[] = []
    const repository: MeteringRepositoryShape = {
        recordSamples: vi.fn(() => Promise.resolve(samples.length)),
        listSamples: vi.fn(() => Promise.resolve(samples)),
        upsertRollups: vi.fn((rollups: readonly MeteringRollup[]) => {
            for (const rollup of rollups) {
                stored.set(
                    `${rollup.resolution}|${rollup.serviceId}|${rollup.environment}|${String(rollup.bucketStart.getTime())}`,
                    rollup
                )
            }
            return Promise.resolve(rollups.length)
        }),
        listRollups: vi.fn(() => Promise.resolve([])),
        deleteSamplesBefore: vi.fn(() => {
            deleted.push('samples')
            return Promise.resolve(0)
        }),
        deleteRollupsBefore: vi.fn((resolution) => {
            deleted.push(resolution)
            return Promise.resolve(0)
        }),
        getProjectStorageBytes: vi.fn(() => Promise.resolve(null)),
    }
    return { repository, stored, deleted }
}

function rebuild(
    service: MeteringRollupShape,
    repository: MeteringRepositoryShape,
    now: Date
) {
    return Effect.runPromise(
        service
            .rebuild(now)
            .pipe(
                Effect.provideService(
                    MeteringRepositoryPort,
                    repository
                )
            )
    )
}

describe('MeteringRollupService', () => {
    it('backfills after a restart and replaces buckets idempotently', async () => {
        const samples = [
            sample(new Date(NOW.getTime() - HOUR)),
            sample(new Date(NOW.getTime() - 25 * HOUR)),
        ]
        const { repository, stored, deleted } = fakeRepository(samples)
        const service = new MeteringRollupService.live()

        const first = await rebuild(service, repository, NOW)
        expect(first.hourlyBuckets).toBeGreaterThan(0)
        expect(first.dailyBuckets).toBeGreaterThan(0)
        expect(deleted).toEqual(['samples', 'hour', 'day'])

        const before = [...stored.values()].map((entry) => ({
            key: `${entry.resolution}|${entry.bucketStart.toISOString()}`,
            cpu: entry.cpuCoreSeconds,
        }))
        // The second pass re-reads samples and writes the same buckets, not copies.
        const second = await rebuild(service, repository, NOW)
        const after = [...stored.values()].map((entry) => ({
            key: `${entry.resolution}|${entry.bucketStart.toISOString()}`,
            cpu: entry.cpuCoreSeconds,
        }))
        expect(second.hourlyBuckets + second.dailyBuckets).toBeGreaterThan(0)
        expect(after).toEqual(before)
    })

    it('does not write a daily bucket twice when the window overlaps', async () => {
        const samples = [sample(new Date(NOW.getTime() - HOUR))]
        const { repository, stored } = fakeRepository(samples)
        const service = new MeteringRollupService.live()

        await rebuild(service, repository, NOW)
        const firstSize = stored.size
        await rebuild(service, repository, NOW)

        expect(stored.size).toBe(firstSize)
        for (const [key, rollup] of stored) {
            expect(key).toContain(rollup.resolution)
        }
    })
})
