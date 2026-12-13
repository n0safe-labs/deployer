import { describe, expect, it } from 'vitest'

import {
    MAX_CLOCK_SKEW_MS,
    compareStamps,
    nextStamp,
    stampDrift,
    stampOf,
} from './roster-clock'

/** NET-076: the hybrid logical clock that orders replicated settings and checkpoints. */
describe('roster clock', () => {
    it('orders by wall, then counter, then node id, so two members agree on a winner', () => {
        const base = { wall: 1_000, counter: 0, nodeId: 'A' }
        expect(compareStamps(base, { ...base, counter: 1 })).toBeLessThan(0)
        expect(compareStamps(base, { ...base, nodeId: 'B' })).toBeLessThan(0)
        expect(compareStamps(base, { ...base, wall: 1_001 })).toBeLessThan(0)
        // Antisymmetric: the order is a total one, not "whichever arrived first".
        expect(
            compareStamps(
                { wall: 1_000, counter: 0, nodeId: 'B' },
                { wall: 1_000, counter: 0, nodeId: 'A' }
            )
        ).toBeGreaterThan(0)
        expect(compareStamps(base, { ...base })).toBe(0)
    })

    it('bumps the counter for two writes in the same millisecond', () => {
        const first = nextStamp(null, 5_000, 'A')
        const second = nextStamp(first, 5_000, 'A')
        expect(first).toEqual({ wall: 5_000, counter: 0, nodeId: 'A' })
        expect(second).toEqual({ wall: 5_000, counter: 1, nodeId: 'A' })
        expect(compareStamps(second, first)).toBeGreaterThan(0)
    })

    it('does not regress when the clock steps backwards', () => {
        // A node whose clock jumps back (NTP correction, a VM resume) still writes above what it already issued, so an
        // older value can never win by accident.
        const seen = { wall: 9_000, counter: 3, nodeId: 'A' }
        const next = nextStamp(seen, 1_000, 'A')
        expect(next.wall).toBe(9_000)
        expect(next.counter).toBe(4)
        expect(compareStamps(next, seen)).toBeGreaterThan(0)
    })

    it('continues above a peer stamp it adopted, whichever node wrote it', () => {
        const peer = { wall: 9_000, counter: 7, nodeId: 'B' }
        const next = nextStamp(peer, 2_000, 'A')
        expect(next).toEqual({ wall: 9_000, counter: 8, nodeId: 'A' })
        expect(compareStamps(next, peer)).toBeGreaterThan(0)
    })

    it('reads a stored record as a stamp and measures its drift', () => {
        expect(stampOf({ updatedAt: 10, writer: 'A' })).toEqual({
            wall: 10,
            counter: 0,
            nodeId: 'A',
        })
        expect(stampOf({ updatedAt: 10, counter: 2, writer: 'A' })).toEqual({
            wall: 10,
            counter: 2,
            nodeId: 'A',
        })
        expect(
            stampDrift({ wall: 20_000, counter: 0, nodeId: 'A' }, 10_000)
        ).toBe(10_000)
        expect(MAX_CLOCK_SKEW_MS).toBe(300_000)
    })
})
