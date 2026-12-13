import { Cause, Context, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { DockerEngine, DockerNotFound } from '@deployer/docker'
import type { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { SwarmClusterShape } from '@deployer/swarm'

import {
    FleetConflict,
    FleetInvalid,
    FleetNotFound,
    FleetUpstreamFailed,
} from '../../../../core/fleet.errors'
import { SwarmClusterPort } from '../../../cluster/cluster.ports'
import { FleetDatabasePort } from '../../repositories/fleet.repository'
import {
    applyNodeLabelPatch,
    nodeLabelKeyProblem,
    nodeLabelPatchProblem,
} from './node-label-policy'
import {
    NodeLabelsServiceImpl,
    type NodeLabelsRepositoryShape,
} from './node-labels.service'

/**
 * The label service over a fake registry repository and fake swarm port:
 * the typed refusals, the engine read-back, and the registry copy are this
 * service's own rules, so they are pinned here without a database or an
 * engine. The pure policy is pinned directly below too.
 */

type ServerRow = typeof clusterNodes.$inferSelect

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
        labels: {},
        labelsUpdatedAt: null,
        enrolledAt: iso('2026-12-01T00:00:00.000Z'),
        swarmNodeId: 'swarm-1',
        lastSeenAt: iso('2026-12-13T09:00:00.000Z'),
        createdAt: iso('2026-12-01T00:00:00.000Z'),
        updatedAt: iso('2026-12-13T09:00:00.000Z'),
        ...overrides,
    }
}

class FakeRepository implements NodeLabelsRepositoryShape {
    servers: ServerRow[] = []
    labelWrites: { nodeId: string; labels: Record<string, string> }[] = []
    failLabelWrite = false

    findServerByAnyId(id: string) {
        return Effect.succeed(
            this.servers.find(
                (server) => server.nodeId === id || server.swarmNodeId === id
            ) ?? null
        )
    }

    updateNodeLabels(nodeId: string, labels: Record<string, string>) {
        if (this.failLabelWrite) {
            return Effect.fail(new Error('registry write exploded'))
        }
        return Effect.sync(() => {
            this.labelWrites.push({ nodeId, labels: { ...labels } })
            const row = this.servers.find((server) => server.nodeId === nodeId)
            if (row !== undefined) {
                row.labels = { ...labels }
                row.labelsUpdatedAt = iso('2026-12-13T10:00:00.000Z')
            }
            return row ?? null
        })
    }
}

function engineNode(
    id: string,
    labels: Record<string, string>,
    version: number
): DockerodeNodeSummary {
    return {
        ID: id,
        Version: { Index: version },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: id,
            Labels: { ...labels },
            Role: 'worker',
            Availability: 'active',
        },
        Description: { Hostname: id },
        Status: { State: 'ready' },
        ManagerStatus: null,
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

/** Every requirement the service method can reach; the harness provides all three. */
type Requirements = SwarmClusterPort | DockerEngine | FleetDatabasePort

type Harness = {
    repository: FakeRepository
    updates: {
        nodeId: string
        version: number
        labels: Record<string, string>
    }[]
    service: NodeLabelsServiceImpl
    run: <A, E>(effect: Effect.Effect<A, E, Requirements>) => Promise<A>
}

function harness(
    input: {
        servers?: ServerRow[]
        engineLabels?: Record<string, string>
        engineLabelsAfterWrite?: Record<string, string>
        failInspect?: boolean
        failRegistryWrite?: boolean
    } = {}
): Harness {
    const repository = new FakeRepository()
    repository.servers = input.servers ?? [serverRow()]
    repository.failLabelWrite = input.failRegistryWrite ?? false
    let engineLabels: Record<string, string> = {
        ...(input.engineLabels ?? { zone: 'eu', gpu: 'true' }),
    }
    let version = 7
    const updates: Harness['updates'] = []
    const cluster = fakeCluster({
        inspectSwarmNode: (nodeId: string) =>
            input.failInspect === true
                ? Effect.fail(
                      new DockerNotFound({
                          resource: `swarm node '${nodeId}'`,
                      })
                  )
                : Effect.succeed(engineNode(nodeId, engineLabels, version)),
        updateSwarmNodeLabels: (
            nodeId: string,
            nextVersion: number,
            labels: Record<string, string>
        ) =>
            Effect.sync(() => {
                updates.push({
                    nodeId,
                    version: nextVersion,
                    labels: { ...labels },
                })
                engineLabels =
                    input.engineLabelsAfterWrite === undefined
                        ? { ...labels }
                        : { ...input.engineLabelsAfterWrite }
                version += 1
            }),
    })
    const service = new NodeLabelsServiceImpl(repository)
    // The engine and database stubs are inert and never yielded: the fake
    // port answers without the engine and the fake repository without the
    // database.
    const stubContext: Context.Context<Requirements> = Context.make(
        SwarmClusterPort,
        cluster
    ).pipe(
        Context.add(DockerEngine, {} as never),
        Context.add(FleetDatabasePort, {} as never)
    )
    const run = async <A, E>(
        effect: Effect.Effect<A, E, Requirements>
    ): Promise<A> => {
        const exit = await Effect.runPromiseExit(
            Effect.provideContext(effect, stubContext)
        )
        if (Exit.isSuccess(exit)) return exit.value
        throw Cause.squash(exit.cause)
    }
    return { repository, updates, service, run }
}

describe('nodeLabelKeyProblem', () => {
    it('accepts DNS-ish lowercase keys', () => {
        expect(nodeLabelKeyProblem('zone')).toBeNull()
        expect(nodeLabelKeyProblem('deployer.region')).toBeNull()
        expect(nodeLabelKeyProblem('rack-7.eu')).toBeNull()
        expect(nodeLabelKeyProblem('a'.repeat(63))).toBeNull()
    })

    it('refuses empty, uppercase, underscored and edge-punctuated keys', () => {
        for (const key of [
            '',
            'Zone',
            'my_key',
            '-zone',
            'zone-',
            'zone.',
            '.zone',
            'a..b',
            'a.-b',
        ]) {
            expect(nodeLabelKeyProblem(key)).not.toBeNull()
        }
    })

    it('refuses a segment over 63 and a whole key over 253', () => {
        expect(nodeLabelKeyProblem('a'.repeat(64))).toContain('63')
        expect(
            nodeLabelKeyProblem(Array(5).fill('a'.repeat(63)).join('.'))
        ).toContain('253')
    })
})

describe('nodeLabelPatchProblem and applyNodeLabelPatch', () => {
    it('applies writes and removals, leaving unmentioned keys alone', () => {
        const existing = { zone: 'eu', gpu: 'true' }
        expect(
            applyNodeLabelPatch(existing, [
                { key: 'zone', value: 'us' },
                { key: 'gpu', value: null },
                { key: 'rack', value: '7' },
            ])
        ).toEqual({ zone: 'us', rack: '7' })
        expect(existing).toEqual({ zone: 'eu', gpu: 'true' })
    })

    it('reports a reserved key first, ahead of grammar problems', () => {
        expect(
            nodeLabelPatchProblem(
                [
                    { key: 'Bad_Key', value: 'x' },
                    { key: 'deployer.node.role', value: 'worker' },
                ],
                {}
            )
        ).toEqual({
            kind: 'conflict',
            reason: 'Label "deployer.node.role" is managed by the node role setting: use the role setting to change it instead of editing this label.',
        })
    })

    it('refuses a duplicate key and an over-long value', () => {
        expect(
            nodeLabelPatchProblem(
                [
                    { key: 'zone', value: 'us' },
                    { key: 'zone', value: 'eu' },
                ],
                {}
            )?.kind
        ).toBe('conflict')
        expect(
            nodeLabelPatchProblem(
                [{ key: 'zone', value: 'x'.repeat(4097) }],
                {}
            )
        ).toMatchObject({ kind: 'invalid' })
    })
})

describe('NodeLabelsService.setNodeLabels', () => {
    it('refuses a key with invalid grammar as FleetInvalid and writes nothing', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'Bad_Key', value: 'x' }],
                })
            )
        ).rejects.toBeInstanceOf(FleetInvalid)
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'Bad_Key', value: 'x' }],
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining('"Bad_Key"'),
        })
        expect(h.updates).toEqual([])
    })

    it('refuses the reserved role and ingress labels as FleetConflict', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'deployer.node.role', value: 'worker' }],
                })
            )
        ).rejects.toBeInstanceOf(FleetConflict)
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'deployer.ingress', value: 'true' }],
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining('ingress setting'),
        })
        expect(h.updates).toEqual([])
    })

    it('refuses a duplicate key in one request as FleetConflict', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [
                        { key: 'zone', value: 'us' },
                        { key: 'zone', value: 'eu' },
                    ],
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining('more than once'),
        })
        expect(h.updates).toEqual([])
    })

    it('a null entry removes the label on the engine and in the registry copy', async () => {
        const h = harness()
        const result = await h.run(
            h.service.setNodeLabels({
                nodeId: 'node-1',
                labels: [{ key: 'gpu', value: null }],
            })
        )
        expect(result).toMatchObject({
            nodeId: 'node-1',
            swarmNodeId: 'swarm-1',
            labels: { zone: 'eu' },
            source: 'engine',
        })
        expect(h.updates).toEqual([
            { nodeId: 'swarm-1', version: 7, labels: { zone: 'eu' } },
        ])
        expect(h.repository.labelWrites).toEqual([
            { nodeId: 'node-1', labels: { zone: 'eu' } },
        ])
    })

    it('answers from the engine read-back, not the requested values', async () => {
        const engineAfterWrite = {
            zone: 'eu-engine',
            keep: '1',
            extra: 'from-engine',
        }
        const h = harness({
            engineLabels: { zone: 'eu', keep: '1' },
            engineLabelsAfterWrite: engineAfterWrite,
        })
        const result = await h.run(
            h.service.setNodeLabels({
                nodeId: 'node-1',
                labels: [{ key: 'zone', value: 'us' }],
            })
        )
        expect(result.labels).toEqual(engineAfterWrite)
        expect(h.updates).toEqual([
            {
                nodeId: 'swarm-1',
                version: 7,
                labels: { zone: 'us', keep: '1' },
            },
        ])
        expect(h.repository.labelWrites).toEqual([
            { nodeId: 'node-1', labels: engineAfterWrite },
        ])
    })

    it('refuses an unknown node as FleetNotFound', async () => {
        const h = harness()
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'missing',
                    labels: [{ key: 'zone', value: 'us' }],
                })
            )
        ).rejects.toBeInstanceOf(FleetNotFound)
        expect(h.updates).toEqual([])
    })

    it('refuses a node with no swarm id as FleetConflict', async () => {
        const h = harness({ servers: [serverRow({ swarmNodeId: null })] })
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'zone', value: 'us' }],
                })
            )
        ).rejects.toMatchObject({
            reason: 'This node has no engine record, so its labels cannot be scheduled on; enroll it in the swarm first.',
        })
        expect(h.updates).toEqual([])
    })

    it('wraps an engine absence on inspect as FleetUpstreamFailed with its message', async () => {
        const h = harness({ failInspect: true })
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'zone', value: 'us' }],
                })
            )
        ).rejects.toBeInstanceOf(FleetUpstreamFailed)
        await expect(
            h.run(
                h.service.setNodeLabels({
                    nodeId: 'node-1',
                    labels: [{ key: 'zone', value: 'us' }],
                })
            )
        ).rejects.toMatchObject({
            reason: expect.stringContaining("swarm node 'swarm-1' not found"),
        })
        expect(h.updates).toEqual([])
    })

    it('still returns the engine truth when the registry write fails', async () => {
        const h = harness({ failRegistryWrite: true })
        const result = await h.run(
            h.service.setNodeLabels({
                nodeId: 'node-1',
                labels: [{ key: 'zone', value: 'us' }],
            })
        )
        expect(result.labels).toEqual({ zone: 'us', gpu: 'true' })
        expect(h.updates).toHaveLength(1)
    })
})
