import { describe, expect, it } from 'vitest'

import type { FleetClusterSummary } from '@deployer/bff-contracts'

import {
    attributedNode,
    buildFleetNodes,
    buildFleetSwarmServices,
    containerActionsFor,
    countMovingTasks,
    isScanDenied,
    nodeActions,
    quorumMajority,
    summarizeCluster,
    swarmUpdateState,
    toFleetContainer,
    toFleetEngineEvent,
    toFleetImageScanEvent,
    toFleetImageScanUnavailableEvent,
    toFleetNetwork,
    toFleetServiceOperation,
    toFleetTaskHistoryItem,
    resolveNodeFields,
    type EngineNode,
    type RegistryServer,
    type ScanEventSource,
    type SwarmServiceSource,
    type SwarmTaskSource,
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

/** The quorum summary `readCore` computes; the action gates take it, never re-derive it. */
function cluster(over: Partial<FleetClusterSummary> = {}): FleetClusterSummary {
    return {
        managers: 3,
        reachableManagers: 3,
        majority: 2,
        tolerated: 1,
        state: 'writable',
        sentence: '',
        masterNodeId: null,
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

    it('refuses demoting and deleting the last reachable manager, with a reason', () => {
        const actions = byAction(
            nodeActions(
                { role: 'manager', scheduling: 'schedulable' },
                cluster({
                    managers: 1,
                    reachableManagers: 1,
                    majority: 1,
                    tolerated: 0,
                    state: 'at-risk',
                }),
                0
            )
        )
        expect(actions.demote?.allowed).toBe(false)
        expect(actions.demote?.reason).toContain('last reachable manager')
        expect(actions.remove?.allowed).toBe(false)
        expect(actions.remove?.reason).toContain('last reachable manager')
    })

    it('refuses demote and remove when two managers exist but only one is reachable', () => {
        const actions = byAction(
            nodeActions(
                { role: 'manager', scheduling: 'schedulable' },
                cluster({
                    managers: 2,
                    reachableManagers: 1,
                    majority: 2,
                    tolerated: 0,
                    state: 'read-only',
                }),
                0
            )
        )
        const quorumReason =
            'The cluster cannot accept changes: no manager quorum is reachable.'
        expect(actions.demote?.allowed).toBe(false)
        expect(actions.demote?.reason).toBe(quorumReason)
        expect(actions.remove?.allowed).toBe(false)
        expect(actions.remove?.reason).toBe(quorumReason)
    })

    it('refuses removal of any node while the cluster is read-only', () => {
        const actions = byAction(
            nodeActions(
                { role: 'worker', scheduling: 'drained' },
                cluster({
                    managers: 2,
                    reachableManagers: 1,
                    majority: 2,
                    tolerated: 0,
                    state: 'read-only',
                }),
                0
            )
        )
        expect(actions.remove?.allowed).toBe(false)
        expect(actions.remove?.reason).toContain('no manager quorum')
    })

    it('allows demote and remove with three reachable managers', () => {
        const actions = byAction(
            nodeActions(
                { role: 'manager', scheduling: 'schedulable' },
                cluster(),
                0
            )
        )
        expect(actions.demote).toEqual({
            action: 'demote',
            allowed: true,
            reason: null,
        })
        expect(actions.remove).toEqual({
            action: 'remove',
            allowed: true,
            reason: null,
        })
    })

    it('refuses deleting a node that still runs tasks, but not when tasks are unknown', () => {
        const busy = byAction(
            nodeActions({ role: 'worker', scheduling: 'drained' }, cluster(), 2)
        )
        expect(busy.remove?.allowed).toBe(false)
        const unknown = byAction(
            nodeActions(
                { role: 'worker', scheduling: 'drained' },
                cluster(),
                null
            )
        )
        expect(unknown.remove?.allowed).toBe(true)
    })

    it('offers activate only to a node that does not accept tasks', () => {
        const paused = byAction(
            nodeActions({ role: 'worker', scheduling: 'paused' }, cluster(), 0)
        )
        expect(paused.activate?.allowed).toBe(true)
        expect(paused.pause?.allowed).toBe(false)
        const active = byAction(
            nodeActions(
                { role: 'worker', scheduling: 'schedulable' },
                cluster(),
                0
            )
        )
        expect(active.activate?.allowed).toBe(false)
    })

    it('promotes only workers', () => {
        const worker = byAction(
            nodeActions(
                { role: 'worker', scheduling: 'schedulable' },
                cluster(),
                0
            )
        )
        const manager = byAction(
            nodeActions(
                { role: 'manager', scheduling: 'schedulable' },
                cluster(),
                0
            )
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
            cluster: cluster(),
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
            cluster: cluster(),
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
            cluster: null,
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
            cluster: cluster(),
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
                server({
                    nodeId: 'gone',
                    swarmNodeId: 'sw-gone',
                    status: 'revoked',
                }),
            ],
            engine: [
                engine({ nodeId: 'sw-ok' }),
                engine({ nodeId: 'sw-gone' }),
            ],
            members: [
                { nodeId: 'ok', address: '', local: false },
                { nodeId: 'gone', address: '', local: false },
            ],
            cluster: cluster(),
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
            cluster: cluster(),
            masterNodeId: null,
            now: NOW,
        })
        expect(stale[0]?.presence).toBe('stale')
        const gone = buildFleetNodes({
            servers: [server({ lastSeenAt: '2025-12-30T11:50:00.000Z' })],
            engine: [engine()],
            members: [],
            cluster: cluster(),
            masterNodeId: null,
            now: NOW,
        })
        expect(gone[0]?.presence).toBe('offline')
    })
})

function swarmService(
    over: Partial<SwarmServiceSource> = {}
): SwarmServiceSource {
    return {
        id: 'svc-1',
        name: 'api',
        image: 'repo/api:1',
        mode: 'replicated',
        replicas: 2,
        desiredTasks: 2,
        runningTasks: 1,
        networks: ['edge'],
        updateStatus: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...over,
    }
}

function swarmTask(over: Partial<SwarmTaskSource> = {}): SwarmTaskSource {
    return {
        id: 'task-1',
        serviceId: 'svc-1',
        nodeId: 'sw-1',
        slot: 1,
        state: 'running',
        desiredState: 'running',
        error: null,
        updatedAt: '2026-01-01T00:00:00.000Z',
        image: 'repo/api:1',
        containerId: 'c1',
        ...over,
    }
}

describe('swarmUpdateState', () => {
    it('flattens Docker rollback states into the five the screens render', () => {
        expect(
            swarmUpdateState({
                state: 'rollback_started',
                startedAt: null,
                message: 'r',
            }).state
        ).toBe('rolling_back')
        expect(
            swarmUpdateState({
                state: 'rollback_paused',
                startedAt: null,
                message: null,
            }).state
        ).toBe('paused')
        expect(swarmUpdateState(null).state).toBe('none')
        expect(
            swarmUpdateState({
                state: 'completed',
                startedAt: null,
                message: '',
            }).message
        ).toBeNull()
    })
})

describe('buildFleetSwarmServices', () => {
    it('counts failed tasks, names their nodes, and leaves counts at zero when unread', () => {
        const [service] = buildFleetSwarmServices({
            services: [swarmService()],
            tasks: [
                swarmTask(),
                swarmTask({ id: 'task-2', state: 'failed' }),
                swarmTask({
                    id: 'task-3',
                    state: 'shutdown',
                    desiredState: 'shutdown',
                }),
            ],
            nodes: [{ nodeId: 'sw-1', hostname: 'alpha' }],
        })
        expect(service?.failedTasks).toBe(1)
        expect(service?.nodes).toEqual(['alpha'])
        expect(service?.desiredTasks).toBe(2)

        const [unread] = buildFleetSwarmServices({
            services: [swarmService()],
            tasks: null,
            nodes: null,
        })
        expect(unread?.failedTasks).toBeNull()
        expect(unread?.nodes).toEqual([])
    })
})

describe('toFleetNetwork', () => {
    it('names attachments and marks the engine networks', () => {
        const network = toFleetNetwork(
            {
                id: 'n1',
                name: 'ingress',
                driver: 'overlay',
                scope: 'swarm',
                attachable: false,
                internal: false,
                subnet: '10.0.0.0/24',
                gateway: '10.0.0.1',
                containerIds: ['c1', 'gone'],
                createdAt: '2026-01-01T00:00:00.000Z',
            },
            new Map([['c1', 'api.1']])
        )
        expect(network.builtin).toBe(true)
        expect(network.attachmentCount).toBe(2)
        expect(network.attachments[0]?.name).toBe('api.1')
        expect(network.attachments[1]?.name).toBe('gone')
    })
})

describe('node attribution', () => {
    const nodes = [
        { nodeId: 'node-a', hostname: 'alpha', state: 'active' as const },
    ]

    it('resolves a node id to its name and keeps an unknown attribution null', () => {
        expect(attributedNode('node-a', nodes)).toEqual({
            nodeId: 'node-a',
            nodeName: 'alpha',
        })
        expect(attributedNode('missing', nodes)).toEqual({
            nodeId: 'missing',
            nodeName: null,
        })
        expect(attributedNode(null, nodes)).toEqual({
            nodeId: null,
            nodeName: null,
        })
    })

    it('carries attribution onto containers and networks', () => {
        const container = toFleetContainer(
            {
                id: 'c1',
                name: 'api',
                status: 'running',
                health: 'healthy',
                imageId: 'sha',
                environment: null,
                cpuPercent: null,
                memoryPercent: null,
                restartCount: 0,
                ports: [],
                managedBy: 'orphan',
                managedProjectId: null,
                managedServiceId: null,
                managedImageRef: null,
                startedAt: null,
                createdAt: '2026-01-01T00:00:00.000Z',
            },
            { nodeId: 'node-a', nodeName: 'alpha' }
        )
        expect(container).toMatchObject({
            nodeId: 'node-a',
            nodeName: 'alpha',
        })
        const network = toFleetNetwork(
            {
                id: 'n1',
                name: 'ingress',
                driver: 'overlay',
                scope: 'swarm',
                attachable: false,
                internal: false,
                subnet: null,
                gateway: null,
                containerIds: [],
                createdAt: '2026-01-01T00:00:00.000Z',
            },
            new Map(),
            { nodeId: null, nodeName: null }
        )
        expect(network).toMatchObject({ nodeId: null, nodeName: null })
    })
})

describe('toFleetEngineEvent', () => {
    const nodes = [
        { nodeId: 'node-1', hostname: 'alpha', state: 'active' as const },
        { nodeId: 'node-2', hostname: '', state: 'down' as const },
    ]

    it('names the actor, keeps attributes and keeps old rows untagged', () => {
        const event = toFleetEngineEvent({
            id: 'e1',
            source: 'container',
            action: 'die',
            actorId: 'id1',
            status: 'completed',
            severity: 'info',
            message: null,
            actorAttributes: { name: 'api.1', exitCode: '0' },
            occurredAt: '2026-01-01T00:00:00.000Z',
        })
        expect(event.actorName).toBe('api.1')
        expect(event.attributes.exitCode).toBe('0')
        expect(event.at).toBe('2026-01-01T00:00:00.000Z')
        expect(event.nodeId).toBeNull()
        expect(event.nodeName).toBeNull()
        expect(event.nodeStatus).toBeNull()
    })

    it('resolves node names and states, marking an unknown id without fabricating', () => {
        const base = {
            id: 'e2',
            source: 'surprising-source',
            action: 'start',
            actorId: null,
            status: 'info',
            severity: 'info' as const,
            message: 'started',
            actorAttributes: {},
            occurredAt: '2026-01-01T00:00:00.000Z',
        }
        expect(
            toFleetEngineEvent({ ...base, nodeId: 'node-1' }, nodes)
        ).toMatchObject({
            source: 'unknown',
            nodeId: 'node-1',
            nodeName: 'alpha',
            nodeStatus: 'active',
        })
        expect(
            toFleetEngineEvent({ ...base, nodeId: 'node-2' }, nodes)
        ).toMatchObject({
            nodeName: 'node-2'.slice(0, 8),
            nodeStatus: 'down',
        })
        expect(
            toFleetEngineEvent({ ...base, nodeId: 'gone' }, nodes)
        ).toMatchObject({
            nodeId: 'gone',
            nodeName: null,
            nodeStatus: 'unknown',
        })
        expect(
            toFleetEngineEvent({ ...base, nodeId: 'node-1' }, null)
        ).toMatchObject({
            nodeId: 'node-1',
            nodeName: null,
            nodeStatus: 'unknown',
        })
    })
})

describe('resolveNodeFields', () => {
    it('distinguishes not recorded from an unresolved record', () => {
        expect(resolveNodeFields(null, [])).toEqual({
            nodeName: null,
            nodeStatus: null,
        })
        expect(resolveNodeFields('missing', [])).toEqual({
            nodeName: null,
            nodeStatus: 'unknown',
        })
    })
})

describe('task history and service operation mappers', () => {
    const nodes = [
        { nodeId: 'node-1', hostname: 'alpha', state: 'active' as const },
        { nodeId: 'node-down', hostname: 'beta', state: 'down' as const },
    ]

    it('adds node fields to task history rows, including legacy null node ids', () => {
        const source = {
            id: 'h1',
            taskId: 'task-1',
            serviceId: 'svc-1',
            serviceName: 'api',
            nodeId: 'node-1',
            slot: 2,
            state: 'failed',
            desiredState: 'running',
            previousState: 'running',
            eventKind: 'state-change' as const,
            source: 'docker-event' as const,
            error: 'exited',
            image: 'repo/api:1',
            containerId: 'c1',
            occurredAt: '2026-01-01T00:00:00.000Z',
            observedAt: '2026-01-01T00:00:01.000Z',
        }
        expect(toFleetTaskHistoryItem(source, nodes)).toMatchObject({
            id: 'h1',
            nodeId: 'node-1',
            nodeName: 'alpha',
            nodeStatus: 'active',
            source: 'docker-event',
        })
        expect(
            toFleetTaskHistoryItem({ ...source, nodeId: null }, nodes)
        ).toMatchObject({
            nodeId: null,
            nodeName: null,
            nodeStatus: null,
        })
        expect(
            toFleetTaskHistoryItem({ ...source, nodeId: 'gone' }, nodes)
        ).toMatchObject({
            nodeId: 'gone',
            nodeName: null,
            nodeStatus: 'unknown',
        })
        expect(
            toFleetTaskHistoryItem({ ...source, nodeId: 'node-down' }, nodes)
        ).toMatchObject({
            nodeName: 'beta',
            nodeStatus: 'down',
        })
    })

    it('adds node fields to service operations', () => {
        const operation = toFleetServiceOperation(
            {
                id: 'op1',
                serviceId: 'svc-1',
                serviceName: 'api',
                nodeId: 'node-down',
                action: 'force-update',
                source: 'operator',
                actorId: 'u1',
                actorName: 'Ada',
                reason: 'stuck task',
                detail: { forceUpdate: 2 },
                occurredAt: '2026-01-01T00:00:00.000Z',
            },
            nodes
        )
        expect(operation).toMatchObject({
            nodeId: 'node-down',
            nodeName: 'beta',
            nodeStatus: 'down',
            detail: { forceUpdate: 2 },
        })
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

describe('image scan', () => {
    const complete: ScanEventSource = {
        imageId: 'sha256:abc',
        timestamp: '2026-01-01T12:00:00.000Z',
        type: 'complete',
        stage: 'completed',
        scanner: null,
        message: 'Security scan completed',
        progress: 100,
        logLine: null,
        scanSummary: {
            cached: false,
            scannedAt: '2026-01-01T11:59:00.000Z',
            totalFindings: 1,
            scanners: [
                {
                    scanner: 'trivy',
                    status: 'completed',
                    findingsCount: 1,
                    durationMs: 1200,
                    executedAt: '2026-01-01T11:59:00.000Z',
                    error: null,
                },
            ],
            layerEfficiency: {
                estimatedWastedBytes: 1024,
                estimatedWastedPercent: 4,
                efficiencyScore: 82,
                notes: ['Remove the package cache'],
            },
        },
        vulnerabilities: [
            {
                id: 'CVE-2026-0001',
                severity: 'high',
                packageName: 'openssl',
                currentVersion: '3.0.1',
                fixedVersion: '3.0.2',
                description: 'A crafted certificate can overflow a buffer.',
            },
        ],
    }

    it('maps a complete event without inventing severities or findings', () => {
        const event = toFleetImageScanEvent(complete)
        expect(event.summary?.totalFindings).toBe(1)
        expect(event.summary?.scanners[0]?.findings).toBe(1)
        expect(event.summary?.layerEfficiency?.wastedBytes).toBe(1024)
        expect(event.findings).toEqual([
            {
                id: 'CVE-2026-0001',
                severity: 'high',
                packageName: 'openssl',
                installed: '3.0.1',
                fixedIn: '3.0.2',
                title: 'A crafted certificate can overflow a buffer.',
            },
        ])
        expect(event.notChecked).toEqual([])
        expect(event.denied).toEqual([])
    })

    it('keeps an intermediate event empty instead of defaulting a result', () => {
        const event = toFleetImageScanEvent({
            ...complete,
            type: 'status',
            stage: 'scanning',
            progress: 10,
            message: 'Starting multi-scanner security scan',
            scanSummary: null,
            vulnerabilities: undefined,
        })
        expect(event.summary).toBeNull()
        expect(event.findings).toEqual([])
    })

    it('separates a refusal from a source that was not checked', () => {
        expect(
            toFleetImageScanUnavailableEvent({
                imageId: 'sha256:abc',
                at: '2026-01-01T12:00:00.000Z',
                message: 'denied',
                logLine: null,
                denied: true,
            })
        ).toMatchObject({ denied: ['scan'], notChecked: [] })
        expect(
            toFleetImageScanUnavailableEvent({
                imageId: 'sha256:abc',
                at: '2026-01-01T12:00:00.000Z',
                message: 'unavailable',
                logLine: 'connection refused',
                denied: false,
            })
        ).toMatchObject({ denied: [], notChecked: ['scan'] })
    })

    it('reads the denial code from an oRPC error', () => {
        expect(isScanDenied({ code: 'FORBIDDEN' })).toBe(true)
        expect(isScanDenied({ code: 'UNAUTHORIZED' })).toBe(true)
        expect(isScanDenied({ code: 'NOT_FOUND' })).toBe(false)
        expect(isScanDenied(new Error('boom'))).toBe(false)
    })
})
