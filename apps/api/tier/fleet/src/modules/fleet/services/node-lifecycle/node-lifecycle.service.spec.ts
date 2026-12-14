import { createHash } from 'node:crypto'

import { Cause, Context, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    ClusterSnapshot,
    DockerodeNodeSummary,
    SwarmServiceRuntime,
    SwarmTaskRuntime,
} from '@deployer/contracts-entities'
import { DockerEngine, DockerUnavailable } from '@deployer/docker'
import type { SwarmClusterShape, SwarmFleetShape } from '@deployer/swarm'

import type { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { NodeDrainStateRow } from '@deployer/schema/global/fleet/node-drain-state'

import {
    FleetInvalid,
    FleetUpstreamFailed,
} from '../../../../core/fleet.errors'
import {
    NodeEventPort,
    SwarmClusterPort,
    SwarmFleetPort,
} from '../../../cluster/cluster.ports'
import { FleetDatabasePort } from '../../repositories/fleet.repository'
import {
    NodeLifecycleServiceImpl,
    type NodeLifecycleRepositoryShape,
} from './node-lifecycle.service'

/**
 * The lifecycle service over a stateful in-memory repository and fake swarm
 * ports: the preview maths (single-node, stranding, placement) and the token
 * lifecycle (mismatch, expiry, consumption) are this service's own rules, so
 * they are pinned here without a database or an engine.
 */

type ServerRow = typeof clusterNodes.$inferSelect
type ServersWithMetrics = Awaited<
    ReturnType<
        NodeLifecycleRepositoryShape['listServersWithMetrics']
    > extends Effect.Effect<infer A, infer _E, infer _R>
        ? Promise<A>
        : never
>

const iso = (value: string): Date => new Date(value)

function serverRow(overrides: Partial<ServerRow> = {}): ServerRow {
    return {
        id: '00000000-0000-4000-8000-0000000000aa',
        nodeId: 'node-1',
        serverUrl: 'http://node-1:3012',
        displayName: 'Node One',
        status: 'active',
        healthy: true,
        capabilities: null,
        maxCpuMillicores: 4000,
        maxMemoryMb: 8192,
        metadata: null,
        labels: null,
        labelsUpdatedAt: null,
        enrolledAt: iso('2026-12-01T00:00:00.000Z'),
        swarmNodeId: 'swarm-1',
        lastSeenAt: iso('2026-12-13T09:00:00.000Z'),
        createdAt: iso('2026-12-01T00:00:00.000Z'),
        updatedAt: iso('2026-12-13T09:00:00.000Z'),
        ...overrides,
    }
}

function drainRow(
    overrides: Partial<NodeDrainStateRow> = {}
): NodeDrainStateRow {
    return {
        nodeId: 'node-1',
        swarmNodeId: 'swarm-1',
        state: 'active',
        previousState: null,
        lastAction: null,
        lastActorUserId: null,
        lastAppliedAt: null,
        pendingAction: null,
        pendingTokenHash: null,
        pendingTokenExpiresAt: null,
        pendingTokenConsumedAt: null,
        previewSnapshot: null,
        createdAt: iso('2026-12-13T09:00:00.000Z'),
        updatedAt: iso('2026-12-13T09:00:00.000Z'),
        ...overrides,
    }
}

class FakeRepository implements NodeLifecycleRepositoryShape {
    servers: ServerRow[] = []
    allocations: {
        serverNodeId: string
        cpuMillicores: number | null
        memoryMb: number | null
    }[] = []
    drainStates = new Map<string, NodeDrainStateRow>()

    listServersWithMetrics() {
        const rows: ServersWithMetrics = this.servers.map((server) => ({
            nodeId: server.nodeId,
            serverUrl: server.serverUrl,
            displayName: server.displayName,
            status: server.status,
            healthy: server.healthy,
            lastSeenAt: server.lastSeenAt,
            swarmNodeId: server.swarmNodeId,
            maxCpuMillicores: server.maxCpuMillicores,
            maxMemoryMb: server.maxMemoryMb,
            labels: server.labels ?? {},
            cpuUsage: null,
            reportedAt: null,
        }))
        return Effect.succeed(rows)
    }

    listEnabledAllocations() {
        return Effect.succeed(this.allocations)
    }

    findServerByAnyId(id: string) {
        return Effect.succeed(
            this.servers.find(
                (server) => server.nodeId === id || server.swarmNodeId === id
            ) ?? null
        )
    }

    getNodeDrainState(nodeId: string) {
        return Effect.succeed(this.drainStates.get(nodeId) ?? null)
    }

    upsertNodeDrainPreview(values: {
        nodeId: string
        swarmNodeId: string | null
        pendingAction: string | null
        pendingTokenHash: string | null
        pendingTokenExpiresAt: Date | null
        previewSnapshot: Record<string, unknown>
    }) {
        const existing = this.drainStates.get(values.nodeId)
        const row = drainRow({
            ...(existing ?? {}),
            nodeId: values.nodeId,
            swarmNodeId: values.swarmNodeId,
            pendingAction: values.pendingAction,
            pendingTokenHash: values.pendingTokenHash,
            pendingTokenExpiresAt: values.pendingTokenExpiresAt,
            pendingTokenConsumedAt: null,
            previewSnapshot: values.previewSnapshot,
        })
        this.drainStates.set(values.nodeId, row)
        return Effect.succeed(row)
    }

    applyNodeDrainState(values: {
        nodeId: string
        tokenHash: string
        state: 'active' | 'paused' | 'draining'
        previousState: 'active' | 'paused' | 'draining'
        action: string
        actorUserId: string
        appliedAt: Date
    }) {
        const row = this.drainStates.get(values.nodeId)
        if (
            row === undefined ||
            row.pendingTokenHash !== values.tokenHash ||
            row.pendingTokenConsumedAt !== null
        ) {
            return Effect.succeed(null)
        }
        const applied = drainRow({
            ...row,
            state: values.state,
            previousState: values.previousState,
            lastAction: values.action,
            lastActorUserId: values.actorUserId,
            lastAppliedAt: values.appliedAt,
            pendingTokenConsumedAt: values.appliedAt,
        })
        this.drainStates.set(values.nodeId, applied)
        return Effect.succeed(applied)
    }
}

function engineNode(
    id: string,
    availability: string,
    role: string = 'worker'
): DockerodeNodeSummary {
    return {
        ID: id,
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: { Name: id, Labels: {}, Role: role, Availability: availability },
        Description: { Hostname: id },
        Status: { State: 'ready' },
        ManagerStatus: role === 'manager' ? { Leader: false } : null,
    }
}

function snapshot(controlAvailable: boolean): ClusterSnapshot {
    return {
        clusterId: 'c1',
        clusterName: null,
        localNodeState: 'active',
        controlAvailable,
        nodeCount: 2,
        managerCount: 1,
        localNode: {
            nodeId: 'swarm-1',
            hostname: 'node-1',
            swarmRole: 'manager',
            platformRole: 'both',
            isMaster: true,
            isIngress: false,
            availability: 'active',
            capacity: { nanoCpus: null, memoryBytes: null },
            labels: {},
            lastHeartbeatAt: null,
        },
        master: {
            nodeId: 'swarm-1',
            term: 1,
            electedAt: '2026-12-13T00:00:00.000Z',
            heartbeatAt: '2026-12-13T00:00:00.000Z',
            reason: 'raft_leader',
        },
        membership: {
            nodeId: 'swarm-1',
            state: 'active',
            joinedAt: '2026-12-13T00:00:00.000Z',
        },
    }
}

const die = (): Effect.Effect<never, never, never> =>
    Effect.die(new Error('not under test'))

function fakeCluster(overrides: Partial<SwarmClusterShape>): SwarmClusterShape {
    return {
        assertClusterReady: die,
        ensureCluster: die,
        joinCluster: die,
        reanchorLoneCluster: die,
        managerAddresses: die,
        getLocalClusterSnapshot: die,
        getJoinTokens: die,
        listSwarmServicesForDeployment: die,
        listSwarmNodes: die,
        inspectSwarmNode: die,
        inspectSwarmService: die,
        updateSwarmNodeLabels: die,
        updateSwarmNodeAvailability: die,
        updateSwarmNodeRole: die,
        removeSwarmNode: die,
        leaveSwarm: die,
        scaleSwarmService: die,
        removeSwarmService: die,
        rollbackSwarmService: die,
        waitForActiveCluster: die,
        ...overrides,
    }
}

function fakeSwarmFleet(overrides: Partial<SwarmFleetShape>): SwarmFleetShape {
    return {
        listServices: die,
        listTasks: die,
        getNodeResources: die,
        ...overrides,
    }
}

function task(overrides: Partial<SwarmTaskRuntime> = {}): SwarmTaskRuntime {
    return {
        id: 'task-1',
        serviceId: 'svc-api',
        serviceName: 'api',
        nodeId: 'swarm-1',
        slot: 1,
        state: 'running',
        desiredState: 'running',
        error: null,
        containerId: 'container-1',
        updatedAt: '2026-12-13T09:00:00.000Z',
        image: 'api:latest',
        ...overrides,
    }
}

function service(
    overrides: Partial<SwarmServiceRuntime> = {}
): SwarmServiceRuntime {
    return {
        id: 'svc-api',
        name: 'api',
        versionIndex: 1,
        image: 'api:latest',
        labels: {},
        replicas: 3,
        networks: [],
        updateStatus: null,
        createdAt: '2026-12-13T09:00:00.000Z',
        updatedAt: '2026-12-13T09:00:00.000Z',
        mode: 'replicated',
        desiredTasks: 3,
        runningTasks: 3,
        ...overrides,
    }
}

/** Every requirement the lifecycle methods can reach; the harness provides all five. */
type LifecycleRequirements =
    | SwarmClusterPort
    | SwarmFleetPort
    | NodeEventPort
    | DockerEngine
    | FleetDatabasePort

type Harness = {
    repository: FakeRepository
    updates: { nodeId: string; availability: string }[]
    enqueues: { topic: string; payload: Record<string, unknown> }[]
    setNow: (date: Date) => void
    service: NodeLifecycleServiceImpl
    run: <A, E>(
        effect: Effect.Effect<A, E, LifecycleRequirements>
    ) => Promise<A>
}

function harness(input: {
    servers?: ServerRow[]
    tasks?: SwarmTaskRuntime[]
    services?: SwarmServiceRuntime[]
    engineNodes?: DockerodeNodeSummary[]
    controlAvailable?: boolean
    failUpdate?: boolean
    seedStates?: NodeDrainStateRow[]
}): Harness {
    const repository = new FakeRepository()
    repository.servers = input.servers ?? [
        serverRow(),
        serverRow({
            id: '00000000-0000-4000-8000-0000000000bb',
            nodeId: 'node-2',
            displayName: 'Node Two',
            swarmNodeId: 'swarm-2',
            serverUrl: 'http://node-2:3012',
        }),
    ]
    for (const row of input.seedStates ?? []) {
        repository.drainStates.set(row.nodeId, row)
    }
    const updates: { nodeId: string; availability: string }[] = []
    const enqueues: { topic: string; payload: Record<string, unknown> }[] = []
    const availability = new Map<string, string>(
        (input.engineNodes ?? []).map((node) => [
            node.ID,
            node.Spec.Availability,
        ])
    )
    const nodesOf = (): DockerodeNodeSummary[] =>
        // Two managers by default: the quorum guard refuses to drain or pause
        // the ONLY manager, exactly as `ClusterService` does, so a one-manager
        // fixture could never reach the engine call under test.
        (
            input.engineNodes ?? [
                engineNode('swarm-1', 'active', 'manager'),
                engineNode('swarm-2', 'active', 'manager'),
            ]
        ).map((node) =>
            engineNode(
                node.ID,
                availability.get(node.ID) ?? node.Spec.Availability,
                node.Spec.Role
            )
        )
    const cluster = fakeCluster({
        getLocalClusterSnapshot: () =>
            Effect.succeed(snapshot(input.controlAvailable ?? true)),
        inspectSwarmNode: (nodeId: string) => {
            const node = nodesOf().find((candidate) => candidate.ID === nodeId)
            return node === undefined
                ? Effect.fail(
                      new DockerUnavailable({
                          reason: `no such node ${nodeId}`,
                      })
                  )
                : Effect.succeed(node)
        },
        listSwarmNodes: () => Effect.succeed(nodesOf()),
        updateSwarmNodeAvailability: (nodeId: string, next: string) =>
            input.failUpdate === true
                ? Effect.fail(
                      new DockerUnavailable({ reason: 'engine exploded' })
                  )
                : Effect.sync(() => {
                      updates.push({ nodeId, availability: next })
                      availability.set(nodeId, next)
                  }),
    })
    const fleet = fakeSwarmFleet({
        listTasks: () => Effect.succeed(input.tasks ?? []),
        listServices: () => Effect.succeed(input.services ?? []),
    })
    const events = {
        enqueue: (entry: { topic: string; payload: Record<string, unknown> }) =>
            Effect.sync(() => {
                enqueues.push(entry)
            }),
    }
    let now = iso('2026-12-13T10:00:00.000Z')
    const impl = new NodeLifecycleServiceImpl(repository, () => now)
    // The full requirement context, as `cluster.service.spec` builds it. The
    // engine and database stubs are inert and never yielded: the fake ports
    // answer without the engine and the fake repository without the database.
    const stubContext: Context.Context<LifecycleRequirements> = Context.make(
        SwarmClusterPort,
        cluster
    ).pipe(
        Context.add(SwarmFleetPort, fleet),
        Context.add(NodeEventPort, events),
        Context.add(DockerEngine, {} as never),
        Context.add(FleetDatabasePort, {} as never)
    )
    const run = async <A, E>(
        effect: Effect.Effect<A, E, LifecycleRequirements>
    ): Promise<A> => {
        const exit = await Effect.runPromiseExit(
            Effect.provideContext(effect, stubContext)
        )
        if (Exit.isSuccess(exit)) return exit.value
        throw Cause.squash(exit.cause)
    }
    return {
        repository,
        updates,
        enqueues,
        setNow: (date: Date) => {
            now = date
        },
        service: impl,
        run,
    }
}

describe('NodeLifecycleService preview', () => {
    it('refuses to drain the only node in a single-node fleet', async () => {
        const h = harness({
            servers: [serverRow()],
            engineNodes: [engineNode('swarm-1', 'active', 'manager')],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        expect(preview.allowed).toBe(false)
        expect(preview.refusalReason).toContain('only node')
        expect(preview.confirmToken).toBeNull()
        expect(preview.fleetNodeCount).toBe(1)
    })

    it('refuses a drain that would strand a service with no schedulable replacement', async () => {
        const h = harness({
            engineNodes: [
                engineNode('swarm-1', 'active', 'manager'),
                engineNode('swarm-2', 'pause'),
            ],
            tasks: [task({ id: 't1' }), task({ id: 't2', slot: 2 })],
            services: [
                service({ runningTasks: 2, desiredTasks: 2, replicas: 2 }),
            ],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        expect(preview.allowed).toBe(false)
        expect(preview.refusalReason).toContain('strand')
        expect(preview.strandedServices.map((s) => s.serviceName)).toEqual([
            'api',
        ])
    })

    it('allows a drain with replacement capacity and persists only the token hash', async () => {
        const h = harness({
            tasks: [task()],
            services: [service()],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        expect(preview.allowed).toBe(true)
        expect(preview.willEvict).toBe(true)
        expect(preview.affectedServices).toEqual([
            expect.objectContaining({
                serviceName: 'api',
                replicasOnNode: 1,
                totalRunningTasks: 3,
            }),
        ])
        expect(preview.replacementCapacity).toEqual([
            expect.objectContaining({
                nodeId: 'node-2',
                cpuHeadroomMillicores: 4000,
                memoryHeadroomMb: 8192,
            }),
        ])
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        const row = h.repository.drainStates.get('node-1')
        if (row === undefined) throw new Error('expected a persisted preview')
        expect(row.pendingTokenHash).not.toBe(token)
        expect(row.pendingTokenHash).toBe(
            createHash('sha256').update(token).digest('hex')
        )
        expect(row.previewSnapshot).toMatchObject({ confirmToken: null })
    })

    it('says placement is unknown instead of empty when the engine is not a manager', async () => {
        const h = harness({ controlAvailable: false })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        expect(preview.allowed).toBe(false)
        expect(preview.affectedServices).toBeNull()
        expect(preview.affectedServicesUnavailableReason).toContain('manager')
    })

    it('allows pausing the only node but states that no node can accept new work', async () => {
        const h = harness({
            servers: [serverRow()],
            engineNodes: [engineNode('swarm-1', 'active', 'manager')],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'pause',
            })
        )
        expect(preview.allowed).toBe(true)
        expect(preview.summary).toContain('only node')
        expect(preview.summary).toContain('no node can accept new workloads')
    })
})

describe('NodeLifecycleService apply', () => {
    it('applies a drained node: engine first, then the consumed token and audit event', async () => {
        const h = harness({ tasks: [task()], services: [service()] })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        const result = await h.run(
            h.service.applyNodeLifecycle('user-9', {
                nodeId: 'node-1',
                action: 'drain',
                confirmToken: token,
            })
        )
        expect(result).toMatchObject({
            state: 'draining',
            previousState: 'active',
            actorUserId: 'user-9',
        })
        expect(h.updates).toEqual([
            { nodeId: 'swarm-1', availability: 'drain' },
        ])
        const row = h.repository.drainStates.get('node-1')
        if (row === undefined) throw new Error('expected a drain row')
        expect(row.state).toBe('draining')
        expect(row.lastActorUserId).toBe('user-9')
        expect(row.pendingTokenConsumedAt).not.toBeNull()
        expect(h.enqueues.map((entry) => entry.topic)).toEqual([
            'node.lifecycle.applied',
        ])
    })

    it('refuses a token that does not match the pending preview', async () => {
        const h = harness({ tasks: [task()], services: [service()] })
        await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        await expect(
            h.run(
                h.service.applyNodeLifecycle('user-9', {
                    nodeId: 'node-1',
                    action: 'drain',
                    confirmToken: 'forged-token',
                })
            )
        ).rejects.toBeInstanceOf(FleetInvalid)
        await expect(
            h.run(
                h.service.applyNodeLifecycle('user-9', {
                    nodeId: 'node-1',
                    action: 'drain',
                    confirmToken: 'forged-token',
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining('does not match'),
        })
        expect(h.updates).toEqual([])
    })

    it('refuses an expired token', async () => {
        const h = harness({ tasks: [task()], services: [service()] })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        h.setNow(iso('2026-12-13T10:11:00.000Z'))
        await expect(
            h.run(
                h.service.applyNodeLifecycle('user-9', {
                    nodeId: 'node-1',
                    action: 'drain',
                    confirmToken: token,
                })
            )
        ).rejects.toMatchObject({ reason: expect.stringContaining('expired') })
        expect(h.updates).toEqual([])
    })

    it('refuses a consumed token on the second apply', async () => {
        const h = harness({ tasks: [task()], services: [service()] })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        await h.run(
            h.service.applyNodeLifecycle('user-9', {
                nodeId: 'node-1',
                action: 'drain',
                confirmToken: token,
            })
        )
        await expect(
            h.run(
                h.service.applyNodeLifecycle('user-9', {
                    nodeId: 'node-1',
                    action: 'drain',
                    confirmToken: token,
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining('already applied'),
        })
        expect(h.updates).toHaveLength(1)
    })

    it('pauses without evicting: preview says so and the engine keeps the tasks', async () => {
        const h = harness({ tasks: [task()], services: [service()] })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'pause',
            })
        )
        expect(preview.allowed).toBe(true)
        expect(preview.willEvict).toBe(false)
        expect(preview.affectedServices).toHaveLength(1)
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        const result = await h.run(
            h.service.applyNodeLifecycle('user-9', {
                nodeId: 'node-1',
                action: 'pause',
                confirmToken: token,
            })
        )
        expect(result.state).toBe('paused')
        expect(h.updates).toEqual([
            { nodeId: 'swarm-1', availability: 'pause' },
        ])
    })

    it('activates a paused node back to service', async () => {
        const h = harness({
            engineNodes: [
                engineNode('swarm-1', 'pause', 'manager'),
                engineNode('swarm-2', 'active'),
            ],
            seedStates: [drainRow({ state: 'paused', lastAction: 'pause' })],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'activate',
            })
        )
        expect(preview.allowed).toBe(true)
        expect(preview.currentState).toBe('paused')
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        const result = await h.run(
            h.service.applyNodeLifecycle('user-9', {
                nodeId: 'node-1',
                action: 'activate',
                confirmToken: token,
            })
        )
        expect(result).toMatchObject({
            state: 'active',
            previousState: 'paused',
        })
        expect(h.updates).toEqual([
            { nodeId: 'swarm-1', availability: 'active' },
        ])
        const row = h.repository.drainStates.get('node-1')
        if (row === undefined) throw new Error('expected a drain row')
        expect(row.state).toBe('active')
        expect(row.previousState).toBe('paused')
    })

    it('activates a draining node back to service', async () => {
        const h = harness({
            engineNodes: [
                engineNode('swarm-1', 'drain', 'manager'),
                engineNode('swarm-2', 'active'),
            ],
            seedStates: [drainRow({ state: 'draining', lastAction: 'drain' })],
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'activate',
            })
        )
        expect(preview.currentState).toBe('draining')
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        const result = await h.run(
            h.service.applyNodeLifecycle('user-9', {
                nodeId: 'node-1',
                action: 'activate',
                confirmToken: token,
            })
        )
        expect(result).toMatchObject({
            state: 'active',
            previousState: 'draining',
        })
    })

    it('does not mark anything applied when the engine refuses the update', async () => {
        const h = harness({
            tasks: [task()],
            services: [service()],
            failUpdate: true,
        })
        const preview = await h.run(
            h.service.previewNodeLifecycle({
                nodeId: 'node-1',
                action: 'drain',
            })
        )
        const token = preview.confirmToken
        if (token === null) throw new Error('expected a confirm token')
        await expect(
            h.run(
                h.service.applyNodeLifecycle('user-9', {
                    nodeId: 'node-1',
                    action: 'drain',
                    confirmToken: token,
                })
            )
        ).rejects.toBeInstanceOf(FleetUpstreamFailed)
        const row = h.repository.drainStates.get('node-1')
        if (row === undefined) throw new Error('expected a drain row')
        expect(row.state).toBe('active')
        expect(row.pendingTokenConsumedAt).toBeNull()
        expect(h.enqueues).toEqual([])
    })
})
