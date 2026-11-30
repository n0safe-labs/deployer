import { describe, expect, it } from 'vitest'

import {
    buildFleetNodes,
    containerActionsFor,
    countMovingTasks,
    nodeActions,
    quorumMajority,
    summarizeCluster,
    toFleetContainer,
    type EngineNode,
    type RegistryServer,
} from './fleet.mappers'

const NOW = Date.parse('2026-01-01T12:00:00.000Z')

function server(over: Partial<RegistryServer> = {}): RegistryServer {
    return {
        nodeId: 'reg-1',
        swarmNodeId: 'sw-1',
        serverUrl: 'https://n1',
        displayName: null,
        status: 'active',
        lastSeenAt: '2026-01-01T11:59:30.000Z',
        maxCpuMillicores: 4000,
        maxMemoryMb: 8192,
        metrics: null,
        allocationSummary: { services: 2, cpuMillicores: 1000, memoryMb: 512 },
        ...over,
    }
}

function engine(over: Partial<EngineNode> = {}): EngineNode {
    return {
        nodeId: 'sw-1',
        hostname: 'alpha',
        swarmRole: 'manager',
        platformRole: 'both',
        isMaster: false,
        isIngress: false,
        availability: 'active',
        labels: {},
        state: 'active',
        lastSeenAt: null,
        ...over,
    }
}

describe('quorumMajority', () => {
    it('is a strict majority', () => {
        expect(quorumMajority(0)).toBe(0)
        expect(quorumMajority(1)).toBe(1)
        expect(quorumMajority(3)).toBe(2)
        expect(quorumMajority(5)).toBe(3)
    })
})

describe('summarizeCluster', () => {
    it('is read-only without a reachable majority', () => {
        const summary = summarizeCluster(
            [
                engine({ nodeId: 'a' }),
                engine({ nodeId: 'b', state: 'down' }),
                engine({ nodeId: 'c', state: 'down' }),
            ],
            null
        )
        expect(summary.state).toBe('read-only')
    })

    it('is at risk when losing one more manager blocks changes', () => {
        const summary = summarizeCluster([engine({ nodeId: 'a' })], 'a')
        expect(summary.state).toBe('at-risk')
        expect(summary.masterNodeId).toBe('a')
    })

    it('is writable with spare managers', () => {
        const summary = summarizeCluster(
            ['a', 'b', 'c'].map((nodeId) => engine({ nodeId })),
            null
        )
        expect(summary.state).toBe('writable')
        expect(summary.tolerated).toBe(1)
    })
})

describe('nodeActions', () => {
    const byAction = (actions: ReturnType<typeof nodeActions>) =>
        Object.fromEntries(actions.map((a) => [a.action, a]))

    it('refuses demoting and deleting the last manager, with a reason', () => {
        const actions = byAction(
            nodeActions({ role: 'manager', scheduling: 'schedulable' }, 1, 0)
        )
        expect(actions.demote?.allowed).toBe(false)
        expect(actions.demote?.reason).toContain('last manager')
        expect(actions.remove?.allowed).toBe(false)
    })

    it('refuses deleting a node that still runs tasks, but not when tasks are unknown', () => {
        const busy = byAction(
            nodeActions({ role: 'worker', scheduling: 'drained' }, 3, 2)
        )
        expect(busy.remove?.allowed).toBe(false)
        const unknown = byAction(
            nodeActions({ role: 'worker', scheduling: 'drained' }, 3, null)
        )
        expect(unknown.remove?.allowed).toBe(true)
    })

    it('offers activate only to a node that does not accept tasks', () => {
        const paused = byAction(
            nodeActions({ role: 'worker', scheduling: 'paused' }, 3, 0)
        )
        expect(paused.activate?.allowed).toBe(true)
        expect(paused.pause?.allowed).toBe(false)
        const active = byAction(
            nodeActions({ role: 'worker', scheduling: 'schedulable' }, 3, 0)
        )
        expect(active.activate?.allowed).toBe(false)
    })

    it('promotes only workers', () => {
        const worker = byAction(
            nodeActions({ role: 'worker', scheduling: 'schedulable' }, 3, 0)
        )
        const manager = byAction(
            nodeActions({ role: 'manager', scheduling: 'schedulable' }, 3, 0)
        )
        expect(worker.promote?.allowed).toBe(true)
        expect(manager.promote?.allowed).toBe(false)
    })
})

describe('countMovingTasks', () => {
    it('ignores tasks the engine has finished', () => {
        expect(
            countMovingTasks([
                { state: 'running', desiredState: 'running' },
                { state: 'complete', desiredState: 'shutdown' },
                { state: 'failed', desiredState: 'running' },
                { state: 'running', desiredState: 'shutdown' },
            ])
        ).toBe(1)
    })
})

describe('buildFleetNodes', () => {
    it('joins the registry row to its engine row by swarm id', () => {
        const [node] = buildFleetNodes({
            servers: [server()],
            engine: [engine()],
            members: [{ nodeId: 'reg-1', address: '10.0.0.1', local: false }],
            masterNodeId: 'sw-1',
            now: NOW,
        })
        expect(node?.id).toBe('reg-1')
        expect(node?.swarmNodeId).toBe('sw-1')
        expect(node?.name).toBe('alpha')
        expect(node?.presence).toBe('online')
        expect(node?.isMaster).toBe(true)
        expect(node?.actions.length).toBeGreaterThan(0)
    })

    it('marks the node serving the call', () => {
        const [node] = buildFleetNodes({
            servers: [server()],
            engine: [engine()],
            members: [{ nodeId: 'reg-1', address: '', local: true }],
            masterNodeId: null,
            now: NOW,
        })
        expect(node?.presence).toBe('this-node')
    })

    it('says scheduling is unknown, not schedulable, when the engine was not read', () => {
        const [node] = buildFleetNodes({
            servers: [server()],
            engine: null,
            members: null,
            masterNodeId: null,
            now: NOW,
        })
        expect(node?.scheduling).toBeNull()
        expect(node?.actions).toEqual([])
    })

    it('keeps an engine node that is not registered', () => {
        const rows = buildFleetNodes({
            servers: [],
            engine: [engine({ nodeId: 'orphan', hostname: 'ghost' })],
            members: [],
            masterNodeId: null,
            now: NOW,
        })
        expect(rows).toHaveLength(1)
        expect(rows[0]?.id).toBe('orphan')
        expect(rows[0]?.name).toBe('ghost')
    })

    it('treats a revoked or engine-down node as offline and sorts it first', () => {
        const rows = buildFleetNodes({
            servers: [
                server({ nodeId: 'ok', swarmNodeId: 'sw-ok' }),
                server({ nodeId: 'gone', swarmNodeId: 'sw-gone', status: 'revoked' }),
            ],
            engine: [
                engine({ nodeId: 'sw-ok' }),
                engine({ nodeId: 'sw-gone' }),
            ],
            members: [
                { nodeId: 'ok', address: '', local: false },
                { nodeId: 'gone', address: '', local: false },
            ],
            masterNodeId: null,
            now: NOW,
        })
        expect(rows[0]?.id).toBe('gone')
        expect(rows[0]?.presence).toBe('offline')
    })

    it('turns silence into stale, then offline, without mesh evidence', () => {
        const stale = buildFleetNodes({
            servers: [server({ lastSeenAt: '2026-01-01T11:50:00.000Z' })],
            engine: [engine()],
            members: [],
            masterNodeId: null,
            now: NOW,
        })
        expect(stale[0]?.presence).toBe('stale')
        const gone = buildFleetNodes({
            servers: [server({ lastSeenAt: '2025-12-30T11:50:00.000Z' })],
            engine: [engine()],
            members: [],
            masterNodeId: null,
            now: NOW,
        })
        expect(gone[0]?.presence).toBe('offline')
    })
})

describe('containers', () => {
    it('offers only the actions that fit the state', () => {
        expect(containerActionsFor('running')).toContain('stop')
        expect(containerActionsFor('running')).not.toContain('start')
        expect(containerActionsFor('exited')).toEqual(['start', 'remove'])
        expect(containerActionsFor('unknown')).toEqual([])
    })

    it('formats ports and marks deployed containers', () => {
        const container = toFleetContainer({
            id: 'c1',
            name: 'api',
            status: 'running',
            health: 'healthy',
            imageId: 'sha',
            environment: 'production',
            cpuPercent: 1,
            memoryPercent: 2,
            restartCount: 0,
            ports: [
                { containerPort: 80, hostPort: 8080, protocol: 'tcp' },
                { containerPort: 53, hostPort: null, protocol: 'udp' },
            ],
            managedBy: 'deployment_service',
            managedProjectId: 'p',
            managedServiceId: 's',
            managedImageRef: 'repo/api:1',
            startedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
        })
        expect(container.ports).toEqual(['8080:80/tcp', '53/udp'])
        expect(container.managed).toBe(true)
        expect(container.image).toBe('repo/api:1')
    })
})
