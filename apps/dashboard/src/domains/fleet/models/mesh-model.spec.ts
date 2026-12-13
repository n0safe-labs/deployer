import { describe, expect, it } from 'vitest'

import type {
    MeshTopology,
    MeshTopologyNode,
    MeshTopologyReplica,
} from '@deployer/bff-contracts'

import {
    LOOKUP_REASON_WORDS,
    layoutMeshTopology,
    lookupSentence,
    peerStateTone,
    peerStateWord,
    topologyState,
} from './mesh-model'

function node(
    nodeId: string,
    overrides: Partial<MeshTopologyNode> = {}
): MeshTopologyNode {
    return {
        nodeId,
        address: null,
        local: false,
        isSelf: false,
        version: null,
        replicas: 1,
        load: 0.5,
        ...overrides,
    }
}

function replica(
    service: string,
    replicaId: string,
    nodeId: string,
    overrides: Partial<MeshTopologyReplica> = {}
): MeshTopologyReplica {
    return { service, replicaId, nodeId, load: 0.25, keys: [], ...overrides }
}

function snapshot(overrides: Partial<MeshTopology> = {}): MeshTopology {
    return {
        generatedAt: '2026-12-08T00:00:00.000Z',
        nodes: [],
        replicas: [],
        available: true,
        error: null,
        ...overrides,
    }
}

describe('layoutMeshTopology', () => {
    it('is deterministic and only names nodes it draws', () => {
        const input = {
            nodes: [
                node('node-b', { isSelf: true }),
                node('node-a'),
                node('node-c'),
            ],
            replicas: [],
        }

        const first = layoutMeshTopology(input)
        const second = layoutMeshTopology(input)

        expect(second).toEqual(first)
        expect(first.edges).toHaveLength(2)

        const ids = new Set(first.nodes.map((point) => point.nodeId))
        for (const edge of first.edges) {
            expect(ids.has(edge.from)).toBe(true)
            expect(ids.has(edge.to)).toBe(true)
        }
        expect(
            first.edges.every(
                (edge) => edge.from === 'node-b' || edge.to === 'node-b'
            )
        ).toBe(true)
    })

    it('never duplicates an edge', () => {
        const layout = layoutMeshTopology({
            nodes: [node('a'), node('b'), node('c'), node('d')],
            replicas: [],
        })

        const keys = layout.edges.map((edge) =>
            [edge.from, edge.to].sort().join(':')
        )
        expect(new Set(keys).size).toBe(keys.length)
        expect(layout.edges).toHaveLength(3)
    })

    it('handles no nodes without NaN and without edges', () => {
        const layout = layoutMeshTopology({ nodes: [], replicas: [] })

        expect(layout.nodes).toEqual([])
        expect(layout.edges).toEqual([])
        expect(Number.isNaN(layout.width)).toBe(false)
        expect(Number.isNaN(layout.height)).toBe(false)
    })

    it('places a single node at a finite point with no edge', () => {
        const layout = layoutMeshTopology({
            nodes: [node('only')],
            replicas: [],
        })

        expect(layout.nodes).toHaveLength(1)
        expect(layout.edges).toEqual([])
        expect(Number.isNaN(layout.nodes[0]?.x)).toBe(false)
        expect(Number.isNaN(layout.nodes[0]?.y)).toBe(false)
    })
})

describe('topologyState', () => {
    it('is loading until the first snapshot', () => {
        expect(topologyState(null)).toBe('loading')
    })

    it('is unavailable, never empty, when the agent did not answer', () => {
        const state = topologyState(
            snapshot({
                available: false,
                error: 'the agent is unreachable',
                nodes: [node('a'), node('b')],
                replicas: [replica('api', 'api-1', 'a')],
            })
        )

        expect(state).toBe('unavailable')
        expect(state).not.toBe('empty')
    })

    it('is empty when the agent answered and knows no member', () => {
        expect(topologyState(snapshot())).toBe('empty')
    })

    it('is healthy when every member runs a replica', () => {
        expect(
            topologyState(
                snapshot({
                    nodes: [node('a'), node('b')],
                    replicas: [
                        replica('api', 'api-1', 'a'),
                        replica('api', 'api-2', 'b'),
                    ],
                })
            )
        ).toBe('healthy')
    })

    it('is degraded when a member beside running ones has no replica', () => {
        expect(
            topologyState(
                snapshot({
                    nodes: [node('a'), node('b', { replicas: 0 })],
                    replicas: [replica('api', 'api-1', 'a')],
                })
            )
        ).toBe('degraded')
    })
})

describe('lookupSentence', () => {
    it('says where a key holder hit went and why', () => {
        expect(
            lookupSentence({
                found: true,
                replica: replica('api', 'api-1', 'node-a'),
                reason: 'key-holder',
                service: 'api',
                key: 'deploy-1',
            })
        ).toBe('Sent to api on node-a because it holds the key.')
    })

    it('names the service and key on a miss', () => {
        expect(
            lookupSentence({
                found: false,
                replica: null,
                reason: null,
                service: 'api',
                key: 'deploy-1',
            })
        ).toBe('No replica holds api/deploy-1')
    })

    it('has a word for every reason', () => {
        expect(Object.keys(LOOKUP_REASON_WORDS)).toEqual([
            'key-holder',
            'local-node',
            'affinity',
            'least-loaded',
        ])
        for (const word of Object.values(LOOKUP_REASON_WORDS)) {
            expect(word.length).toBeGreaterThan(0)
        }
    })
})

describe('peer state words', () => {
    it('covers all four states with a word and a tone', () => {
        expect(peerStateWord('online')).toBe('Online')
        expect(peerStateTone('online')).toBe('live')

        expect(peerStateWord('stale')).toBe('Stale')
        expect(peerStateTone('stale')).toBe('idle')

        expect(peerStateWord('offline')).toBe('Offline')
        expect(peerStateTone('offline')).toBe('fault')

        expect(peerStateWord('unknown')).toBe('Unknown')
        expect(peerStateTone('unknown')).toBe('idle')
    })
})
