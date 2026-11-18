import { describe, expect, it } from 'vitest'

import { bucketNodeSamples } from './node-metrics-history'

const sample = (at: string, cpuUsage: number) => ({
    reportedAt: new Date(at),
    metrics: {
        cpuUsage,
        memoryUsage: 0.5,
        cpuMillicores: 4000,
        memoryTotalMb: 8192,
        memoryUsedMb: 4096,
        runningContainers: 2,
    },
})

const end = new Date('2026-11-18T12:00:00.000Z')

describe('bucketNodeSamples', () => {
    it('leaves a bucket with no sample as null, not zero', () => {
        const points = bucketNodeSamples(
            [sample('2026-11-18T11:00:00.000Z', 0.2)],
            { end, windowMinutes: 60, maxBuckets: 60 }
        )

        expect(points).toHaveLength(60)
        expect(points[0]?.cpuUsage).toBe(0.2)
        expect(points[1]?.cpuUsage).toBeNull()
        expect(points[59]?.cpuUsage).toBeNull()
    })

    it('averages the samples that land in one bucket', () => {
        const points = bucketNodeSamples(
            [
                sample('2026-11-18T11:00:10.000Z', 0.2),
                sample('2026-11-18T11:00:40.000Z', 0.4),
            ],
            { end, windowMinutes: 60, maxBuckets: 60 }
        )

        expect(points[0]?.cpuUsage).toBeCloseTo(0.3)
        expect(points[0]?.memoryUsage).toBe(0.5)
    })

    it('widens the bucket when the window is longer than the point budget', () => {
        const points = bucketNodeSamples([], {
            end,
            windowMinutes: 1_440,
            maxBuckets: 60,
        })

        expect(points).toHaveLength(60)
        expect(
            new Date(points[1]?.at ?? '').getTime() -
                new Date(points[0]?.at ?? '').getTime()
        ).toBe(24 * 60_000)
    })
})
