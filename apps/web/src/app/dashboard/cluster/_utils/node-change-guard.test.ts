import { describe, expect, it } from 'vitest'

import {
    confirmationFor,
    lifecycleConfirmationFor,
    quorumInfo,
    type GuardNode,
    type GuardTask,
} from './node-change-guard'

const node = (id: string, over: Partial<GuardNode> = {}): GuardNode => ({
    nodeId: id,
    hostname: id,
    swarmRole: 'manager',
    platformRole: 'both',
    isMaster: false,
    isIngress: false,
    ...over,
})

describe('quorumInfo', () => {
    it('computes majority and tolerated failures', () => {
        expect(quorumInfo(1)).toEqual({ majority: 1, tolerated: 0 })
        expect(quorumInfo(3)).toEqual({ majority: 2, tolerated: 1 })
        expect(quorumInfo(4)).toEqual({ majority: 3, tolerated: 1 })
        expect(quorumInfo(5)).toEqual({ majority: 3, tolerated: 2 })
    })
})

describe('confirmationFor', () => {
    const nodes = [node('a'), node('b'), node('c', { swarmRole: 'worker' })]
    it('asks before demoting a manager and states the quorum change', () => {
        const c = confirmationFor(
            nodes[0]!,
            { kind: 'platformRole', role: 'worker' },
            nodes
        )
        expect(c?.consequence).toContain('Managers go from 2 to 1')
        expect(c?.blocked).toBeUndefined()
    })
    it('warns about the last manager and refuses the change', () => {
        const solo = [node('a')]
        const c = confirmationFor(
            solo[0]!,
            { kind: 'platformRole', role: 'worker' },
            solo
        )
        expect(c?.consequence).toContain('last manager')
        expect(c?.blocked).toBe(true)
    })
    it('does not ask for harmless changes', () => {
        expect(
            confirmationFor(
                nodes[2]!,
                { kind: 'platformRole', role: 'worker' },
                nodes
            )
        ).toBeNull()
        expect(
            confirmationFor(
                nodes[0]!,
                { kind: 'platformRole', role: 'control' },
                nodes
            )
        ).toBeNull()
        expect(
            confirmationFor(
                nodes[0]!,
                { kind: 'ingress', ingress: true },
                nodes
            )
        ).toBeNull()
    })
    it('asks before removing the only ingress node', () => {
        const withIngress = [node('a', { isIngress: true }), node('b')]
        expect(
            confirmationFor(
                withIngress[0]!,
                { kind: 'ingress', ingress: false },
                withIngress
            )
        ).not.toBeNull()
        const two = [
            node('a', { isIngress: true }),
            node('b', { isIngress: true }),
        ]
        expect(
            confirmationFor(two[0]!, { kind: 'ingress', ingress: false }, two)
        ).toBeNull()
    })
})

describe('lifecycleConfirmationFor', () => {
    const task = (over: Partial<GuardTask> = {}): GuardTask => ({
        serviceName: 'web',
        nodeId: 'a',
        slot: 1,
        state: 'running',
        ...over,
    })

    it('names the tasks a drain reschedules', () => {
        const c = lifecycleConfirmationFor(
            node('a'),
            'drain',
            [task()],
            [node('a')]
        )
        expect(c.title).toBe('Drain a?')
        expect(c.consequence).toContain('rescheduled')
        expect(c.consequence).toContain('web.1')
    })

    it('says a pause keeps its tasks in place', () => {
        const c = lifecycleConfirmationFor(
            node('a'),
            'pause',
            [task()],
            [node('a')]
        )
        expect(c.consequence).toContain('are not moved')
        expect(c.consequence).toContain('web.1')
    })

    it('blocks demoting the last manager', () => {
        const c = lifecycleConfirmationFor(node('a'), 'demote', [], [node('a')])
        expect(c.blocked).toBe(true)
        expect(c.consequence).toContain('last manager')
    })

    it('does not block demoting one of three managers', () => {
        const all = [node('a'), node('b'), node('c')]
        const c = lifecycleConfirmationFor(all[0]!, 'demote', [], all)
        expect(c.blocked).toBeUndefined()
        expect(c.consequence).toContain('Managers go from 3 to 2')
    })

    it('asks for the node name and explains a refused removal', () => {
        const all = [node('a'), node('b')]
        const withTask = lifecycleConfirmationFor(
            all[0]!,
            'remove',
            [task({ nodeId: 'a' })],
            all
        )
        expect(withTask.requiresTypedName).toBe(true)
        expect(withTask.requiredName).toBe('a')
        expect(withTask.blocked).toBe(true)
        expect(withTask.blockedReason).toMatch(/running task/)
    })

    it('allows removing a worker with no running tasks', () => {
        const all = [node('a'), node('b', { swarmRole: 'worker' })]
        const c = lifecycleConfirmationFor(all[1]!, 'remove', [], all)
        expect(c.blocked).toBeUndefined()
        expect(c.requiresTypedName).toBe(true)
        expect(c.consequence).toContain('Managers stay at 1')
    })
})
