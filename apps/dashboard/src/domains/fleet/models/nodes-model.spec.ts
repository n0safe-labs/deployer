import { describe, expect, it } from 'vitest'

import type { FleetNode } from '@deployer/bff-contracts'

import {
    committedShare,
    matchesPresence,
    presenceCounts,
    viewNodes,
} from './nodes-model'

function node(over: Partial<FleetNode>): FleetNode {
    return {
        id: 'n',
        swarmNodeId: 's',
        name: 'node',
        hostname: null,
        serverUrl: null,
        presence: 'online',
        scheduling: 'schedulable',
        role: 'worker',
        isMaster: false,
        isIngress: false,
        platformRole: null,
        labels: {},
        revoked: false,
        engineState: 'active',
        lastSeenAt: null,
        agentVersion: null,
        cpuUsage: null,
        memoryUsage: null,
        runningContainers: null,
        ceilingCpuMillicores: null,
        ceilingMemoryMb: null,
        committedCpuMillicores: null,
        committedMemoryMb: null,
        committedServices: null,
        actions: [],
        ...over,
    }
}

describe('nodes model', () => {
    const nodes = [
        node({ id: 'a', name: 'alpha', presence: 'online' }),
        node({ id: 'b', name: 'bravo', presence: 'offline' }),
        node({ id: 'c', name: 'charlie', scheduling: 'drained' }),
    ]

    it('counts with the same predicate the chips filter by', () => {
        const counts = presenceCounts(nodes)
        expect(counts.all).toBe(3)
        expect(counts.live).toBe(2)
        expect(counts.down).toBe(1)
        expect(counts.drained).toBe(1)
        expect(nodes.filter((n) => matchesPresence(n, 'live'))).toHaveLength(
            counts.live
        )
    })

    it('keeps the server order without a sort and filters by text', () => {
        expect(
            viewNodes(nodes, { q: '', presence: 'all', sort: null }).map(
                (n) => n.id
            )
        ).toEqual(['a', 'b', 'c'])
        expect(
            viewNodes(nodes, { q: 'RAV', presence: 'all', sort: null }).map(
                (n) => n.id
            )
        ).toEqual(['b'])
    })

    it('sorts missing values last in both directions', () => {
        const rows = [
            node({
                id: 'x',
                ceilingCpuMillicores: 1000,
                committedCpuMillicores: 500,
            }),
            node({ id: 'y' }),
            node({
                id: 'z',
                ceilingCpuMillicores: 1000,
                committedCpuMillicores: 100,
            }),
        ]
        const asc = viewNodes(rows, {
            q: '',
            presence: 'all',
            sort: { id: 'committed', direction: 'asc' },
        })
        const desc = viewNodes(rows, {
            q: '',
            presence: 'all',
            sort: { id: 'committed', direction: 'desc' },
        })
        expect(asc.map((n) => n.id)).toEqual(['z', 'x', 'y'])
        expect(desc.map((n) => n.id)).toEqual(['x', 'z', 'y'])
    })

    it('has no committed share without a ceiling', () => {
        expect(committedShare(node({ committedCpuMillicores: 5 }))).toBeNull()
    })
})
