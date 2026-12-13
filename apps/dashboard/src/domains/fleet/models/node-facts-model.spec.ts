import { describe, expect, it } from 'vitest'

import {
    capacityArithmetic,
    formatBytes,
    formatMillicores,
    hardwareRows,
    labelRows,
    placementExplanation,
    unknownFields,
    type NodeCapacityOk,
    type NodeHardwareView,
} from './node-facts-model'

function hardware(over: Partial<NodeHardwareView> = {}): NodeHardwareView {
    return {
        nodeId: 'node-1',
        swarmNodeId: 'swarm-1',
        os: { value: 'Linux', source: 'swarm-node', unknownReason: null },
        kernel: { value: '6.8.0', source: 'local-engine', unknownReason: null },
        engineVersion: {
            value: '27.0.0',
            source: 'local-engine',
            unknownReason: null,
        },
        architecture: {
            value: 'x86_64',
            source: 'swarm-node',
            unknownReason: null,
        },
        cpuModel: {
            value: 'Example CPU',
            source: 'local-engine',
            unknownReason: null,
        },
        cpuCount: { value: 4, source: 'local-engine', unknownReason: null },
        memoryBytes: {
            value: 8 * 1024 ** 3,
            source: 'local-engine',
            unknownReason: null,
        },
        diskTotalBytes: {
            value: 100 * 1024 ** 3,
            source: 'swarm-node',
            unknownReason: null,
        },
        probedAt: '2026-12-14T00:00:00Z',
        ...over,
    }
}

function capacityOk(over: Partial<NodeCapacityOk> = {}): NodeCapacityOk {
    return {
        status: 'ok',
        isStatic: true,
        nodeId: 'node-1',
        swarmNodeId: 'swarm-1',
        ceiling: { cpuMillicores: 4000, memoryMb: 8192 },
        reserved: { cpuMillicores: 1500, memoryMb: 2048, services: 3 },
        remaining: { cpuMillicores: 2500, memoryMb: 6144 },
        largest: {
            serviceName: 'web',
            cpuMillicores: 500,
            memoryMb: 512,
            constraints: ['node.labels.zone == prod'],
            matchedBy: [
                {
                    constraint: 'node.labels.zone == prod',
                    label: 'zone',
                    value: 'prod',
                },
            ],
        },
        largestUnknownReason: null,
        afterLargest: { cpuMillicores: 2000, memoryMb: 5632, fits: true },
        note: 'Static forecast: allocatable minus enabled reservations. Not a live prediction.',
        ...over,
    }
}

describe('formatBytes', () => {
    it('formats binary units and a true zero', () => {
        expect(formatBytes(0)).toBe('0 B')
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(1536)).toBe('1.5 KiB')
        expect(formatBytes(512 * 1024 ** 2)).toBe('512 MiB')
        expect(formatBytes(8 * 1024 ** 3)).toBe('8 GiB')
        expect(formatBytes(100 * 1024 ** 3)).toBe('100 GiB')
    })

    it('returns null for unknown, never 0 B', () => {
        expect(formatBytes(null)).toBeNull()
        expect(formatBytes(undefined)).toBeNull()
        expect(formatBytes(Number.NaN)).toBeNull()
    })

    it('keeps the sign of a negative remainder', () => {
        expect(formatBytes(-512 * 1024 ** 2)).toBe('-512 MiB')
    })
})

describe('formatMillicores', () => {
    it('uses cores when the value reads cleanly, millicores otherwise', () => {
        expect(formatMillicores(1500)).toBe('1.5 cores')
        expect(formatMillicores(500)).toBe('500 mCPU')
        expect(formatMillicores(2000)).toBe('2 cores')
        expect(formatMillicores(1000)).toBe('1 core')
        expect(formatMillicores(1250)).toBe('1250 mCPU')
        expect(formatMillicores(-250)).toBe('-250 mCPU')
    })
})

describe('hardwareRows', () => {
    it('lists the facts in display order with formatted values', () => {
        const rows = hardwareRows(hardware())
        expect(rows.map((row) => row.label)).toEqual([
            'OS',
            'Kernel',
            'Container engine',
            'Architecture',
            'CPU model',
            'CPU count',
            'Memory',
            'Disk',
        ])
        expect(rows.map((row) => row.value)).toEqual([
            'Linux',
            '6.8.0',
            '27.0.0',
            'x86_64',
            'Example CPU',
            '4 vCPU',
            '8 GiB',
            '100 GiB',
        ])
        expect(unknownFields(hardware())).toEqual([])
    })

    it('carries unknown facts as null with their reasons, not as 0', () => {
        const view = hardware({
            os: {
                value: null,
                source: null,
                unknownReason: 'The engine did not report an OS',
            },
            cpuCount: {
                value: null,
                source: null,
                unknownReason: 'CPU count probe failed',
            },
            memoryBytes: {
                value: null,
                source: null,
                unknownReason: 'Memory probe failed',
            },
        })
        const rows = hardwareRows(view)
        const memory = rows.find((row) => row.label === 'Memory')
        expect(memory?.value).toBeNull()
        expect(memory?.value).not.toBe('0 B')
        expect(unknownFields(view)).toEqual([
            {
                label: 'OS',
                value: null,
                unknownReason: 'The engine did not report an OS',
            },
            {
                label: 'CPU count',
                value: null,
                unknownReason: 'CPU count probe failed',
            },
            {
                label: 'Memory',
                value: null,
                unknownReason: 'Memory probe failed',
            },
        ])
    })
})

describe('capacityArithmetic', () => {
    it('formats ceiling, reserved, remaining and after-largest', () => {
        const arithmetic = capacityArithmetic(capacityOk())
        expect(arithmetic.ceilingCpu).toBe('4 cores')
        expect(arithmetic.reservedCpu).toBe('1.5 cores')
        expect(arithmetic.remainingCpu).toBe('2.5 cores')
        expect(arithmetic.ceilingMemory).toBe('8 GiB')
        expect(arithmetic.reservedMemory).toBe('2 GiB')
        expect(arithmetic.remainingMemory).toBe('6 GiB')
        expect(arithmetic.afterLargestCpu).toBe('2 cores')
        expect(arithmetic.afterLargestMemory).toBe('5.5 GiB')
        expect(arithmetic.fits).toBe(true)
        expect(arithmetic.overCommitted).toBe(false)
        expect(arithmetic.tone).toBe('ok')
    })

    it('flags an over-commit on a negative remainder', () => {
        const arithmetic = capacityArithmetic(
            capacityOk({
                remaining: { cpuMillicores: -250, memoryMb: 1024 },
                afterLargest: null,
            })
        )
        expect(arithmetic.overCommitted).toBe(true)
        expect(arithmetic.tone).toBe('over-committed')
        expect(arithmetic.remainingCpu).toBe('-250 mCPU')
        expect(arithmetic.afterLargestCpu).toBeNull()
        expect(arithmetic.fits).toBeNull()
    })

    it('flags a largest workload that does not fit', () => {
        const arithmetic = capacityArithmetic(
            capacityOk({
                afterLargest: {
                    cpuMillicores: -500,
                    memoryMb: 5632,
                    fits: false,
                },
            })
        )
        expect(arithmetic.fits).toBe(false)
        expect(arithmetic.overCommitted).toBe(false)
        expect(arithmetic.tone).toBe('does-not-fit')
        expect(arithmetic.afterLargestCpu).toBe('-500 mCPU')
    })
})

describe('placementExplanation', () => {
    it('names the constraint and the label it matched', () => {
        expect(placementExplanation(capacityOk())).toEqual([
            "`node.labels.zone == prod` matched this node's `zone=prod`.",
        ])
    })

    it('is empty without a largest workload or when refused', () => {
        expect(
            placementExplanation(
                capacityOk({ largest: null, afterLargest: null })
            )
        ).toEqual([])
        expect(
            placementExplanation({
                status: 'refused',
                code: 'ceiling-unknown',
                reason: 'No ceiling is known for this node.',
            })
        ).toEqual([])
    })
})

describe('labelRows', () => {
    it('sorts by key and marks only the matched key as used by placement', () => {
        const rows = labelRows({ zone: 'prod', tier: 'web' }, capacityOk())
        expect(rows).toEqual([
            { key: 'tier', value: 'web', usedByPlacement: false },
            { key: 'zone', value: 'prod', usedByPlacement: true },
        ])
    })

    it('marks nothing without a forecast, and accepts a key set directly', () => {
        expect(labelRows({ zone: 'prod' })).toEqual([
            { key: 'zone', value: 'prod', usedByPlacement: false },
        ])
        expect(labelRows({ zone: 'prod' }, new Set(['zone']))).toEqual([
            { key: 'zone', value: 'prod', usedByPlacement: true },
        ])
        expect(labelRows({})).toEqual([])
    })
})
