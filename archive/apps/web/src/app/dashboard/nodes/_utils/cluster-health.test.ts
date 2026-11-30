import { describe, expect, it } from 'vitest'

import { clusterHealth, quorumInfo } from './cluster-health'

const managers = (total: number, down = 0) =>
    Array.from({ length: total }, (_, i) => ({
        swarmRole: 'manager',
        state: i < down ? ('down' as const) : ('active' as const),
    }))

describe('quorumInfo', () => {
    it('needs a strict majority, leaving the rest tolerated', () => {
        expect(quorumInfo(0)).toEqual({ majority: 0, tolerated: 0 })
        expect(quorumInfo(1)).toEqual({ majority: 1, tolerated: 0 })
        expect(quorumInfo(2)).toEqual({ majority: 2, tolerated: 0 })
        expect(quorumInfo(3)).toEqual({ majority: 2, tolerated: 1 })
        expect(quorumInfo(5)).toEqual({ majority: 3, tolerated: 2 })
    })
})

describe('clusterHealth', () => {
    it('is writable with a majority plus one to spare', () => {
        const health = clusterHealth(managers(3))
        expect(health).toMatchObject({
            managers: 3,
            reachable: 3,
            majority: 2,
            tolerated: 1,
            writable: true,
            state: 'writable',
        })
        expect(health.sentence).toContain('3 of 3')
        expect(health.sentence).toContain('1 more may fail')
    })

    it('is at risk when the next loss blocks changes', () => {
        const health = clusterHealth(managers(3, 1))
        expect(health).toMatchObject({
            reachable: 2,
            majority: 2,
            tolerated: 0,
            writable: true,
            state: 'at-risk',
        })
        expect(health.sentence).toContain('losing one more blocks changes')
    })

    it('is read-only below a majority, and with no manager', () => {
        expect(clusterHealth(managers(3, 2)).state).toBe('read-only')
        expect(clusterHealth(managers(3, 2)).writable).toBe(false)
        const none = clusterHealth([])
        expect(none.state).toBe('read-only')
        expect(none.sentence).toContain('cannot accept changes')
    })

    it('does not count workers toward the quorum', () => {
        const health = clusterHealth([
            ...managers(1),
            { swarmRole: 'worker', state: 'active' as const },
        ])
        expect(health.managers).toBe(1)
        expect(health.majority).toBe(1)
    })
})
