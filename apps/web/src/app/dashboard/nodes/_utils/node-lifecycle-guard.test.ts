import { describe, expect, it } from 'vitest'

import {
    lifecycleConfirmation,
    managerImpact,
    movingTaskCount,
    refusalReason,
    type LifecycleNode,
} from './node-lifecycle-guard'

const node = (
    id: string,
    over: Partial<LifecycleNode> = {}
): LifecycleNode => ({
    nodeId: id,
    hostname: id,
    swarmRole: 'manager',
    availability: 'active',
    isMaster: false,
    ...over,
})

const threeManagers = [node('a'), node('b'), node('c', { swarmRole: 'worker' })]

describe('managerImpact', () => {
    it('counts managers before and after each action', () => {
        expect(
            managerImpact('promote', threeManagers[2]!, threeManagers)
        ).toMatchObject({ before: 2, after: 3 })
        expect(
            managerImpact('demote', threeManagers[0]!, threeManagers)
        ).toMatchObject({ before: 2, after: 1 })
        expect(
            managerImpact('remove', threeManagers[0]!, threeManagers)
        ).toMatchObject({ before: 2, after: 1 })
        expect(
            managerImpact('drain', threeManagers[0]!, threeManagers)
        ).toMatchObject({ before: 2, after: 2 })
    })
})

describe('lifecycleConfirmation', () => {
    it('states the manager count and task movement for drain', () => {
        const c = lifecycleConfirmation(
            'drain',
            threeManagers[0]!,
            threeManagers,
            7
        )
        expect(c.consequence).toContain('Managers 2 → 2')
        expect(c.consequence).toContain('7 running tasks will move')
        expect(c.blocked).toBe(false)
    })

    it('refuses to demote the last manager', () => {
        const solo = [node('a')]
        const c = lifecycleConfirmation('demote', solo[0]!, solo, 0)
        expect(c.blocked).toBe(true)
        expect(refusalReason('demote', c, solo[0]!, 0)).toContain(
            'last manager'
        )
    })

    it('requires a typed name for removal', () => {
        const c = lifecycleConfirmation(
            'remove',
            threeManagers[2]!,
            threeManagers,
            0
        )
        expect(c.requiresTypedName).toBe(true)
        expect(c.blocked).toBe(false)
    })

    it('blocks removal while running tasks remain', () => {
        const c = lifecycleConfirmation(
            'remove',
            threeManagers[2]!,
            threeManagers,
            2
        )
        expect(c.blocked).toBe(true)
        expect(refusalReason('remove', c, threeManagers[2]!, 2)).toContain(
            'Drain it'
        )
    })

    it('names a destination with headroom when the node drains', () => {
        const c = lifecycleConfirmation(
            'drain',
            threeManagers[0]!,
            threeManagers,
            4,
            [
                {
                    name: 'bravo',
                    cpuHeadroomMillicores: 6000,
                    memoryHeadroomMb: 12_288,
                },
                {
                    name: 'charlie',
                    cpuHeadroomMillicores: -500,
                    memoryHeadroomMb: null,
                },
            ]
        )
        expect(c.blocked).toBe(false)
        expect(c.consequence).toContain('Room on bravo')
        expect(c.consequence).not.toContain('charlie')
    })

    it('refuses a drain when no destination has headroom', () => {
        const c = lifecycleConfirmation(
            'drain',
            threeManagers[0]!,
            threeManagers,
            4,
            [
                {
                    name: 'charlie',
                    cpuHeadroomMillicores: 0,
                    memoryHeadroomMb: 0,
                },
            ]
        )
        expect(c.blocked).toBe(true)
        expect(refusalReason('drain', c, threeManagers[0]!, 4)).toContain(
            'no other node has recorded headroom'
        )
    })
})

describe('movingTaskCount', () => {
    it('counts non-terminal tasks that want to run', () => {
        expect(
            movingTaskCount([
                { state: 'running' },
                { state: 'pending', desiredState: 'running' },
                { state: 'complete', desiredState: 'shutdown' },
                { state: 'failed', desiredState: 'shutdown' },
                { state: 'running', desiredState: 'shutdown' },
            ])
        ).toBe(2)
    })
})
