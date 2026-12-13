import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    DockerodeNodeSummary,
    DockerodeServiceSummary,
    DockerodeTaskSummary,
} from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { SwarmClusterShape } from '@deployer/swarm'

import type {
    clusterNodes,
    clusterServerAllocations,
} from '@deployer/schema/global/fleet/cluster'

import { SwarmClusterPort } from '../../../cluster/cluster.ports'
import {
    FleetDatabasePort,
    type FleetRepositoryShape,
} from '../../repositories/fleet.repository'
import {
    forecastCapacity,
    matchesNode,
    parseConstraint,
    type CapacityCandidate,
    type CapacityNode,
} from './capacity-forecast'
import { NodeCapacityServiceImpl } from './node-capacity.service'

/**
 * The pure forecast arithmetic and constraint matching, plus the service
 * over fake registry/engine ports: refusals name the missing fact, the
 * arithmetic stays signed when over-committed, and "largest" is the
 * eligible reserving service greatest by CPU then memory.
 */

const NODE: CapacityNode = {
    nodeId: 'swarm-1',
    hostname: 'node-1',
    role: 'worker',
    labels: { zone: 'a', 'deployer.node.role': 'worker' },
}

const candidate = (
    overrides: Partial<CapacityCandidate> = {}
): CapacityCandidate => ({
    serviceName: 'api',
    constraints: [],
    cpuMillicores: 500,
    memoryMb: 512,
    ...overrides,
})

describe('parseConstraint', () => {
    it('parses label, role, hostname and id constraints', () => {
        expect(parseConstraint('node.labels.zone == a')).toEqual({
            kind: 'label',
            key: 'zone',
            operator: '==',
            value: 'a',
        })
        expect(parseConstraint('  node.labels.zone!=a  ')).toEqual({
            kind: 'label',
            key: 'zone',
            operator: '!=',
            value: 'a',
        })
        expect(parseConstraint('node.role == worker')).toEqual({
            kind: 'role',
            operator: '==',
            value: 'worker',
        })
        expect(parseConstraint('node.hostname == node-1')).toEqual({
            kind: 'hostname',
            operator: '==',
            value: 'node-1',
        })
        expect(parseConstraint('node.id == swarm-1')).toEqual({
            kind: 'id',
            operator: '==',
            value: 'swarm-1',
        })
    })

    it('returns null for anything else', () => {
        expect(parseConstraint('engine.labels.foo == bar')).toBeNull()
        expect(parseConstraint('node.labels.zone')).toBeNull()
        expect(parseConstraint('node.platform.os == linux')).toBeNull()
        expect(parseConstraint('')).toBeNull()
    })
})

describe('matchesNode', () => {
    it('records the label that made a service eligible in matchedBy', () => {
        const result = matchesNode(
            candidate({ constraints: ['node.labels.zone == a'] }),
            NODE
        )
        expect(result.eligible).toBe(true)
        expect(result.matchedBy).toEqual([
            {
                constraint: 'node.labels.zone == a',
                label: 'zone',
                value: 'a',
            },
        ])
    })

    it('excludes a service whose label constraint does not hold', () => {
        const result = matchesNode(
            candidate({ constraints: ['node.labels.zone == b'] }),
            NODE
        )
        expect(result.eligible).toBe(false)
        expect(result.matchedBy).toEqual([])
    })

    it('lets role/hostname/id affect eligibility without matchedBy entries', () => {
        expect(
            matchesNode(
                candidate({ constraints: ['node.role == worker'] }),
                NODE
            ).eligible
        ).toBe(true)
        expect(
            matchesNode(
                candidate({ constraints: ['node.role == worker'] }),
                NODE
            ).matchedBy
        ).toEqual([])
        expect(
            matchesNode(
                candidate({ constraints: ['node.hostname == other'] }),
                NODE
            ).eligible
        ).toBe(false)
    })
})

describe('forecastCapacity', () => {
    it('reports negative remaining for an over-committed node', () => {
        const forecast = forecastCapacity({
            node: NODE,
            nodeId: 'node-1',
            swarmNodeId: 'swarm-1',
            ceiling: { cpuMillicores: 1000, memoryMb: 1024 },
            reserved: { cpuMillicores: 1500, memoryMb: 2048, services: 2 },
            candidates: [candidate()],
        })
        expect(forecast.status).toBe('ok')
        expect(forecast.isStatic).toBe(true)
        expect(forecast.nodeId).toBe('node-1')
        expect(forecast.swarmNodeId).toBe('swarm-1')
        expect(forecast.remaining).toEqual({
            cpuMillicores: -500,
            memoryMb: -1024,
        })
        expect(forecast.afterLargest?.fits).toBe(false)
        expect(forecast.note).toContain('1000 - 1500 = -500')
        expect(forecast.note).toContain('1024 - 2048 = -1024')
        expect(forecast.note).toContain('static forecast')
        expect(forecast.note).toContain('not a live prediction')
    })

    it('picks the largest by CPU then memory and reports the fit', () => {
        const forecast = forecastCapacity({
            node: NODE,
            ceiling: { cpuMillicores: 4000, memoryMb: 8192 },
            reserved: { cpuMillicores: 1000, memoryMb: 1024, services: 1 },
            candidates: [
                candidate({
                    serviceName: 'small',
                    cpuMillicores: 250,
                    memoryMb: 4096,
                }),
                candidate({
                    serviceName: 'fat',
                    cpuMillicores: 500,
                    memoryMb: 512,
                }),
                candidate({
                    serviceName: 'wide',
                    cpuMillicores: 500,
                    memoryMb: 2048,
                }),
            ],
        })
        expect(forecast.largest?.serviceName).toBe('wide')
        expect(forecast.largestUnknownReason).toBeNull()
        expect(forecast.afterLargest).toEqual({
            cpuMillicores: 2500,
            memoryMb: 5120,
            fits: true,
        })
    })

    it('reports when the largest does not fit the remaining capacity', () => {
        const forecast = forecastCapacity({
            node: NODE,
            ceiling: { cpuMillicores: 1000, memoryMb: 1024 },
            reserved: { cpuMillicores: 800, memoryMb: 512, services: 1 },
            candidates: [candidate({ cpuMillicores: 500, memoryMb: 512 })],
        })
        expect(forecast.afterLargest).toEqual({
            cpuMillicores: -300,
            memoryMb: 0,
            fits: false,
        })
    })

    it('excludes candidates a constraint keeps off this node', () => {
        const forecast = forecastCapacity({
            node: NODE,
            ceiling: { cpuMillicores: 4000, memoryMb: 8192 },
            reserved: { cpuMillicores: 0, memoryMb: 0, services: 0 },
            candidates: [
                candidate({
                    serviceName: 'elsewhere',
                    cpuMillicores: 3000,
                    memoryMb: 6000,
                    constraints: ['node.labels.zone == b'],
                }),
                candidate({
                    serviceName: 'here',
                    cpuMillicores: 100,
                    memoryMb: 128,
                }),
            ],
        })
        expect(forecast.largest?.serviceName).toBe('here')
    })

    it('has no largest workload and says why when there are no candidates', () => {
        const forecast = forecastCapacity({
            node: NODE,
            ceiling: { cpuMillicores: 4000, memoryMb: 8192 },
            reserved: { cpuMillicores: 0, memoryMb: 0, services: 0 },
            candidates: [],
        })
        expect(forecast.largest).toBeNull()
        expect(forecast.afterLargest).toBeNull()
        expect(forecast.largestUnknownReason).toBe(
            'No service that could be placed on this node declares CPU and memory reservations, so the largest footprint is unknown.'
        )
    })
})

// ─── Service ─────────────────────────────────────────────────────────────────

type ServerRow = typeof clusterNodes.$inferSelect
type AllocationRow = typeof clusterServerAllocations.$inferSelect
type EnabledAllocation = {
    allocation: AllocationRow
    serverUrl: string | null
    maxCpuMillicores: number | null
    maxMemoryMb: number | null
}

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
        labels: { zone: 'a' },
        labelsUpdatedAt: null,
        enrolledAt: iso('2026-12-01T00:00:00.000Z'),
        swarmNodeId: 'swarm-1',
        lastSeenAt: iso('2026-12-13T09:00:00.000Z'),
        createdAt: iso('2026-12-01T00:00:00.000Z'),
        updatedAt: iso('2026-12-13T09:00:00.000Z'),
        ...overrides,
    }
}

function allocation(
    cpuMillicores: number,
    memoryMb: number
): EnabledAllocation {
    return {
        allocation: { cpuMillicores, memoryMb } as AllocationRow,
        serverUrl: null,
        maxCpuMillicores: 4000,
        maxMemoryMb: 8192,
    }
}

function engineService(
    id: string,
    name: string,
    reservations: { nanoCpus?: number; memoryBytes?: number },
    constraints: string[] = []
): DockerodeServiceSummary {
    return {
        ID: id,
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: name,
            Labels: {},
            TaskTemplate: {
                Resources: {
                    Reservations: {
                        NanoCPUs: reservations.nanoCpus,
                        MemoryBytes: reservations.memoryBytes,
                    },
                },
                Placement: { Constraints: constraints },
            },
        },
    } as unknown as DockerodeServiceSummary
}

function engineNode(): DockerodeNodeSummary {
    return {
        ID: 'swarm-1',
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: 'node-1',
            Labels: { zone: 'a', 'deployer.node.role': 'worker' },
            Role: 'worker',
            Availability: 'active',
        },
        Description: { Hostname: 'node-1' },
        Status: { State: 'ready' },
        ManagerStatus: null,
    } as DockerodeNodeSummary
}

function harness(input: {
    row?: ServerRow | null
    allocations?: EnabledAllocation[]
    controlAvailable?: boolean
    services?: DockerodeServiceSummary[]
    tasks?: DockerodeTaskSummary[]
}) {
    const row = input.row === undefined ? serverRow() : input.row
    const repository: Pick<
        FleetRepositoryShape,
        'findServerByAnyId' | 'findEnabledAllocations'
    > = {
        findServerByAnyId: (id: string) =>
            Effect.succeed(
                row !== null && (row.nodeId === id || row.swarmNodeId === id)
                    ? row
                    : null
            ),
        findEnabledAllocations: () => Effect.succeed(input.allocations ?? []),
    }
    const cluster = {
        inspectSwarmNode: () => Effect.succeed(engineNode()),
    } as unknown as SwarmClusterShape
    const engine = {
        swarmCluster: {
            info: () =>
                Effect.succeed({
                    LocalNodeState: 'active',
                    ControlAvailable: input.controlAvailable ?? true,
                    NodeID: 'swarm-1',
                    NodeAddr: '',
                    Error: '',
                    RemoteManagers: null,
                    Nodes: 2,
                    Managers: 1,
                }),
        },
        swarmServices: {
            list: () => Effect.succeed(input.services ?? []),
            listAllTasks: () => Effect.succeed(input.tasks ?? []),
        },
    } as unknown as DockerEngineShape
    const service = new NodeCapacityServiceImpl(repository)
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            FleetDatabasePort | DockerEngine | SwarmClusterPort
        >
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(FleetDatabasePort, {} as never),
                Effect.provideService(DockerEngine, engine),
                Effect.provideService(SwarmClusterPort, cluster)
            )
        )
    return { service, run }
}

describe('NodeCapacityService forecast', () => {
    it('refuses with node-unknown for a missing node', async () => {
        const h = harness({ row: null })
        await expect(h.run(h.service.forecast('nope'))).resolves.toEqual({
            status: 'refused',
            code: 'node-unknown',
            reason: "No fleet node matches 'nope'.",
        })
    })

    it('refuses with ceiling-unknown naming the missing CPU ceiling', async () => {
        const h = harness({ row: serverRow({ maxCpuMillicores: null }) })
        const result = await h.run(h.service.forecast('node-1'))
        expect(result.status).toBe('refused')
        if (result.status === 'refused') {
            expect(result.code).toBe('ceiling-unknown')
            expect(result.reason).toContain('CPU ceiling')
            expect(result.reason).not.toContain('memory ceiling')
        }
    })

    it('returns the arithmetic with no largest when the engine is not a manager', async () => {
        const h = harness({
            controlAvailable: false,
            allocations: [allocation(1000, 1024)],
        })
        const result = await h.run(h.service.forecast('node-1'))
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.remaining).toEqual({
                cpuMillicores: 3000,
                memoryMb: 7168,
            })
            expect(result.reserved).toEqual({
                cpuMillicores: 1000,
                memoryMb: 1024,
                services: 1,
            })
            expect(result.largest).toBeNull()
            expect(result.largestUnknownReason).toBe(
                'This engine is not an active swarm manager, so it cannot list the services that could be placed here.'
            )
        }
    })

    it('chooses the largest eligible service, excluding running and unreserved ones', async () => {
        const h = harness({
            allocations: [allocation(1000, 1024)],
            services: [
                engineService('svc-run', 'running-one', {
                    nanoCpus: 3_000_000_000,
                    memoryBytes: 3_221_225_472,
                }),
                engineService(
                    'svc-api',
                    'api',
                    {
                        nanoCpus: 500_000_000,
                        memoryBytes: 536_870_912,
                    },
                    ['node.labels.zone == a']
                ),
                engineService('svc-free', 'free', {}),
                engineService(
                    'svc-big',
                    'elsewhere',
                    {
                        nanoCpus: 2_000_000_000,
                        memoryBytes: 2_147_483_648,
                    },
                    ['node.labels.zone == b']
                ),
            ],
            tasks: [
                {
                    ID: 'task-1',
                    ServiceID: 'svc-run',
                    NodeID: 'swarm-1',
                    Status: { State: 'running' },
                } as unknown as DockerodeTaskSummary,
            ],
        })
        const result = await h.run(h.service.forecast('node-1'))
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.largest).toEqual({
                serviceName: 'api',
                cpuMillicores: 500,
                memoryMb: 512,
                constraints: ['node.labels.zone == a'],
                matchedBy: [
                    {
                        constraint: 'node.labels.zone == a',
                        label: 'zone',
                        value: 'a',
                    },
                ],
            })
            expect(result.remaining).toEqual({
                cpuMillicores: 3000,
                memoryMb: 7168,
            })
            expect(result.afterLargest).toEqual({
                cpuMillicores: 2500,
                memoryMb: 6656,
                fits: true,
            })
        }
    })
})
