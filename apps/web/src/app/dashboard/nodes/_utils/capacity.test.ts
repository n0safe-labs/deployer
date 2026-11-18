import { describe, expect, it } from 'vitest'

import {
    capacityLedger,
    formatCpu,
    formatMemory,
    type AllocationFootprint,
} from './capacity'

const allocation = (
    cpuMillicores: number,
    memoryMb: number,
    isEnabled = true
): AllocationFootprint => ({ cpuMillicores, memoryMb, isEnabled })

describe('capacityLedger', () => {
    it('reports ceiling − committed for the single allocation (never 2× the budget)', () => {
        const ledger = capacityLedger({
            ceiling: { cpuMillicores: 8000, memoryMb: 16_384 },
            allocations: [allocation(2000, 2048)],
        })
        expect(ledger.committed).toEqual({
            cpuMillicores: 2000,
            memoryMb: 2048,
        })
        expect(ledger.headroom).toEqual({
            cpuMillicores: 6000,
            memoryMb: 14_336,
        })
        expect(ledger.ratio).toBe(0.25)
        expect(ledger.overCommitted).toBe(false)
    })

    it('sums enabled rows only and names the disabled ones', () => {
        const ledger = capacityLedger({
            ceiling: { cpuMillicores: 8000, memoryMb: 16_384 },
            allocations: [
                allocation(2000, 2048),
                allocation(4000, 4096, false),
            ],
        })
        expect(ledger.committed.cpuMillicores).toBe(2000)
        expect(ledger.disabled).toEqual({
            cpuMillicores: 4000,
            memoryMb: 4096,
            count: 1,
        })
        expect(ledger.headroom.cpuMillicores).toBe(6000)
        // A disabled budget cannot make headroom negative.
        expect(ledger.overCommitted).toBe(false)
    })

    it('leaves a dimension without a ceiling unknown, not zero', () => {
        const ledger = capacityLedger({
            ceiling: { cpuMillicores: null, memoryMb: 8192 },
            allocations: [allocation(1000, 2048)],
        })
        expect(ledger.headroom.cpuMillicores).toBeNull()
        expect(ledger.headroom.memoryMb).toBe(6144)
        expect(ledger.ratio).toBe(0.25)
    })

    it('goes negative and flags over-commitment', () => {
        const ledger = capacityLedger({
            ceiling: { cpuMillicores: 1000, memoryMb: 1024 },
            allocations: [allocation(1500, 900)],
        })
        expect(ledger.headroom.cpuMillicores).toBe(-500)
        expect(ledger.overCommitted).toBe(true)
        expect(ledger.ratio).toBe(1.5)
    })

    it('has no ratio and no allocation when nothing is recorded', () => {
        const ledger = capacityLedger({
            ceiling: { cpuMillicores: null, memoryMb: null },
            allocations: [],
        })
        expect(ledger.ratio).toBeNull()
        expect(ledger.hasAllocation).toBe(false)
        expect(ledger.headroom).toEqual({
            cpuMillicores: null,
            memoryMb: null,
        })
    })
})

describe('formatting', () => {
    it('prints a unit with every figure and an em dash for nothing', () => {
        expect(formatCpu(2000)).toBe('2.0 vCPU')
        expect(formatCpu(null)).toBe('—')
        expect(formatMemory(8192)).toBe('8 GiB')
        expect(formatMemory(null)).toBe('—')
    })
})
