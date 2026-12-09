import { describe, expect, it } from 'vitest'

import type { MeteringBucket } from '@deployer/runtime-contracts'

import { rateShowback, resolveCostCentre } from './rating'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const SERVICE = '22222222-2222-4222-8222-222222222222'

function bucket(overrides: Partial<MeteringBucket> = {}): MeteringBucket {
    return {
        resolution: 'day',
        bucketStart: '2026-12-01T00:00:00.000Z',
        bucketEnd: '2026-12-02T00:00:00.000Z',
        projectId: PROJECT,
        projectName: 'Platform',
        serviceId: SERVICE,
        serviceName: 'api',
        environment: 'production',
        cpuCoreSeconds: 0,
        memoryByteSeconds: 0,
        networkRxBytes: 0,
        networkTxBytes: 0,
        blockReadBytes: 0,
        blockWriteBytes: 0,
        runningReplicasMax: 1,
        sampleCount: 60,
        storageBytesMax: 0,
        ...overrides,
    }
}

const RATES = [
    {
        metric: 'cpu_core_seconds' as const,
        unit: 'core-hour',
        unitSize: 3600,
        priceMinor: 1_000_000,
    },
    {
        metric: 'memory_byte_seconds' as const,
        unit: 'GiB-hour',
        unitSize: 1024 ** 3 * 3600,
        priceMinor: 100,
    },
    {
        metric: 'egress_bytes' as const,
        unit: 'GB',
        unitSize: 1_000_000_000,
        priceMinor: 90,
    },
]

const PROJECTS = [{ id: PROJECT, name: 'Platform' }]

describe('rateShowback', () => {
    it('floors the exact product and escalates CPU to micro-units', () => {
        const report = rateShowback({
            buckets: [
                bucket({
                    cpuCoreSeconds: 1.5,
                    memoryByteSeconds: 1024 ** 3 * 7200,
                    networkTxBytes: 1_500_000_000,
                }),
            ],
            rates: RATES,
            hasPriceSheet: true,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'project',
        })

        // 1.5 / 3600 * 1_000_000 = 416.66… -> 416
        expect(report.lines[0]?.cpuCostMinor).toBe(416)
        // 2 GiB-hours × 100 = 200
        expect(report.lines[0]?.memoryCostMinor).toBe(200)
        // 1.5 GB × 90 = 135
        expect(report.lines[0]?.egressCostMinor).toBe(135)
        expect(report.lines[0]?.totalCostMinor).toBe(751)
        expect(report.lines[0]?.reasons).toEqual(['storage:not_integrated'])
        expect(report.complete).toBe(true)
    })

    it('never draws a zero line for a bucket with no samples', () => {
        const report = rateShowback({
            buckets: [bucket({ sampleCount: 0 })],
            rates: RATES,
            hasPriceSheet: true,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'project',
        })

        expect(report.lines).toEqual([])
        expect(report.totals.totalCostMinor).toBeNull()
        expect(report.reasons).toEqual(['metering:no_samples'])
        expect(report.complete).toBe(false)
    })

    it('leaves a missing rate null instead of free', () => {
        const report = rateShowback({
            buckets: [bucket({ cpuCoreSeconds: 3600, networkTxBytes: 10 })],
            rates: RATES.filter((rate) => rate.metric === 'cpu_core_seconds'),
            hasPriceSheet: true,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'project',
        })

        expect(report.lines[0]?.memoryCostMinor).toBeNull()
        expect(report.lines[0]?.egressCostMinor).toBeNull()
        expect(report.lines[0]?.totalCostMinor).toBeNull()
        expect(report.lines[0]?.reasons).toEqual([
            'rate:egress_bytes',
            'rate:memory_byte_seconds',
            'storage:not_integrated',
        ])
        expect(report.complete).toBe(false)
    })

    it('leaves every cost null when no price sheet applies', () => {
        const report = rateShowback({
            buckets: [bucket({ cpuCoreSeconds: 3600 })],
            rates: [],
            hasPriceSheet: false,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'project',
        })

        expect(report.lines[0]?.cpuCostMinor).toBeNull()
        expect(report.lines[0]?.reasons).toContain('price_sheet')
        expect(report.totals.totalCostMinor).toBeNull()
    })

    it('groups by environment with a stable project:environment key', () => {
        const report = rateShowback({
            buckets: [
                bucket({ environment: 'production' }),
                bucket({ environment: 'preview', cpuCoreSeconds: 3600 }),
            ],
            rates: RATES,
            hasPriceSheet: true,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'environment',
        })

        expect(report.lines.map((line) => line.key).sort()).toEqual([
            `${PROJECT}:preview`,
            `${PROJECT}:production`,
        ])
        expect(report.lines[0]?.projectName).toBe('Platform')
    })
})

describe('resolveCostCentre', () => {
    const centres = [
        {
            id: 'centre-a',
            code: 'A',
            name: 'Alpha',
            assignments: [
                {
                    costCentreId: 'centre-a',
                    projectId: PROJECT,
                    environment: '*',
                },
            ],
        },
        {
            id: 'centre-b',
            code: 'B',
            name: 'Beta',
            assignments: [
                {
                    costCentreId: 'centre-b',
                    projectId: PROJECT,
                    environment: 'production',
                },
            ],
        },
    ]

    it('prefers an exact assignment over the wildcard', () => {
        expect(resolveCostCentre(centres, PROJECT, 'production')?.id).toBe(
            'centre-b'
        )
        expect(resolveCostCentre(centres, PROJECT, 'preview')?.id).toBe(
            'centre-a'
        )
        expect(resolveCostCentre(centres, 'other', 'production')).toBeNull()
    })

    it('groups an unassigned project under the explicit Unassigned bucket', () => {
        const report = rateShowback({
            buckets: [bucket({ cpuCoreSeconds: 3600 })],
            rates: RATES,
            hasPriceSheet: true,
            projects: PROJECTS,
            costCentres: [],
            groupBy: 'cost_centre',
        })

        expect(report.lines[0]).toMatchObject({
            key: 'unassigned',
            label: 'Unassigned',
            costCentreId: null,
            costCentreCode: null,
        })
    })
})
