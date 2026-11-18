import { describe, expect, it } from 'vitest'

import { buildNodeResourceSample } from './node-resource-sample'

const totals = { cpuCount: 4, memoryBytes: 8 * 1_048_576 }

describe('buildNodeResourceSample', () => {
    it('turns engine figures into shares of the node', () => {
        const sample = buildNodeResourceSample(totals, {
            cpuPercent: 50,
            memoryBytes: 2 * 1_048_576,
            containers: 3,
        })

        expect(sample).toEqual({
            cpuUsage: 0.5,
            memoryUsage: 0.25,
            cpuMillicores: 4000,
            memoryTotalMb: 8,
            memoryUsedMb: 2,
            runningContainers: 3,
        })
    })

    it('writes nothing when the engine reported no denominator', () => {
        expect(
            buildNodeResourceSample(
                { cpuCount: null, memoryBytes: null },
                { cpuPercent: 10, memoryBytes: 1024, containers: 1 }
            )
        ).toBeNull()
        expect(
            buildNodeResourceSample(
                { cpuCount: 0, memoryBytes: 8 * 1_048_576 },
                { cpuPercent: 10, memoryBytes: 1024, containers: 1 }
            )
        ).toBeNull()
    })

    it('clamps a share the engine reports above the whole node', () => {
        const sample = buildNodeResourceSample(totals, {
            cpuPercent: 900,
            memoryBytes: 64 * 1_048_576,
            containers: 1,
        })

        expect(sample?.cpuUsage).toBe(1)
        expect(sample?.memoryUsage).toBe(1)
    })
})
