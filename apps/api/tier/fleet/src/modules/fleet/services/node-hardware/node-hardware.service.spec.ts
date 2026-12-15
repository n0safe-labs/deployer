import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import {
    DockerEngine,
    DockerNotFound,
    DockerUnavailable,
    type DockerEngineShape,
} from '@deployer/docker'
import type { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { SwarmClusterShape } from '@deployer/swarm'


import { FleetNotFound } from '../../../../core/fleet.errors'
import { SwarmClusterPort } from '../../../cluster/cluster.ports'
import {
    FleetDatabasePort,
    type FleetRepositoryShape,
} from '../../repositories/fleet.repository'

import { NodeHardwareServiceImpl } from './node-hardware.service'

import type { HostFacts } from './host-facts'

/**
 * The hardware inventory over a fake registry row, a fake swarm port and a
 * fake engine: which source measured each field (`local-engine` for this
 * node's own daemon/host, `swarm-node` for the swarm record) and that an
 * unmeasured field stays null with its reason — never a guessed value.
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

function swarmNode(
    overrides: {
        os?: string
        architecture?: string
        nanoCpus?: number
        memoryBytes?: number
    } = {}
): DockerodeNodeSummary {
    return {
        ID: 'swarm-1',
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: 'node-1',
            Labels: {},
            Role: 'manager',
            Availability: 'active',
        },
        Description: {
            Hostname: 'node-1',
            Platform: {
                OS: overrides.os ?? 'linux',
                Architecture: overrides.architecture ?? 'x86_64',
            },
            Resources: {
                NanoCPUs: overrides.nanoCpus ?? 4_000_000_000,
                MemoryBytes: overrides.memoryBytes ?? 8_589_934_592,
            },
        },
        Status: { State: 'ready' },
        ManagerStatus: null,
    }
}

const PROBE_FACTS: HostFacts = {
    kernel: '6.8.0-test',
    cpuModel: 'Test CPU X',
    diskTotalBytes: 500_000_000_000,
}

function harness(input: {
    row?: ServerRow | null
    node?: DockerodeNodeSummary
    inspectFails?: boolean
    infoNodeId?: string
    infoFails?: boolean
    probe?: () => Promise<HostFacts>
}) {
    const row = input.row === undefined ? serverRow() : input.row
    const repository: Pick<FleetRepositoryShape, 'findServerByAnyId'> = {
        findServerByAnyId: (id: string) =>
            Effect.succeed(
                row !== null && (row.nodeId === id || row.swarmNodeId === id)
                    ? row
                    : null
            ),
    }
    const cluster = {
        inspectSwarmNode: () =>
            input.inspectFails === true
                ? Effect.fail(
                      new DockerNotFound({
                          resource: "swarm node 'swarm-1'",
                      })
                  )
                : Effect.succeed(input.node ?? swarmNode()),
    } as unknown as SwarmClusterShape
    const engine = {
        info: () =>
            input.infoFails === true
                ? Effect.fail(
                      new DockerUnavailable({ reason: 'engine is down' })
                  )
                : Effect.succeed({
                      NodeID: input.infoNodeId ?? 'swarm-1',
                      ServerVersion: '27.3.1',
                      OperatingSystem: 'Ubuntu 24.04',
                      Architecture: 'amd64',
                      NCPU: 8,
                      MemTotal: 17_179_869_184,
                  }),
    } as unknown as DockerEngineShape
    const probe = input.probe ?? (() => Promise.resolve(PROBE_FACTS))
    const service = new NodeHardwareServiceImpl(repository, probe)
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            SwarmClusterPort | DockerEngine | FleetDatabasePort
        >
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(SwarmClusterPort, cluster),
                Effect.provideService(DockerEngine, engine),
                Effect.provideService(FleetDatabasePort, {} as never)
            )
        )
    return { service, run, probe }
}

describe('NodeHardwareService read', () => {
    it('fills every field from the local engine and host probe for the local node', async () => {
        const h = harness({})
        const hardware = await h.run(h.service.read('node-1'))

        expect(hardware.nodeId).toBe('node-1')
        expect(hardware.swarmNodeId).toBe('swarm-1')
        // The engine's own figures are preferred over the swarm record.
        expect(hardware.os).toEqual({
            value: 'Ubuntu 24.04',
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.architecture).toEqual({
            value: 'amd64',
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.cpuCount).toEqual({
            value: 8,
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.memoryBytes).toEqual({
            value: 17_179_869_184,
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.kernel).toEqual({
            value: '6.8.0-test',
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.engineVersion).toEqual({
            value: '27.3.1',
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.cpuModel).toEqual({
            value: 'Test CPU X',
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.diskTotalBytes).toEqual({
            value: 500_000_000_000,
            source: 'local-engine',
            unknownReason: null,
        })
        expect(hardware.probedAt).not.toBeNull()
    })

    it('leaves kernel, engineVersion, cpuModel and disk unknown with reasons for a remote node', async () => {
        const probe = vi.fn((): Promise<HostFacts> =>
            Promise.resolve(PROBE_FACTS)
        )
        const h = harness({ infoNodeId: 'swarm-other', probe })
        const hardware = await h.run(h.service.read('node-1'))

        expect(probe).not.toHaveBeenCalled()
        expect(hardware.os).toEqual({
            value: 'linux',
            source: 'swarm-node',
            unknownReason: null,
        })
        expect(hardware.architecture.value).toBe('x86_64')
        expect(hardware.architecture.source).toBe('swarm-node')
        expect(hardware.cpuCount).toEqual({
            value: 4,
            source: 'swarm-node',
            unknownReason: null,
        })
        expect(hardware.memoryBytes.value).toBe(8_589_934_592)
        expect(hardware.memoryBytes.source).toBe('swarm-node')

        expect(hardware.kernel.value).toBeNull()
        expect(hardware.kernel.source).toBeNull()
        expect(hardware.kernel.unknownReason).toContain(
            "Only the node's own engine reports its kernel version"
        )
        expect(hardware.engineVersion.value).toBeNull()
        expect(hardware.engineVersion.source).toBeNull()
        expect(hardware.engineVersion.unknownReason).toContain(
            "Only the node's own engine reports its engine version"
        )
        expect(hardware.cpuModel.value).toBeNull()
        expect(hardware.cpuModel.source).toBeNull()
        expect(hardware.cpuModel.unknownReason).toContain(
            "Only the node's own host reports its CPU model"
        )
        expect(hardware.diskTotalBytes.value).toBeNull()
        expect(hardware.diskTotalBytes.source).toBeNull()
        expect(hardware.diskTotalBytes.unknownReason).toContain(
            "Only the node's own host can report its total disk capacity"
        )
        expect(hardware.probedAt).toBeNull()
    })

    it('is FleetNotFound for a missing node', async () => {
        const h = harness({ row: null })
        await expect(h.run(h.service.read('nope'))).rejects.toBeInstanceOf(
            FleetNotFound
        )
    })

    it('reports every field unknown when the node has no swarm record', async () => {
        const h = harness({ row: serverRow({ swarmNodeId: null }) })
        const hardware = await h.run(h.service.read('node-1'))

        const fields = [
            hardware.os,
            hardware.kernel,
            hardware.engineVersion,
            hardware.architecture,
            hardware.cpuModel,
            hardware.cpuCount,
            hardware.memoryBytes,
            hardware.diskTotalBytes,
        ]
        for (const field of fields) {
            expect(field.value).toBeNull()
            expect(field.source).toBeNull()
            expect(field.unknownReason).toContain('no swarm engine record')
        }
        expect(hardware.probedAt).toBeNull()
    })

    it('reports every field unknown with the engine message when the swarm node is gone', async () => {
        const h = harness({ inspectFails: true })
        const hardware = await h.run(h.service.read('node-1'))

        expect(hardware.os.value).toBeNull()
        expect(hardware.os.unknownReason).toContain('not found')
        expect(hardware.kernel.value).toBeNull()
        expect(hardware.cpuCount.value).toBeNull()
        expect(hardware.probedAt).toBeNull()
    })

    it('treats a failing engine info probe as remote instead of failing', async () => {
        const h = harness({ infoFails: true })
        const hardware = await h.run(h.service.read('node-1'))

        expect(hardware.os.source).toBe('swarm-node')
        expect(hardware.kernel.value).toBeNull()
        expect(hardware.kernel.unknownReason).toContain(
            'engine info probe failed'
        )
        expect(hardware.probedAt).toBeNull()
    })
})
