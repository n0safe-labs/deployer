import { Cause, Context, Effect, Exit } from 'effect'
import { describe, expect, it, vi, beforeEach } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'
import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { ClusterSnapshot } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'
import {
    SwarmCluster,
    SwarmParticipation,
    SwarmParticipationDefaultsService,
} from '@deployer/swarm'

import { FleetInvalid } from '../../../../core/fleet.errors'
import {
    IngressDnsPort,
    MeshMemberRevokePort,
    NodeEventPort,
    NodeInventoryPort,
    NodeNetworkConfigPort,
    SwarmClusterPort,
    SwarmFleetPort,
    SwarmParticipationPort,
} from '../../cluster.ports'

import {
    FleetHistoryRepository,
    type NewServiceOperation,
} from '../../repositories/fleet-history.repository'

import { ClusterService, type ClusterServiceShape } from './cluster.service'

/**
 * The collaborators the cluster ports leak — the engine behind the swarm shapes and the participation
 * service's own collaborators. `ClusterServiceShape` names them per method; this is what remains once
 * the ports themselves are provided.
 */
type ClusterCollaboratorRequirements = Exclude<
    RequirementsOf<ClusterServiceShape>,
    | SwarmClusterPort
    | SwarmFleetPort
    | SwarmParticipationPort
    | NodeInventoryPort
    | MeshMemberRevokePort
    | NodeNetworkConfigPort
    | IngressDnsPort
    | NodeEventPort
>

/**
 * The one engine collaborator some tests reach. The context holds this object, so a test can give it
 * the member under test without rebuilding the module-level context.
 */
const engineStub: Record<string, unknown> = {}

const recordedOperations: NewServiceOperation[] = []
const historyRepo = {
    recordTaskObservations: vi.fn(() => Effect.succeed(0)),
    listTaskHistory: vi.fn(() =>
        Effect.succeed({ items: [], total: 0, limit: 50, offset: 0 })
    ),
    recordServiceOperation: vi.fn((input: NewServiceOperation) =>
        Effect.sync(() => {
            recordedOperations.push(input)
        })
    ),
    listServiceOperations: vi.fn(() =>
        Effect.succeed({ items: [], total: 0, limit: 50, offset: 0 })
    ),
}

/**
 * Inert collaborators for the requirements the ports propagate.
 *
 * `SwarmCluster`/`SwarmParticipation` are reached only through the substituted PORTS, so a bare
 * object is enough; the engine is never touched by any behaviour under test.
 */
const stubContext: Context.Context<ClusterCollaboratorRequirements> =
    Context.make(DockerEngine, engineStub as never).pipe(
        Context.add(SwarmCluster, {} as never),
        Context.add(SwarmParticipation, {} as never),
        Context.add(SwarmParticipationDefaultsService, {} as never),
        Context.add(ClusterNodeRepository, {} as never),
        Context.add(NodeConfigRepository, {} as never),
        Context.add(FleetHistoryRepository, historyRepo as never),
        Context.add(DatabasePort, {} as never)
    )

/**
 * Run an Effect and reject with the ORIGINAL failure, so `rejects` assertions read the real error.
 *
 * The service's methods propagate the swarm shapes' collaborators (`ClusterCollaboratorRequirements`),
 * because the ports expose the packages' own shapes. The behaviour under test never reaches them — the
 * ports are substituted above — so inert stubs are supplied here rather than in every assertion.
 */
async function run<A, E>(
    effect: Effect.Effect<A, E, ClusterCollaboratorRequirements>
): Promise<A> {
    const exit = await Effect.runPromiseExit(
        Effect.provideContext(effect, stubContext)
    )
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const snapshot: ClusterSnapshot = {
    clusterId: 'c1',
    clusterName: null,
    localNodeState: 'active',
    controlAvailable: true,
    nodeCount: 2,
    managerCount: 1,
    localNode: {
        nodeId: 'n1',
        hostname: 'h1',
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
        nodeId: 'n1',
        term: 1,
        electedAt: '2026-09-04T00:00:00Z',
        heartbeatAt: '2026-09-04T00:00:00Z',
        reason: 'raft_leader',
    },
    membership: {
        nodeId: 'n1',
        state: 'active',
        joinedAt: '2026-09-04T00:00:00Z',
    },
}

const inventoryRow = {
    nodeId: 'n1',
    hostname: 'h1',
    swarmRole: 'manager',
    platformRole: 'both',
    isLeader: true,
    isIngress: false,
    availability: 'active',
    nanoCpus: 4_000_000_000,
    memoryBytes: 8_589_934_592,
    labels: {},
    state: 'active',
    lastSeenAt: '2026-09-04T00:00:00Z',
    updatedAt: '2026-09-04T00:00:00Z',
}

describe('ClusterService', () => {
    let service: ReturnType<
        typeof provideTo<ClusterServiceShape, ClusterCollaboratorRequirements>
    >
    let swarm: {
        getLocalClusterSnapshot: ReturnType<typeof vi.fn>
        listSwarmNodes: ReturnType<typeof vi.fn>
        inspectSwarmNode: ReturnType<typeof vi.fn>
        updateSwarmNodeLabels: ReturnType<typeof vi.fn>
        updateSwarmNodeAvailability: ReturnType<typeof vi.fn>
        updateSwarmNodeRole: ReturnType<typeof vi.fn>
        removeSwarmNode: ReturnType<typeof vi.fn>
        leaveSwarm: ReturnType<typeof vi.fn>
        scaleSwarmService: ReturnType<typeof vi.fn>
        removeSwarmService: ReturnType<typeof vi.fn>
        rollbackSwarmService: ReturnType<typeof vi.fn>
        inspectSwarmService: ReturnType<typeof vi.fn>
    }
    let fleet: {
        listServices: ReturnType<typeof vi.fn>
        listTasks: ReturnType<typeof vi.fn>
        getNodeResources: ReturnType<typeof vi.fn>
    }
    let inventoryRepo: {
        list: ReturnType<typeof vi.fn>
        upsertAllFromEngine: ReturnType<typeof vi.fn>
        upsertFromEngine: ReturnType<typeof vi.fn>
        deleteByNodeId: ReturnType<typeof vi.fn>
    }
    let participation: {
        view: ReturnType<typeof vi.fn>
        applyConfig: ReturnType<typeof vi.fn>
    }
    let mesh: { revokeMeshMember: ReturnType<typeof vi.fn> }
    let networkConfig: { deleteByNodeId: ReturnType<typeof vi.fn> }
    let nodeEvents: { enqueue: ReturnType<typeof vi.fn> }
    let dns: { reconcileDns: ReturnType<typeof vi.fn> }
    /**
     * The ENGINE's label map, mutated by `updateSwarmNodeLabels` exactly like
     * the daemon replaces `NodeSpec.Labels`. Tests assert against the ENGINE
     * state, so a response that merely echoes the request cannot pass.
     */
    let engineLabels: Record<string, string>
    let engineUpdateApplies: boolean
    let engineAvailability: 'active' | 'pause' | 'drain'
    /** The service the engine reports, mutated by scale/rollback exactly like the daemon. */
    let engineService: {
        version: number
        replicas: number
        global: boolean
    }

    beforeEach(() => {
        recordedOperations.length = 0
        engineLabels = {}
        engineUpdateApplies = true
        engineAvailability = 'active'
        engineService = { version: 1, replicas: 1, global: false }
        swarm = {
            getLocalClusterSnapshot: vi
                .fn()
                .mockReturnValue(Effect.succeed(snapshot)),
            listSwarmNodes: vi.fn().mockReturnValue(Effect.succeed([])),
            inspectSwarmNode: vi.fn().mockImplementation(() =>
                Effect.succeed({
                    ID: 'n1',
                    Version: { Index: 4 },
                    // NodeSpec.Labels is the authoritative map: the engine REPLACES it.
                    Spec: {
                        Name: 'n1',
                        Labels: { ...engineLabels },
                        Role: 'manager',
                        Availability: engineAvailability,
                    },
                    Description: {
                        Hostname: 'h1',
                        Resources: {
                            NanoCPUs: 4_000_000_000,
                            MemoryBytes: 8_589_934_592,
                        },
                    },
                    // The engine always reports a node's state, and the service reads it without a fallback.
                    Status: { State: 'ready' },
                    ManagerStatus: { Leader: true, Reachability: 'reachable' },
                })
            ),
            updateSwarmNodeLabels: vi
                .fn()
                .mockImplementation(
                    (
                        _id: string,
                        _version: number,
                        labels: Record<string, string>
                    ) => {
                        if (engineUpdateApplies) engineLabels = { ...labels }
                        return Effect.void
                    }
                ),
            updateSwarmNodeAvailability: vi
                .fn()
                .mockImplementation(
                    (
                        _id: string,
                        availability: 'active' | 'pause' | 'drain'
                    ) => {
                        engineAvailability = availability
                        return Effect.void
                    }
                ),
            updateSwarmNodeRole: vi.fn().mockReturnValue(Effect.void),
            removeSwarmNode: vi.fn().mockReturnValue(Effect.void),
            leaveSwarm: vi.fn().mockReturnValue(Effect.void),
            scaleSwarmService: vi
                .fn()
                .mockImplementation((_id: string, replicas: number) => {
                    engineService.replicas = replicas
                    return Effect.void
                }),
            removeSwarmService: vi.fn().mockReturnValue(Effect.void),
            rollbackSwarmService: vi.fn().mockImplementation(() => {
                engineService.version += 1
                return Effect.void
            }),
            inspectSwarmService: vi.fn().mockImplementation(() =>
                Effect.succeed({
                    ID: 'svc',
                    Version: { Index: engineService.version },
                    Spec: {
                        Name: 'svc',
                        Labels: {},
                        Mode: engineService.global
                            ? { Global: {} }
                            : {
                                  Replicated: {
                                      Replicas: engineService.replicas,
                                  },
                              },
                    },
                })
            ),
        }
        fleet = {
            listServices: vi.fn().mockReturnValue(Effect.succeed([])),
            listTasks: vi.fn().mockReturnValue(Effect.succeed([])),
            getNodeResources: vi.fn().mockReturnValue(
                Effect.succeed({
                    nodeId: 'n1',
                    services: [],
                    tasks: [],
                })
            ),
        }
        inventoryRepo = {
            list: vi.fn().mockReturnValue(Effect.succeed([inventoryRow])),
            upsertAllFromEngine: vi.fn().mockReturnValue(Effect.succeed(1)),
            upsertFromEngine: vi
                .fn()
                .mockImplementation((row) =>
                    Effect.succeed({ nodeId: row.nodeId })
                ),
            deleteByNodeId: vi.fn().mockReturnValue(Effect.succeed(1)),
        }
        participation = {
            view: vi.fn().mockReturnValue(Effect.succeed({})),
            applyConfig: vi.fn().mockReturnValue(Effect.succeed({})),
        }
        mesh = { revokeMeshMember: vi.fn().mockReturnValue(Effect.void) }
        networkConfig = {
            deleteByNodeId: vi.fn().mockReturnValue(Effect.succeed(1)),
        }
        nodeEvents = { enqueue: vi.fn().mockReturnValue(Effect.void) }
        dns = {
            reconcileDns: vi.fn().mockReturnValue(Effect.succeed([])),
        }
        service = provideTo<
            ClusterServiceShape,
            ClusterCollaboratorRequirements
        >(new ClusterService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(SwarmClusterPort, swarm as never),
                Effect.provideService(SwarmFleetPort, fleet as never),
                Effect.provideService(
                    SwarmParticipationPort,
                    participation as never
                ),
                Effect.provideService(
                    NodeInventoryPort,
                    inventoryRepo as never
                ),
                Effect.provideService(MeshMemberRevokePort, mesh as never),
                Effect.provideService(
                    NodeNetworkConfigPort,
                    networkConfig as never
                ),
                Effect.provideService(IngressDnsPort, dns as never),
                Effect.provideService(NodeEventPort, nodeEvents as never)
            )
        )
    })

    it('getSnapshot delegates to the swarm cluster service', async () => {
        await expect(run(service.getSnapshot())).resolves.toEqual(snapshot)
    })

    it('listNodes maps inventory rows into contract rows', async () => {
        const nodes = await run(service.listNodes(false))
        expect(nodes).toHaveLength(1)
        expect(nodes[0]).toMatchObject({
            nodeId: 'n1',
            hostname: 'h1',
            swarmRole: 'manager',
            isMaster: true,
            isIngress: false,
            state: 'active',
            capacity: { nanoCpus: 4_000_000_000, memoryBytes: 8_589_934_592 },
        })
    })

    it('listNodes falls back to a live sweep when the table is empty', async () => {
        inventoryRepo.list
            .mockReturnValueOnce(Effect.succeed([]))
            .mockReturnValue(Effect.succeed([inventoryRow]))
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                {
                    ID: 'n1',
                    Version: { Index: 1 },
                    Spec: {
                        Name: 'n1',
                        Labels: {},
                        Role: 'worker',
                        Availability: 'active',
                    },
                    Description: { Hostname: 'h1' },
                    ManagerStatus: null,
                },
            ])
        )

        const nodes = await run(service.listNodes(true))

        expect(inventoryRepo.upsertAllFromEngine).toHaveBeenCalledTimes(1)
        expect(nodes).toHaveLength(1)
    })

    it('does not attempt the manager-only sweep from a worker', async () => {
        // `docker node ls` is refused on a worker: sweeping there logged a warning on every
        // read and could never fill the inventory. A worker's honest answer is "no engine view".
        inventoryRepo.list.mockReturnValue(Effect.succeed([]))
        swarm.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({ ...snapshot, controlAvailable: false })
        )

        await expect(run(service.listNodes(false))).resolves.toEqual([])

        expect(swarm.listSwarmNodes).not.toHaveBeenCalled()
        expect(inventoryRepo.upsertAllFromEngine).not.toHaveBeenCalled()
    })

    it('getMaster reports the Raft leader the engine names', async () => {
        const master = await run(service.getMaster())
        expect(master).toMatchObject({
            nodeId: 'n1',
            term: 1,
            reason: 'raft_leader',
            state: 'healthy',
        })
    })

    it('getMaster returns null when no cluster is active', async () => {
        swarm.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({
                ...snapshot,
                localNodeState: 'inactive',
                master: null,
            })
        )
        await expect(run(service.getMaster())).resolves.toBeNull()
    })

    it('updateNodeLabels applies ingress + role and persists', async () => {
        const result = await run(
            service.updateNodeLabels('n1', {
                ingress: true,
                platformRole: 'control',
            })
        )

        expect(swarm.updateSwarmNodeLabels).toHaveBeenCalledWith(
            'n1',
            4,
            expect.objectContaining({ 'deployer.ingress': 'true' })
        )
        expect(inventoryRepo.upsertFromEngine).toHaveBeenCalledWith(
            expect.objectContaining({
                nodeId: 'n1',
                platformRole: 'control',
                isIngress: true,
            })
        )
        expect(result.platformRole).toBe('control')
        expect(result.isIngress).toBe(true)
    })

    it('updateNodeLabels removes the ingress label when set to false', async () => {
        await run(service.updateNodeLabels('n1', { ingress: false }))

        expect(swarm.updateSwarmNodeLabels).toHaveBeenCalledWith(
            'n1',
            4,
            expect.not.objectContaining({ 'deployer.ingress': 'true' })
        )
    })

    it("updateNodeLabels reverts a node to the 'both' role by DROPPING the role label", async () => {
        await run(service.updateNodeLabels('n1', { platformRole: 'control' }))
        expect(engineLabels).toEqual({ 'deployer.node.role': 'control' })

        const reverted = await run(
            service.updateNodeLabels('n1', { platformRole: 'both' })
        )

        // The regression: the requested map must be the COMPLETE desired map —
        // re-merging the engine's existing labels resurrected the role key, so
        // "both" was unreachable and the next sweep read the old role back.
        expect(engineLabels).toEqual({})
        expect(reverted.platformRole).toBe('both')
        expect(inventoryRepo.upsertFromEngine).toHaveBeenLastCalledWith(
            expect.objectContaining({ platformRole: 'both', labels: {} })
        )
    })

    it("updateNodeLabels reports the ENGINE's state, not the requested one", async () => {
        // The engine rejects/does not apply the write (e.g. a read-only node).
        engineUpdateApplies = false

        const result = await run(
            service.updateNodeLabels('n1', {
                platformRole: 'control',
                ingress: true,
            })
        )

        // Honest failure: the response must NOT claim the role was applied, and
        // the inventory cache must not be poisoned with the requested values.
        expect(result.platformRole).toBe('both')
        expect(result.isIngress).toBe(false)
        expect(inventoryRepo.upsertFromEngine).toHaveBeenCalledWith(
            expect.objectContaining({ platformRole: 'both', isIngress: false })
        )
    })

    it('drain sets the engine availability and answers from the engine', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('n2', 'manager'),
            ])
        )

        const node = await run(service.setNodeAvailability('n1', 'drain'))

        expect(swarm.updateSwarmNodeAvailability).toHaveBeenCalledWith(
            'n1',
            'drain'
        )
        expect(node.availability).toBe('drain')
    })

    it('refuses to demote the only manager', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([engineNode('n1', 'manager')])
        )

        await expect(
            run(service.setNodeRole('n1', 'worker'))
        ).rejects.toMatchObject({ _tag: 'SwarmInvalid' })
        expect(swarm.updateSwarmNodeRole).not.toHaveBeenCalled()
    })

    it('refuses node operations when the local engine is not a manager', async () => {
        swarm.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({ ...snapshot, controlAvailable: false })
        )

        await expect(
            run(service.setNodeAvailability('n1', 'drain'))
        ).rejects.toMatchObject({ _tag: 'SwarmInvalid' })
    })

    it('removes a worker by draining then removing it', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('w1', 'worker'),
            ])
        )

        await expect(
            run(service.removeNode('w1', false))
        ).resolves.toMatchObject({
            nodeId: 'w1',
            removed: true,
            stages: expect.arrayContaining([
                { step: 'drain', status: 'done', detail: null },
                { step: 'node-remove', status: 'done', detail: null },
            ]),
        })
        expect(swarm.updateSwarmNodeAvailability).toHaveBeenCalledWith(
            'w1',
            'drain'
        )
        expect(swarm.updateSwarmNodeRole).not.toHaveBeenCalled()
        expect(swarm.removeSwarmNode).toHaveBeenCalledWith('w1', false)
    })

    it('drains and demotes a manager before removing it', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('n2', 'manager'),
                engineNode('n3', 'manager'),
            ])
        )

        await run(service.removeNode('n1', true))

        expect(swarm.updateSwarmNodeAvailability).toHaveBeenCalledWith(
            'n1',
            'drain'
        )
        expect(swarm.updateSwarmNodeRole).toHaveBeenCalledWith('n1', 'worker')
        expect(swarm.removeSwarmNode).toHaveBeenCalledWith('n1', true)
    })

    it('treats an absent node as already removed', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([engineNode('n1', 'manager')])
        )

        await expect(
            run(service.removeNode('gone', true))
        ).resolves.toMatchObject({
            nodeId: 'gone',
            removed: true,
            stages: expect.arrayContaining([
                {
                    step: 'drain',
                    status: 'skipped',
                    detail: 'node is not in the swarm',
                },
                {
                    step: 'node-remove',
                    status: 'skipped',
                    detail: 'already absent',
                },
            ]),
        })
        expect(swarm.removeSwarmNode).not.toHaveBeenCalled()
        // The cleanup still runs: a resumed removal finishes what an earlier run left behind.
        expect(mesh.revokeMeshMember).toHaveBeenCalledWith(
            'gone',
            'node removed from the cluster'
        )
        expect(networkConfig.deleteByNodeId).toHaveBeenCalledWith('gone')
    })

    it('reports a cleanup failure instead of failing the removal', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('w1', 'worker'),
            ])
        )
        mesh.revokeMeshMember.mockReturnValue(
            Effect.fail(new Error('the node door did not answer'))
        )

        const result = await run(service.removeNode('w1', false))

        expect(result.removed).toBe(true)
        expect(result.stages).toContainEqual({
            step: 'mesh-revoke',
            status: 'failed',
            detail: 'the node door did not answer',
        })
        expect(swarm.removeSwarmNode).toHaveBeenCalledWith('w1', false)
    })

    it('re-plans lane DNS after the removed node address row is gone (NET-062)', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('w1', 'worker'),
            ])
        )

        const result = await run(service.removeNode('w1', false))

        expect(result.stages).toContainEqual({
            step: 'dns-records',
            status: 'done',
            detail: null,
        })
        expect(dns.reconcileDns).toHaveBeenCalledTimes(1)
        expect(networkConfig.deleteByNodeId).toHaveBeenCalledWith('w1')
        expect(result.stages).toContainEqual({
            step: 'secrets',
            status: 'done',
            detail: 'swarm credential rotated; local secret settings dropped',
        })
        expect(result.stages).toContainEqual({
            step: 'agent-teardown',
            status: 'done',
            detail: expect.stringContaining('replicated block'),
        })
    })

    it('reports a DNS provider error on the checklist without failing the removal', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([
                engineNode('n1', 'manager'),
                engineNode('w1', 'worker'),
            ])
        )
        dns.reconcileDns.mockReturnValue(
            Effect.succeed([
                {
                    lane: 'public',
                    name: '*.apps.example.com',
                    type: 'A',
                    contents: ['203.0.113.1'],
                    status: 'error',
                    detail: 'Cloudflare refused the change',
                },
            ])
        )

        const result = await run(service.removeNode('w1', false))

        expect(result.removed).toBe(true)
        expect(result.stages).toContainEqual({
            step: 'dns-records',
            status: 'failed',
            detail: '*.apps.example.com: Cloudflare refused the change',
        })
        // The rest of the saga still ran: the node is out of the swarm and out of the tables.
        expect(result.stages).toContainEqual({
            step: 'node-remove',
            status: 'done',
            detail: null,
        })
        expect(result.stages).toContainEqual({
            step: 'network-config',
            status: 'done',
            detail: null,
        })
    })

    it('a re-run after a partial cleanup is idempotent and says so', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([engineNode('n1', 'manager')])
        )
        mesh.revokeMeshMember.mockReturnValue(
            Effect.fail(new Error('No mesh member w1'))
        )
        networkConfig.deleteByNodeId.mockReturnValue(Effect.succeed(0))
        inventoryRepo.deleteByNodeId.mockReturnValue(Effect.succeed(0))

        const result = await run(service.removeNode('w1', false))
        const second = await run(service.removeNode('w1', false))

        for (const outcome of [result, second]) {
            expect(outcome.removed).toBe(true)
            expect(outcome.stages).toContainEqual({
                step: 'mesh-revoke',
                status: 'skipped',
                detail: 'already absent from the mesh',
            })
            expect(outcome.stages).toContainEqual({
                step: 'network-config',
                status: 'skipped',
                detail: 'no network config row',
            })
            expect(outcome.stages).toContainEqual({
                step: 'inventory',
                status: 'skipped',
                detail: 'no inventory row',
            })
            expect(outcome.stages).toContainEqual({
                step: 'dns-records',
                status: 'done',
                detail: null,
            })
            // Nothing was revoked on this run, so nothing is claimed to have been rotated or torn down.
            expect(outcome.stages).toContainEqual({
                step: 'secrets',
                status: 'skipped',
                detail: 'no revocation ran, so no credential was rotated',
            })
        }
    })

    it('treats a mesh member the agent already forgot as done on a re-run', async () => {
        swarm.listSwarmNodes.mockReturnValue(
            Effect.succeed([engineNode('n1', 'manager')])
        )
        mesh.revokeMeshMember.mockReturnValue(
            Effect.fail(new Error('No mesh member w1'))
        )

        const result = await run(service.removeNode('w1', false))

        expect(result.stages).toContainEqual({
            step: 'mesh-revoke',
            status: 'skipped',
            detail: 'already absent from the mesh',
        })
        expect(nodeEvents.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({ topic: 'node.removed' })
        )
    })

    it('leaving an inactive engine is a no-op', async () => {
        swarm.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({ ...snapshot, localNodeState: 'inactive' })
        )

        await expect(run(service.leaveSwarm(false))).resolves.toEqual({
            left: true,
        })
        expect(swarm.leaveSwarm).not.toHaveBeenCalled()
    })

    it('scale/remove/rollback delegate to the engine wrappers', async () => {
        await expect(run(service.scaleService('svc', 3))).resolves.toEqual({
            serviceId: 'svc',
            replicas: 3,
        })
        await expect(run(service.removeService('svc'))).resolves.toEqual({
            serviceId: 'svc',
            removed: true,
        })
        await expect(run(service.rollbackService('svc'))).resolves.toEqual({
            serviceId: 'svc',
            rolledBack: true,
        })

        expect(swarm.scaleSwarmService).toHaveBeenCalledWith('svc', 3)
        expect(swarm.removeSwarmService).toHaveBeenCalledWith('svc')
        expect(swarm.rollbackSwarmService).toHaveBeenCalledWith('svc')
        expect(recordedOperations).toEqual([
            expect.objectContaining({
                serviceId: 'svc',
                serviceName: 'svc',
                action: 'scale',
                source: 'fleet.cluster',
                detail: { replicas: 3 },
            }),
            expect.objectContaining({
                serviceId: 'svc',
                serviceName: 'svc',
                action: 'remove',
                source: 'fleet.cluster',
                detail: null,
            }),
            expect.objectContaining({
                serviceId: 'svc',
                serviceName: 'svc',
                action: 'rollback',
                source: 'fleet.cluster',
                detail: { rolledBack: true },
            }),
        ])
    })

    it('forceUpdateService bumps TaskTemplate.ForceUpdate and records provenance', async () => {
        let forceUpdate = 4
        const inspect = vi.fn(() =>
            Effect.succeed({
                ID: 'svc',
                Version: { Index: 2 },
                Spec: {
                    Name: 'api',
                    Labels: {},
                    Mode: { Replicated: { Replicas: 1 } },
                    TaskTemplate: {
                        ForceUpdate: forceUpdate,
                        ContainerSpec: { Image: 'api:1' },
                    },
                },
            })
        )
        const update = vi.fn(
            (
                _id: string,
                _version: number,
                spec: { TaskTemplate?: { ForceUpdate?: number } }
            ) => {
                forceUpdate = spec.TaskTemplate?.ForceUpdate ?? forceUpdate
                return Effect.void
            }
        )
        engineStub.swarmServices = { inspect, update }

        await expect(run(service.forceUpdateService('svc'))).resolves.toEqual({
            serviceId: 'svc',
            forceUpdate: 5,
        })

        expect(inspect).toHaveBeenCalledWith('svc')
        expect(update).toHaveBeenCalledWith(
            'svc',
            2,
            expect.objectContaining({
                TaskTemplate: expect.objectContaining({ ForceUpdate: 5 }),
            })
        )
        expect(recordedOperations).toContainEqual(
            expect.objectContaining({
                serviceId: 'svc',
                serviceName: 'api',
                action: 'force-update',
                source: 'fleet.cluster',
                detail: { forceUpdate: 5 },
            })
        )
    })

    it('forceUpdateService refuses a service without TaskTemplate', async () => {
        engineStub.swarmServices = {
            inspect: vi.fn(() =>
                Effect.succeed({
                    ID: 'svc',
                    Version: { Index: 2 },
                    Spec: { Name: 'api', Labels: {} },
                })
            ),
            update: vi.fn(() => Effect.void),
        }

        await expect(
            run(service.forceUpdateService('svc'))
        ).rejects.toMatchObject({ _tag: 'SwarmInvalid' })
        expect(recordedOperations).toEqual([])
    })

    it('listTaskHistory maps rows to ISO timestamps and normalizes eventKind', async () => {
        historyRepo.listTaskHistory.mockReturnValueOnce(
            Effect.succeed({
                items: [
                    {
                        id: 'h1',
                        fingerprint: 'fp',
                        taskId: 't1',
                        serviceId: 'svc',
                        serviceName: 'api',
                        nodeId: 'n1',
                        slot: 1,
                        state: 'running',
                        desiredState: 'running',
                        previousState: null,
                        eventKind: 'unexpected',
                        error: null,
                        image: null,
                        containerId: null,
                        occurredAt: new Date('2026-12-15T10:00:00.000Z'),
                        observedAt: new Date('2026-12-15T10:00:01.000Z'),
                        createdAt: new Date('2026-12-15T10:00:01.000Z'),
                    },
                ],
                total: 1,
                limit: 50,
                offset: 0,
            }) as never
        )

        const page = await run(service.listTaskHistory({}))

        expect(page.total).toBe(1)
        expect(page.items[0]).toMatchObject({
            id: 'h1',
            eventKind: 'observed',
            occurredAt: '2026-12-15T10:00:00.000Z',
            observedAt: '2026-12-15T10:00:01.000Z',
        })
    })

    it('refuses to scale a GLOBAL service instead of rewriting it as replicated', async () => {
        engineService.global = true

        await expect(run(service.scaleService('svc', 3))).rejects.toMatchObject(
            { _tag: 'SwarmInvalid' }
        )
        expect(swarm.scaleSwarmService).not.toHaveBeenCalled()
    })

    it('pruneImages reports what the engine freed', async () => {
        engineStub.images = {
            prune: vi
                .fn()
                .mockReturnValue(
                    Effect.succeed({ reclaimedBytes: 10, deleted: ['old:1'] })
                ),
        }

        await expect(run(service.pruneImages(false))).resolves.toEqual({
            reclaimedBytes: 10,
            deleted: ['old:1'],
        })
    })

    describe('removeVolume — local identity check', () => {
        it('refuses a same-named volume from another node and does not remove', async () => {
            // The mesh merges volume lists from every node, so the operator's `data`
            // row can belong to another node while THIS engine also has a `data`.
            const remove = vi.fn(() => Effect.succeed(undefined))
            engineStub.volumes = {
                list: vi.fn(() =>
                    Effect.succeed([
                        {
                            Name: 'data',
                            CreatedAt: '2026-01-01T00:00:00Z',
                        },
                    ])
                ),
                remove,
            }

            await expect(
                run(
                    service.removeVolume({
                        name: 'data',
                        createdAt: '2026-02-02T00:00:00Z',
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
            expect(remove).not.toHaveBeenCalled()
        })

        it('removes the volume exactly once when the created time matches', async () => {
            const remove = vi.fn(() => Effect.succeed(undefined))
            engineStub.volumes = {
                list: vi.fn(() =>
                    Effect.succeed([
                        {
                            Name: 'data',
                            CreatedAt: '2026-01-01T00:00:00Z',
                        },
                    ])
                ),
                remove,
            }

            await expect(
                run(
                    service.removeVolume({
                        name: 'data',
                        createdAt: '2026-01-01T00:00:00Z',
                    })
                )
            ).resolves.toBeUndefined()
            expect(remove).toHaveBeenCalledTimes(1)
            expect(remove).toHaveBeenCalledWith('data')
        })

        it('refuses an unknown volume name and does not remove', async () => {
            const remove = vi.fn(() => Effect.succeed(undefined))
            engineStub.volumes = {
                list: vi.fn(() => Effect.succeed([])),
                remove,
            }

            await expect(
                run(
                    service.removeVolume({
                        name: 'ghost',
                        createdAt: '2026-01-01T00:00:00Z',
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
            expect(remove).not.toHaveBeenCalled()
        })

        it('matches a created time that differs only in the fractional seconds', async () => {
            const remove = vi.fn(() => Effect.succeed(undefined))
            engineStub.volumes = {
                list: vi.fn(() =>
                    Effect.succeed([
                        {
                            Name: 'data',
                            CreatedAt: '2026-01-01T00:00:00Z',
                        },
                    ])
                ),
                remove,
            }

            await expect(
                run(
                    service.removeVolume({
                        name: 'data',
                        createdAt: '2026-01-01T00:00:00.000Z',
                    })
                )
            ).resolves.toBeUndefined()
            expect(remove).toHaveBeenCalledWith('data')
        })
    })
})

/** An engine node summary with only the fields the service reads. */
function engineNode(id: string, role: 'manager' | 'worker') {
    return {
        ID: id,
        Version: { Index: 1 },
        Spec: {
            Name: id,
            Labels: {},
            Role: role,
            Availability: 'active',
        },
        Description: { Hostname: id },
        Status: { State: 'ready' },
        ManagerStatus:
            role === 'manager'
                ? { Leader: false, Reachability: 'reachable' }
                : null,
    }
}
