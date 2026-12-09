import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'

import {
    CloudServersStore,
    type CloudServersStoreShape,
} from '../../cloud/repositories/cloud-servers.repository'
import { SwarmClusterPort } from '../cluster.ports'

import { RegionLabelService } from './region-label.service'

function node(input: {
    id: string
    addr?: string
    hostname?: string
    labels?: Record<string, string>
}): DockerodeNodeSummary {
    return {
        ID: input.id,
        Version: { Index: 3 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: input.hostname ?? input.id,
            Labels: input.labels ?? {},
            Role: 'worker',
            Availability: 'active',
        },
        Description: { Hostname: input.hostname ?? input.id },
        Status: {
            State: 'ready',
            ...(input.addr === undefined ? {} : { Addr: input.addr }),
        },
        ManagerStatus: null,
    }
}

function server(input: {
    id: string
    name?: string
    ipv4?: string | null
    region?: string
}) {
    return {
        id: input.id,
        name: input.name ?? input.id,
        region: input.region ?? 'eu-1',
        ipv4: input.ipv4 === undefined ? '10.0.0.1' : input.ipv4,
        status: 'running',
        destroyedAt: null,
    }
}

type Harness = {
    nodes: DockerodeNodeSummary[]
    inspections: Map<string, DockerodeNodeSummary>
    updates: {
        nodeId: string
        version: number
        labels: Record<string, string>
    }[]
    failUpdate: string | null
}

function harness(over: Partial<Harness> = {}): Harness {
    return {
        nodes: [node({ id: 'n1', addr: '10.0.0.1' })],
        inspections: new Map(),
        updates: [],
        failUpdate: null,
        ...over,
    }
}

function fakeCluster(state: Harness) {
    return {
        listSwarmNodes: () => Effect.succeed(state.nodes),
        inspectSwarmNode: (nodeId: string) => {
            const found = state.inspections.get(nodeId)
            if (found !== undefined) return Effect.succeed(found)
            const node = state.nodes.find((entry) => entry.ID === nodeId)
            return node === undefined
                ? Effect.fail(new Error(`no node ${nodeId}`))
                : Effect.succeed(node)
        },
        updateSwarmNodeLabels: (
            nodeId: string,
            version: number,
            labels: Record<string, string>
        ) => {
            if (state.failUpdate !== null) {
                return Effect.fail(new Error(state.failUpdate))
            }
            state.updates.push({ nodeId, version, labels })
            return Effect.succeed(undefined)
        },
    }
}

async function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        | CloudServersStore
        | RequirementsOf<CloudServersStoreShape>
        | SwarmClusterPort
        | DockerEngine
    >,
    state: Harness,
    servers = [server({ id: 's1', ipv4: '10.0.0.1' })]
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(CloudServersStore, {
                list: () => Effect.succeed(servers),
            } as never),
            Effect.provideService(
                SwarmClusterPort,
                fakeCluster(state) as never
            ),
            Effect.provideService(DockerEngine, {} as never)
        ) as Effect.Effect<A, E, never>
    )
}

describe('RegionLabelService', () => {
    it('plans a patch from the cloud row and the engine node', async () => {
        const state = harness()
        const service = new RegionLabelService.live()

        const plan = await run(service.plan(), state)

        expect(plan.patches).toEqual([
            { nodeId: 'n1', region: 'eu-1', currentRegion: '' },
        ])
    })

    it('applies the region while preserving the node’s other labels', async () => {
        const state = harness({
            nodes: [
                node({
                    id: 'n1',
                    addr: '10.0.0.1',
                    labels: { 'deployer.node.role': 'worker', zone: 'a' },
                }),
            ],
        })
        const service = new RegionLabelService.live()

        const result = await run(service.apply(), state)

        expect(result.applied).toEqual([
            { nodeId: 'n1', region: 'eu-1', currentRegion: '' },
        ])
        expect(result.failed).toEqual([])
        expect(state.updates).toEqual([
            {
                nodeId: 'n1',
                version: 3,
                labels: {
                    'deployer.node.role': 'worker',
                    zone: 'a',
                    'deployer.region': 'eu-1',
                },
            },
        ])
    })

    it('reports a plan-time conflict and does not touch the node', async () => {
        const state = harness({
            nodes: [
                node({
                    id: 'n1',
                    addr: '10.0.0.1',
                    labels: { 'deployer.region': 'us-1' },
                }),
            ],
        })
        const service = new RegionLabelService.live()

        const result = await run(service.apply(), state)

        expect(result.applied).toEqual([])
        expect(result.planned.conflicts).toHaveLength(1)
        expect(state.updates).toEqual([])
    })

    it('re-inspects before writing and reports a race as a conflict', async () => {
        const state = harness()
        state.inspections.set(
            'n1',
            node({
                id: 'n1',
                addr: '10.0.0.1',
                labels: { 'deployer.region': 'us-1' },
            })
        )
        const service = new RegionLabelService.live()

        const result = await run(service.apply(), state)

        expect(result.applied).toEqual([])
        expect(result.conflicts).toHaveLength(1)
        expect(result.conflicts[0]).toMatchObject({
            nodeId: 'n1',
            serverId: null,
            currentRegion: 'us-1',
        })
        expect(state.updates).toEqual([])
    })

    it('reports an engine refusal without failing the other patches', async () => {
        const state = harness({
            nodes: [
                node({ id: 'n1', addr: '10.0.0.1' }),
                node({ id: 'n2', addr: '10.0.0.2' }),
            ],
            failUpdate: 'permission denied',
        })
        const service = new RegionLabelService.live()

        const result = await run(service.apply(), state, [
            server({ id: 's1', ipv4: '10.0.0.1' }),
            server({ id: 's2', ipv4: '10.0.0.2', region: 'us-1' }),
        ])

        expect(result.applied).toEqual([])
        expect(result.failed).toEqual([
            { nodeId: 'n1', reason: 'permission denied' },
            { nodeId: 'n2', reason: 'permission denied' },
        ])
    })
})
