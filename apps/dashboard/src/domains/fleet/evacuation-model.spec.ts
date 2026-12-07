import { describe, expect, it } from 'vitest'

import type { FleetNode } from '@deployer/bff-contracts'

import {
    evacuationNodeOptions,
    evacuationReason,
    evacuationSummarySentence,
} from './evacuation-model'

function node(over: Partial<FleetNode>): FleetNode {
    return {
        id: 'registry-node',
        swarmNodeId: 'swarm-node',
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

describe('evacuation model', () => {
    it('translates a known reason and leaves an unknown code visible', () => {
        expect(evacuationReason('grace-period')).toContain('grace period')
        expect(evacuationReason('stateful-volume')).toContain('durable data')
        expect(evacuationReason('new-engine-reason')).toBe('new-engine-reason')
        expect(evacuationReason(null)).toBeNull()
    })

    it('keeps the engine message after a swarm-unavailable prefix', () => {
        expect(evacuationReason('swarm-unavailable: connection refused')).toBe(
            'The swarm could not be read: connection refused'
        )
    })

    it('summarises every status the sweep records', () => {
        expect(
            evacuationSummarySentence({
                evacuated: 2,
                planned: 1,
                pending: 1,
                failed: 0,
                notEvacuated: 3,
            })
        ).toBe(
            '2 evacuated · 1 planned · 1 pending · 0 failed · 3 not evacuated'
        )
    })

    it('offers only registry nodes that have a swarm id', () => {
        expect(
            evacuationNodeOptions([
                node({ id: 'a', swarmNodeId: 'swarm-a', name: 'alpha' }),
                node({ id: 'b', swarmNodeId: null, name: 'not-in-swarm' }),
                node({
                    id: 'd',
                    swarmNodeId: 'swarm-revoked',
                    name: 'revoked',
                    revoked: true,
                }),
                node({ id: 'c', swarmNodeId: 'swarm-a', name: 'duplicate' }),
            ])
        ).toEqual([{ value: 'swarm-a', label: 'alpha' }])
    })
})
