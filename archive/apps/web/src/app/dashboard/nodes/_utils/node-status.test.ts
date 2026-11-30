import { describe, expect, it } from 'vitest'

import {
    compareNodeRisk,
    liveNodeIds,
    nodeScheduling,
    nodeStatus,
    NODE_ONLINE_WINDOW_MS,
    NODE_STALE_WINDOW_MS,
    type NodeStatus,
} from './node-status'

const NOW = Date.parse('2026-10-09T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const none = new Set<string>()

type StatusInput = Parameters<typeof nodeStatus>[0]

const status = (over: Partial<StatusInput> = {}) =>
    nodeStatus({
        registry: { nodeId: 'a' },
        now: NOW,
        liveIds: none,
        ...over,
    })

describe('nodeStatus presence', () => {
    it('marks the serving node as this-node even with no lastSeenAt', () => {
        expect(status({ localNodeId: 'a' }).presence).toBe('this-node')
    })

    it('is online when live in the mesh, regardless of lastSeenAt', () => {
        expect(
            status({
                registry: { nodeId: 'a', lastSeenAt: ago(3 * 86_400_000) },
                liveIds: new Set(['a']),
            }).presence
        ).toBe('online')
    })

    it('is online when reported inside the online window', () => {
        expect(
            status({
                registry: {
                    nodeId: 'a',
                    lastSeenAt: ago(NODE_ONLINE_WINDOW_MS - 1),
                },
            }).presence
        ).toBe('online')
    })

    it('is stale between the online and stale windows', () => {
        expect(
            status({
                registry: {
                    nodeId: 'a',
                    lastSeenAt: ago(NODE_ONLINE_WINDOW_MS + 1),
                },
            }).presence
        ).toBe('stale')
        expect(
            status({
                registry: { nodeId: 'a', lastSeenAt: ago(NODE_STALE_WINDOW_MS) },
            }).presence
        ).toBe('stale')
    })

    it('is offline when silent for days, never seen, unparseable or revoked', () => {
        expect(
            status({
                registry: { nodeId: 'a', lastSeenAt: ago(3 * 86_400_000) },
            }).presence
        ).toBe('offline')
        expect(
            status({ registry: { nodeId: 'a', lastSeenAt: null } }).presence
        ).toBe('offline')
        expect(
            status({ registry: { nodeId: 'a', lastSeenAt: 'nope' } }).presence
        ).toBe('offline')
        const revoked = status({
            registry: { nodeId: 'a', status: 'revoked', lastSeenAt: ago(1) },
            liveIds: new Set(['a']),
        })
        expect(revoked.presence).toBe('offline')
        expect(revoked.revoked).toBe(true)
    })

    it('reads offline when the engine reports the node down', () => {
        expect(
            status({
                registry: { nodeId: 'a', lastSeenAt: ago(1) },
                liveIds: new Set(['a']),
                engine: { state: 'down', availability: 'active' },
            }).presence
        ).toBe('offline')
    })
})

describe('nodeScheduling', () => {
    it('keeps pause and drain apart, and neither flips presence', () => {
        expect(nodeScheduling(null)).toBeNull()
        expect(nodeScheduling({ availability: 'active' })).toBe('schedulable')
        expect(nodeScheduling({ availability: 'pause' })).toBe('paused')
        expect(nodeScheduling({ availability: 'drain' })).toBe('drained')
        const paused = status({
            registry: { nodeId: 'a', lastSeenAt: ago(1) },
            engine: { state: 'active', availability: 'pause' },
        })
        expect(paused.presence).toBe('online')
        expect(paused.scheduling).toBe('paused')
    })
})

describe('risk order', () => {
    const row = (nodeId: string, over: Partial<StatusInput> = {}) => ({
        nodeId,
        lastSeenAt: over.registry?.lastSeenAt ?? null,
        status: status({ ...over, registry: { nodeId, ...over.registry } }),
    })

    it('orders down, stale, drained, live, then this node', () => {
        const rows = [
            row('local', {
                registry: { nodeId: 'local', lastSeenAt: ago(1) },
                localNodeId: 'local',
            }),
            row('live', { registry: { nodeId: 'live', lastSeenAt: ago(1) } }),
            row('drained', {
                registry: { nodeId: 'drained', lastSeenAt: ago(1) },
                engine: { availability: 'drain' },
            }),
            row('stale', {
                registry: {
                    nodeId: 'stale',
                    lastSeenAt: ago(NODE_ONLINE_WINDOW_MS + 1),
                },
            }),
            row('down', {
                registry: { nodeId: 'down', lastSeenAt: null },
            }),
        ]
        expect(rows.sort(compareNodeRisk).map((item) => item.nodeId)).toEqual([
            'down',
            'stale',
            'drained',
            'live',
            'local',
        ])
    })

    it('keeps a NodeStatus type contract for the cell', () => {
        const value: NodeStatus = status()
        expect(value.rank).toBeGreaterThanOrEqual(0)
    })
})

describe('liveNodeIds', () => {
    it('keeps the ids of every member of the snapshot', () => {
        expect([...liveNodeIds([{ nodeId: 'a' }, { nodeId: 'b' }])].sort()).toEqual(
            ['a', 'b']
        )
    })
})
