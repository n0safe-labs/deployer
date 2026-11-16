import { describe, expect, it } from 'vitest'

import { checkNodeOperationQuorum, type QuorumNode } from './node-safety'

const manager = (id: string): QuorumNode => ({
    ID: id,
    Spec: { Role: 'manager' },
    ManagerStatus: { Leader: false },
})

const worker = (id: string): QuorumNode => ({
    ID: id,
    Spec: { Role: 'worker' },
    ManagerStatus: null,
})

describe('checkNodeOperationQuorum', () => {
    it('refuses to demote the only manager', () => {
        const refusal = checkNodeOperationQuorum(
            [manager('m1'), worker('w1')],
            'm1',
            'demote'
        )

        expect(refusal).toMatchObject({ _tag: 'SwarmInvalid' })
        expect(refusal?.publicMessage()).toContain('only manager')
    })

    it('allows a worker operation regardless of manager count', () => {
        expect(
            checkNodeOperationQuorum(
                [manager('m1'), worker('w1')],
                'w1',
                'remove'
            )
        ).toBeNull()
    })

    it('allows draining a manager while another manager keeps the quorum', () => {
        expect(
            checkNodeOperationQuorum(
                [manager('m1'), manager('m2'), manager('m3')],
                'm3',
                'drain'
            )
        ).toBeNull()
    })

    it('refuses demoting one of two managers (1 < quorum of 2)', () => {
        const refusal = checkNodeOperationQuorum(
            [manager('m1'), manager('m2')],
            'm2',
            'demote'
        )

        expect(refusal?.publicMessage()).toContain('need 2')
    })

    it('allows demoting one of three managers', () => {
        expect(
            checkNodeOperationQuorum(
                [manager('m1'), manager('m2'), manager('m3')],
                'm3',
                'demote'
            )
        ).toBeNull()
    })

    it('refuses removing the last manager', () => {
        expect(
            checkNodeOperationQuorum([manager('m1')], 'm1', 'remove')
        ).toMatchObject({ _tag: 'SwarmInvalid' })
    })

    it('refuses an unknown node', () => {
        const refusal = checkNodeOperationQuorum(
            [manager('m1'), worker('w1')],
            'nope',
            'remove'
        )

        expect(refusal?.publicMessage()).toContain('not a member')
    })
})
