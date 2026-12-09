import { describe, expect, it } from 'vitest'

import {
    buildRollups,
    floorBucket,
    retentionCutoffs,
    toCpuHours,
    toMemoryGibHours,
} from './metering.rollup'
import {
    evaluateDeploymentQuota,
    evaluateReplicaQuota,
    formatBytes,
    parseCpuMillicores,
    parseMemoryBytes,
    projectQuotaFromSettings,
} from './quota.policy'

import type { MeteringSample } from './metering.types'

const base = Date.UTC(2026, 0, 1, 10, 15, 0)

function sample(overrides: Partial<MeteringSample> = {}): MeteringSample {
    return {
        sampledAt: new Date(base),
        projectId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        environment: 'production',
        nodeId: null,
        cpuCoreSeconds: 1,
        memoryByteSeconds: 1024,
        networkRxBytes: 100,
        networkTxBytes: 200,
        blockReadBytes: 300,
        blockWriteBytes: 400,
        runningReplicas: 1,
        hostDiskUsedBytes: 1000,
        hostDiskTotalBytes: 2000,
        storageBytes: null,
        source: 'docker',
        ...overrides,
    }
}

describe('metering rollups', () => {
    it('sums a bucket and is identical when rebuilt from the same samples', () => {
        const samples = [
            sample(),
            sample({
                sampledAt: new Date(base + 60_000),
                cpuCoreSeconds: 2,
                memoryByteSeconds: 2048,
                networkTxBytes: 400,
                runningReplicas: 3,
                storageBytes: 500,
            }),
        ]

        const first = buildRollups(samples, 'hour')
        const second = buildRollups(samples, 'hour')

        expect(first).toEqual(second)
        expect(first).toHaveLength(1)
        expect(first[0]).toMatchObject({
            resolution: 'hour',
            cpuCoreSeconds: 3,
            memoryByteSeconds: 3072,
            networkRxBytes: 200,
            networkTxBytes: 600,
            blockReadBytes: 600,
            blockWriteBytes: 800,
            runningReplicasMax: 3,
            sampleCount: 2,
            storageBytesMax: 500,
        })
        expect(first[0]?.bucketStart.toISOString()).toBe(
            '2026-01-01T10:00:00.000Z'
        )
    })

    it('puts a sample on the next side of a boundary in exactly one bucket', () => {
        const boundary = Date.UTC(2026, 0, 1, 11, 0, 0)
        const rollups = buildRollups(
            [
                sample({ sampledAt: new Date(boundary - 1) }),
                sample({ sampledAt: new Date(boundary) }),
            ],
            'hour'
        )

        expect(rollups).toHaveLength(2)
        expect(rollups.map((entry) => entry.bucketStart.toISOString())).toEqual(
            ['2026-01-01T10:00:00.000Z', '2026-01-01T11:00:00.000Z']
        )
    })

    it('floors day buckets in UTC', () => {
        expect(floorBucket(new Date(base), 'day').toISOString()).toBe(
            '2026-01-01T00:00:00.000Z'
        )
    })

    it('converts core-seconds and byte-seconds to the screen units', () => {
        expect(toCpuHours(3600)).toBe(1)
        expect(toCpuHours(1800)).toBe(0.5)
        expect(toMemoryGibHours(1024 ** 3 * 3600)).toBe(1)
    })

    it('retains raw/hourly 7 days and daily 90 days', () => {
        const now = new Date('2026-02-01T12:00:00.000Z')
        const cutoffs = retentionCutoffs(now)
        expect(cutoffs.samplesBefore.toISOString()).toBe(
            '2026-01-25T12:00:00.000Z'
        )
        expect(cutoffs.hourlyBefore.toISOString()).toBe(
            '2026-01-25T12:00:00.000Z'
        )
        expect(cutoffs.dailyBefore.toISOString()).toBe(
            '2025-11-03T12:00:00.000Z'
        )
    })
})

describe('quota units and policy', () => {
    it('parses CPU cores and millicores', () => {
        expect(parseCpuMillicores('0.5')).toBe(500)
        expect(parseCpuMillicores('500m')).toBe(500)
        expect(parseCpuMillicores('2')).toBe(2000)
        expect(parseCpuMillicores('nonsense')).toBeNull()
    })

    it('parses binary and decimal memory units', () => {
        expect(parseMemoryBytes('512MB')).toBe(512 * 1024 ** 2)
        expect(parseMemoryBytes('1GiB')).toBe(1024 ** 3)
        expect(parseMemoryBytes('1.5g')).toBe(1.5 * 1024 ** 3)
        expect(parseMemoryBytes('')).toBeNull()
    })

    it('takes the lower of the explicit quota and the legacy default', () => {
        const policy = projectQuotaFromSettings({
            maxCpuLimit: '1',
            defaultCpuLimit: '0.5',
            maxMemoryLimit: '2GiB',
            defaultMemoryLimit: '512MB',
            maxReplicasPerService: 3,
            maxServicesPerProject: 5,
            maxStorageBytes: 10 * 1024 ** 3,
        })

        expect(policy).toMatchObject({
            cpuMillicores: 500,
            memoryMb: 512,
            replicas: 3,
            services: 5,
            storageBytes: 10 * 1024 ** 3,
        })
    })

    it('allows a request inside every quota', () => {
        const policy = projectQuotaFromSettings({
            maxCpuLimit: '1',
            maxMemoryLimit: '1GiB',
            maxReplicasPerService: 3,
            maxStorageBytes: 1000,
        })
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1000,
                memoryMb: 1024,
                replicas: 3,
                measuredStorageBytes: 1000,
                deploysThisMonth: 9,
            })
        ).toBeNull()
    })

    it('uses the plan as an additional ceiling for services, storage and deploys', () => {
        const policy = projectQuotaFromSettings(
            {
                maxServicesPerProject: 50,
                maxStorageBytes: 10 * 1024 ** 3,
            },
            {
                services: 5,
                storageBytes: 1024,
                deploysPerMonth: 10,
            }
        )

        expect(policy.services).toBe(5)
        expect(policy.storageBytes).toBe(1024)
        expect(policy.deploysPerMonth).toBe(10)
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1,
                memoryMb: 1,
                replicas: 1,
                measuredStorageBytes: null,
                deploysThisMonth: 10,
            })?.resource
        ).toBe('deploys')
    })

    it('refuses CPU, memory, replicas and storage with the resource named', () => {
        const policy = projectQuotaFromSettings({
            maxCpuLimit: '0.5',
            maxMemoryLimit: '512MB',
            maxReplicasPerService: 2,
            maxStorageBytes: 1000,
        })

        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 501,
                memoryMb: 1,
                replicas: 1,
                measuredStorageBytes: null,
            })?.resource
        ).toBe('cpu')
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1,
                memoryMb: 513,
                replicas: 1,
                measuredStorageBytes: null,
            })?.resource
        ).toBe('memory')
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1,
                memoryMb: 1,
                replicas: 3,
                measuredStorageBytes: null,
            })?.resource
        ).toBe('replicas')
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1,
                memoryMb: 1,
                replicas: 1,
                measuredStorageBytes: 1001,
            })?.resource
        ).toBe('storage')
    })

    it('allows a storage check when no source measured it', () => {
        const policy = projectQuotaFromSettings({
            maxStorageBytes: 1,
        })
        expect(
            evaluateDeploymentQuota(policy, {
                cpuMillicores: 1,
                memoryMb: 1,
                replicas: 1,
                measuredStorageBytes: null,
            })
        ).toBeNull()
    })

    it('refuses a scale above the replica quota', () => {
        const policy = projectQuotaFromSettings({
            maxReplicasPerService: 2,
        })
        expect(evaluateReplicaQuota(policy, 2)).toBeNull()
        expect(evaluateReplicaQuota(policy, 3)?.resource).toBe('replicas')
    })

    it('formats bytes with binary units', () => {
        expect(formatBytes(1024 ** 3)).toBe('1.00 GiB')
        expect(formatBytes(512)).toBe('512 B')
    })
})
