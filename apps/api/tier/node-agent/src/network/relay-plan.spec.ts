import { describe, expect, it } from 'vitest'

import {
    RELAY_PORT_MAX,
    RELAY_PORT_MIN,
    chooseRelay,
    relayPortFor,
    relayedEndpoint,
} from './relay-plan'

describe('relay plan (NET-073)', () => {
    it('derives a stable port inside the relay range from the target key', () => {
        const port = relayPortFor('target-key')
        expect(port).toBe(relayPortFor('target-key'))
        expect(port).toBeGreaterThanOrEqual(RELAY_PORT_MIN)
        expect(port).toBeLessThanOrEqual(RELAY_PORT_MAX)
        expect(relayPortFor('other-key')).not.toBe(port)
    })

    it('relays only a target this member cannot reach directly', () => {
        const candidates = [
            { nodeId: 'C', meshAddress: '10.88.0.3', freshLinks: ['A', 'B'] },
        ]
        expect(
            chooseRelay({
                selfId: 'A',
                targetId: 'B',
                targetUnreachable: false,
                candidates,
            })
        ).toBeNull()
        expect(
            chooseRelay({
                selfId: 'A',
                targetId: 'B',
                targetUnreachable: true,
                candidates,
            })
        ).toMatchObject({ nodeId: 'C' })
    })

    it('refuses a chain: the relay must be fresh to both sides', () => {
        expect(
            chooseRelay({
                selfId: 'A',
                targetId: 'B',
                targetUnreachable: true,
                candidates: [
                    {
                        nodeId: 'C',
                        meshAddress: '10.88.0.3',
                        freshLinks: ['A'],
                    },
                    {
                        nodeId: 'D',
                        meshAddress: '10.88.0.4',
                        freshLinks: ['A', 'B'],
                    },
                ],
            })
        ).toMatchObject({ nodeId: 'D' })
        expect(
            chooseRelay({
                selfId: 'A',
                targetId: 'B',
                targetUnreachable: true,
                candidates: [
                    {
                        nodeId: 'C',
                        meshAddress: '10.88.0.3',
                        freshLinks: ['A'],
                    },
                ],
            })
        ).toBeNull()
    })

    it('breaks ties by node id so both sides pick the same relay', () => {
        const candidates = [
            { nodeId: 'D', meshAddress: '10.88.0.4', freshLinks: ['A', 'B'] },
            { nodeId: 'C', meshAddress: '10.88.0.3', freshLinks: ['A', 'B'] },
        ]
        expect(
            chooseRelay({
                selfId: 'A',
                targetId: 'B',
                targetUnreachable: true,
                candidates,
            })
        ).toMatchObject({ nodeId: 'C' })
    })

    it('addresses the target through the relay address and its derived port', () => {
        expect(
            relayedEndpoint(
                { nodeId: 'C', meshAddress: '10.88.0.3', freshLinks: [] },
                'target-key'
            )
        ).toBe(`10.88.0.3:${String(relayPortFor('target-key'))}`)
    })
})
