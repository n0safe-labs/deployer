import { describe, expect, it } from 'vitest'

import {
    membershipRows,
    visibleMembershipRows,
    type MembershipMesh,
    type MembershipRegistry,
    type MembershipSwarm,
} from './membership'

const registry = (
    over: Partial<MembershipRegistry> = {}
): MembershipRegistry => ({
    nodeId: 'platform-a',
    displayName: 'alpha',
    status: 'active',
    lastSeenAt: null,
    swarmNodeId: 'swarm-a',
    ...over,
})

const swarm = (over: Partial<MembershipSwarm> = {}): MembershipSwarm => ({
    nodeId: 'swarm-a',
    hostname: 'alpha',
    swarmRole: 'manager',
    availability: 'active',
    isMaster: true,
    state: 'active',
    ...over,
})

const mesh = (over: Partial<MembershipMesh> = {}): MembershipMesh => ({
    memberId: 'platform-a',
    name: 'alpha',
    kind: 'node',
    address: '10.77.0.1',
    state: 'active',
    self: true,
    labels: {},
    link: { path: 'self', endpoint: null, latestHandshakeAt: null },
    ...over,
})

describe('membershipRows', () => {
    it('joins the three planes on the platform id', () => {
        const rows = membershipRows({
            registry: [registry()],
            swarm: [swarm()],
            mesh: [mesh({ labels: { 'deployer.node-id': 'platform-a' } })],
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            key: 'platform-a',
            registry: { nodeId: 'platform-a' },
            swarm: { nodeId: 'swarm-a' },
            mesh: { memberId: 'platform-a' },
            mismatch: false,
        })
    })

    it('falls back to the member name when no plane label exists', () => {
        const rows = membershipRows({
            registry: [registry()],
            swarm: [swarm()],
            mesh: [mesh()],
        })
        expect(rows[0]?.mesh?.name).toBe('alpha')
        expect(rows[0]?.mismatch).toBe(false)
    })

    it('keeps a mesh-only operator as its own mismatched row', () => {
        const rows = membershipRows({
            registry: [],
            swarm: [],
            mesh: [mesh({ memberId: 'op-1', name: 'laptop', kind: 'operator' })],
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            label: 'laptop',
            registry: null,
            swarm: null,
            mismatch: true,
        })
    })

    it('keeps a swarm-only node as its own mismatched row', () => {
        const rows = membershipRows({
            registry: [],
            swarm: [swarm({ nodeId: 'swarm-c', hostname: 'charlie' })],
            mesh: [],
        })
        expect(rows.map((row) => row.label)).toEqual(['charlie'])
        expect(rows[0]?.mismatch).toBe(true)
    })

    it('marks a registry row that no other plane knows as a mismatch', () => {
        const rows = membershipRows({
            registry: [registry({ swarmNodeId: null })],
            swarm: [],
            mesh: [],
        })
        expect(rows[0]?.mismatch).toBe(true)
    })

    it('sorts the master, then managers, then members', () => {
        const rows = membershipRows({
            registry: [
                registry({ nodeId: 'p-w', displayName: 'worker', swarmNodeId: 's-w' }),
                registry({ nodeId: 'p-m', displayName: 'manager', swarmNodeId: 's-m' }),
            ],
            swarm: [
                swarm({ nodeId: 's-w', hostname: 'worker', swarmRole: 'worker', isMaster: false }),
                swarm({ nodeId: 's-m', hostname: 'manager', swarmRole: 'manager', isMaster: false }),
            ],
            mesh: [mesh({ memberId: 'p-m', name: 'manager' }), mesh({ memberId: 'p-w', name: 'worker' })],
        })
        expect(rows.map((row) => row.label)).toEqual(['manager', 'worker'])
    })
})

describe('visibleMembershipRows', () => {
    const rows = membershipRows({
        registry: [registry()],
        swarm: [swarm()],
        mesh: [mesh(), mesh({ memberId: 'op-1', name: 'laptop', kind: 'operator' })],
    })

    it('returns everything for the default filter', () => {
        expect(visibleMembershipRows(rows, '')).toHaveLength(2)
    })

    it('keeps only the rows a plane does not know', () => {
        const mismatched = visibleMembershipRows(rows, 'mismatch')
        expect(mismatched.map((row) => row.label)).toEqual(['laptop'])
    })
})
