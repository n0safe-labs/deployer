import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'

import {
    DockerEngine,
    DockerEngineError,
    type ContainerLogOptions,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../network/doors/docker-engine/docker-engine'
import { MeshNoReplica } from '../../mesh/mesh.errors'
import {
    MeshDirectoryRepository,
    type MeshDirectoryRepositoryShape,
} from '../../mesh/repositories/directory.repository'
import {
    MeshDirectory,
    type MeshDirectoryShape,
} from '../../mesh/services/directory/directory.service'
import {
    MeshClock,
    type MeshClockShape,
} from '../../mesh/services/mesh-clock.service'
import { NodeIdentity } from '../../mesh/services/node-identity.service'

import { RuntimeService } from './runtime.service'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'

const FIXED_NOW = 1_700_000_000_000
const FAR_FUTURE = 4_102_444_800_000

const replica = (overrides: Partial<ReplicaRecord> = {}): ReplicaRecord => ({
    service: 'api',
    replicaId: 'api-1',
    nodeId: 'node-a',
    address: 'http://api-1',
    load: 0.2,
    keys: [],
    generation: 1,
    expiresAt: FAR_FUTURE,
    ...overrides,
})

/**
 * A plain-shape `MeshDirectory` fake: only `snapshot` and `resolve` carry
 * behaviour (the two `RuntimeService` actually calls); the rest are typed
 * stubs returning inert values. `resolve` mirrors the real directory's
 * least-loaded choice so the endpoint `RuntimeService` reports is the
 * load leader's address.
 */
function fakeDirectory(records: readonly ReplicaRecord[]): MeshDirectoryShape {
    return {
        register: (registration) =>
            Effect.succeed({
                service: registration.service,
                replicaId: registration.replicaId,
                nodeId: 'node-a',
                address: registration.address,
                load: registration.load,
                keys: registration.keys,
                generation: 1,
                expiresAt: FIXED_NOW + registration.ttlMs,
            }),
        unregister: () => Effect.succeed(false),
        get: () => Effect.succeed(undefined),
        snapshot: () => Effect.succeed(records),
        merge: () => Effect.succeed(0),
        resolve: (query) => {
            const matching = records.filter(
                (record) => record.service === query.service
            )
            const best = matching.reduce<ReplicaRecord | undefined>(
                (current, candidate) =>
                    current === undefined ||
                    candidate.load < current.load ||
                    (candidate.load === current.load &&
                        candidate.replicaId < current.replicaId)
                        ? candidate
                        : current,
                undefined
            )
            return best === undefined
                ? Effect.fail(new MeshNoReplica({ service: query.service }))
                : Effect.succeed({
                      replica: best,
                      reason: 'least-loaded' as const,
                  })
        },
    }
}

/**
 * The repository fake is never called by the fake directory; it exists only
 * because `resolve`/`list` carry it in their requirement channel.
 */
const fakeRepository = (
    records: readonly ReplicaRecord[] = []
): MeshDirectoryRepositoryShape => ({
    upsert: () => Effect.succeed(true),
    remove: () => Effect.succeed(false),
    get: () => Effect.succeed(undefined),
    snapshot: () => Effect.succeed(records),
})

const fakeClock: MeshClockShape = { now: () => FIXED_NOW }

const frame = (stream: LogFrame['stream'], line: string): LogFrame => ({
    stream,
    line,
})

async function* framesOf(
    ...values: readonly LogFrame[]
): AsyncGenerator<LogFrame> {
    // Async to match the engine's streamed iterator.
    await Promise.resolve()
    for (const value of values) yield value
}

async function collect<T>(lines: AsyncIterable<T>): Promise<T[]> {
    const collected: T[] = []
    for await (const line of lines) collected.push(line)
    return collected
}

/** Bounded poll: closing a stream is fire-and-forget, so it lands on a later microtask. */
async function eventually(check: () => boolean): Promise<void> {
    for (let attempt = 0; attempt < 50 && !check(); attempt += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
}

type LogCall = {
    readonly id: string
    readonly options: ContainerLogOptions
}

/** The engine fake: only `listContainers` and `containerLogs` carry behaviour. */
const engineOver = (
    options: {
        readonly containers?: readonly ContainerLogSummary[]
        readonly framesById?: Readonly<Record<string, readonly LogFrame[]>>
        readonly streamsById?: Readonly<
            Record<string, () => AsyncGenerator<LogFrame>>
        >
        readonly failedIds?: readonly string[]
        readonly logCalls?: LogCall[]
        readonly samplesById?: Readonly<
            Record<string, Record<string, unknown> | null>
        >
        readonly statsCalls?: string[]
    } = {}
): DockerEngineShape => ({
    inspectContainer: () => Effect.succeed(null),
    listContainers: () => Effect.succeed([...(options.containers ?? [])]),
    containerStats: (id) => {
        options.statsCalls?.push(id)
        const sample = options.samplesById?.[id]
        return sample === undefined || sample === null
            ? Effect.fail(
                  new DockerEngineError({
                      status: 500,
                      message: `no stats sample for ${id}`,
                  })
              )
            : Effect.succeed(sample)
    },
    containerLogs: (id, logOptions) => {
        options.logCalls?.push({ id, options: logOptions ?? {} })
        if (options.failedIds?.includes(id) === true) {
            return Effect.fail(
                new DockerEngineError({ status: 500, message: 'boom' })
            )
        }
        return Effect.succeed(
            options.streamsById?.[id]?.() ??
                framesOf(...(options.framesById?.[id] ?? []))
        )
    },
    execInContainer: () =>
        Effect.succeed({ exitCode: 0, output: '', timedOut: false }),
    swarmNodeId: () => Effect.succeed(null),
    listNetworks: () => Effect.succeed([]),
    listServices: () => Effect.succeed([]),
    listTasks: () => Effect.succeed([]),
    createContainer: () => Effect.succeed(''),
    startContainer: () => Effect.void,
    removeContainer: () => Effect.void,
    imageExists: () => Effect.succeed(false),
    pullImage: () => Effect.void,
    networkExists: () => Effect.succeed(false),
    findPortHolder: () => Effect.succeed(null),
})

/** One raw engine sample: the fields the resource math reads, and nothing
 * else, so a test varies one figure without rebuilding the payload.
 */
const statsPayload = (
    options: {
        readonly totalUsage?: number
        readonly previousTotalUsage?: number
        readonly systemUsage?: number
        readonly previousSystemUsage?: number
        readonly usage?: number
        readonly limit?: number
    } = {}
): Record<string, unknown> => ({
    cpu_stats: {
        cpu_usage: { total_usage: options.totalUsage ?? 0 },
        system_cpu_usage: options.systemUsage ?? 0,
    },
    precpu_stats: {
        cpu_usage: { total_usage: options.previousTotalUsage ?? 0 },
        system_cpu_usage: options.previousSystemUsage ?? 0,
    },
    memory_stats: {
        usage: options.usage ?? 0,
        limit: options.limit ?? 0,
    },
})

const container = (
    overrides: Partial<ContainerLogSummary> = {}
): ContainerLogSummary => ({
    id: 'c1',
    names: ['svc-api.1.abc'],
    labels: { 'deployer.deployment_id': 'dep-1' },
    running: true,
    ...overrides,
})

/** Provides every requirement the service declares, including the engine. */
const run = <A, E>(
    records: readonly ReplicaRecord[],
    effect: Effect.Effect<
        A,
        E,
        | MeshDirectory
        | MeshDirectoryRepository
        | NodeIdentity
        | MeshClock
        | DockerEngine
    >,
    docker: DockerEngineShape = engineOver()
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(MeshDirectory, fakeDirectory(records)),
            Effect.provideService(
                MeshDirectoryRepository,
                fakeRepository(records)
            ),
            Effect.provideService(NodeIdentity, { nodeId: 'node-a' }),
            Effect.provideService(MeshClock, fakeClock),
            Effect.provideService(DockerEngine, docker)
        )
    )

const principal: WorkloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    node: 'node-a',
    scopes: ['identity', 'discovery'],
    expiresAt: FAR_FUTURE,
}

describe('RuntimeService', () => {
    it('answers info with the protocol constants and features', async () => {
        await expect(
            Effect.runPromise(new RuntimeService.live().info())
        ).resolves.toEqual({
            protocolVersion: 1,
            minProtocolVersion: 1,
            maxProtocolVersion: 1,
            features: [
                'identity',
                'discovery',
                'config',
                'flags',
                'logs',
                'metrics',
                'jobs',
            ],
        })
    })

    it('maps the principal to whoami and adds the protocol version', async () => {
        const whoami = await Effect.runPromise(
            new RuntimeService.live().whoami(principal)
        )

        expect(whoami).toEqual({
            workloadId: 'wl-1',
            serviceId: 'api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-a',
            scopes: ['identity', 'discovery'],
            protocolVersion: 1,
        })
        // Scopes are copied, not aliased.
        expect(whoami.scopes).not.toBe(principal.scopes)
    })

    it('resolves a service to the least-loaded replica and counts its replicas', async () => {
        const records = [
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().resolve('api'))
        ).resolves.toEqual({
            name: 'api',
            endpoint: 'http://api-2',
            healthy: true,
            replicas: 2,
            deploymentId: null,
        })
    })

    it('fails with MeshNoReplica for an unknown service', async () => {
        const records = [replica()]

        const error = await run(
            records,
            Effect.flip(new RuntimeService.live().resolve('nope'))
        )

        expect(error).toBeInstanceOf(MeshNoReplica)
        expect(error.service).toBe('nope')
    })

    it('lists services grouped by name, sorted, with the least-loaded endpoint', async () => {
        const records = [
            replica({
                service: 'worker',
                replicaId: 'worker-1',
                address: 'http://worker-1',
                load: 0.1,
            }),
            replica({ replicaId: 'api-1', address: 'http://api-1', load: 0.5 }),
            replica({ replicaId: 'api-2', address: 'http://api-2', load: 0.2 }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'api',
                    endpoint: 'http://api-2',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
                {
                    name: 'worker',
                    endpoint: 'http://worker-1',
                    healthy: true,
                    replicas: 1,
                    deploymentId: null,
                },
            ],
        })
    })

    it('breaks a load tie in list by the lowest replica id', async () => {
        const records = [
            replica({
                service: 'tied',
                replicaId: 'tied-b',
                address: 'http://tied-b',
                load: 0.3,
            }),
            replica({
                service: 'tied',
                replicaId: 'tied-a',
                address: 'http://tied-a',
                load: 0.3,
            }),
        ]

        await expect(
            run(records, new RuntimeService.live().list())
        ).resolves.toEqual({
            services: [
                {
                    name: 'tied',
                    endpoint: 'http://tied-a',
                    healthy: true,
                    replicas: 2,
                    deploymentId: null,
                },
            ],
        })
    })

    it('merges containers, sorts ascending, keeps the last limit and reports truncation', async () => {
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 3 }),
            engineOver({
                containers: [
                    container({ id: 'c1', names: ['one'] }),
                    container({ id: 'c2', names: ['two'] }),
                ],
                framesById: {
                    c1: [
                        frame('stdout', '2026-01-01T00:00:00.000Z first'),
                        frame('stdout', '2026-01-01T00:00:02.000Z third'),
                    ],
                    c2: [
                        frame('stdout', '2026-01-01T00:00:01.000Z second'),
                        frame('stderr', '2026-01-01T00:00:03.000Z fourth'),
                    ],
                },
            })
        )

        expect(page.truncated).toBe(true)
        expect(page.lines.map((line) => line.text)).toEqual([
            'second',
            'third',
            'fourth',
        ])
        expect(page.lines.map((line) => line.containerId)).toEqual([
            'c2',
            'c1',
            'c2',
        ])
    })

    it('reads only the caller deployment and answers empty without reading logs', async () => {
        const logCalls: LogCall[] = []
        const engine = engineOver({
            containers: [
                container({ id: 'c1' }),
                container({
                    id: 'c2',
                    labels: { 'deployer.deployment_id': 'dep-2' },
                }),
                container({ id: 'c3', labels: {} }),
            ],
            framesById: {
                c1: [frame('stdout', 'mine')],
                c2: [frame('stdout', 'not mine')],
            },
            logCalls,
        })

        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engine
        )
        expect(page.truncated).toBe(false)
        expect(page.lines.map((line) => line.containerId)).toEqual(['c1'])
        expect(logCalls.map((call) => call.id)).toEqual(['c1'])

        const empty = await run(
            [],
            new RuntimeService.live().logs('dep-missing', { limit: 10 }),
            engine
        )
        expect(empty).toEqual({ lines: [], truncated: false })
        expect(logCalls.map((call) => call.id)).toEqual(['c1'])
    })

    it('passes the tail, timestamps and epoch-seconds since to the engine', async () => {
        const logCalls: LogCall[] = []

        await run(
            [],
            new RuntimeService.live().logs('dep-1', {
                limit: 7,
                since: new Date('2026-01-01T00:00:00.999Z'),
            }),
            engineOver({ containers: [container()], logCalls })
        )

        expect(logCalls).toEqual([
            {
                id: 'c1',
                options: {
                    tail: 7,
                    timestamps: true,
                    since: '1767225600',
                },
            },
        ])
    })

    it('derives level from text and stream from the engine framing', async () => {
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engineOver({
                containers: [container({ names: [] })],
                framesById: {
                    c1: [
                        frame('stderr', 'WARN slow'),
                        frame('stdout', 'error: boom'),
                        frame('stdout', 'ready'),
                    ],
                },
            })
        )

        expect(page.lines.map((line) => [line.stream, line.level])).toEqual([
            ['stderr', 'warn'],
            ['stdout', 'error'],
            ['stdout', 'info'],
        ])
        // No names on the engine summary: the contract still names the
        // container, falling back to its id.
        expect(page.lines.every((line) => line.containerName === 'c1')).toBe(
            true
        )
    })

    it('uses the engine timestamp when present and the read time otherwise', async () => {
        const before = Date.now()
        const page = await run(
            [],
            new RuntimeService.live().logs('dep-1', { limit: 10 }),
            engineOver({
                containers: [container()],
                framesById: {
                    c1: [
                        frame(
                            'stdout',
                            '2026-05-05T05:05:05.123456789Z stamped'
                        ),
                        frame('stdout', 'unstamped'),
                    ],
                },
            })
        )
        const after = Date.now()

        const stamped = page.lines.find((line) => line.text === 'stamped')
        const plain = page.lines.find((line) => line.text === 'unstamped')
        expect(stamped?.at).toBe('2026-05-05T05:05:05.123Z')
        const plainAt = Date.parse(plain?.at ?? '')
        expect(plainAt).toBeGreaterThanOrEqual(before)
        expect(plainAt).toBeLessThanOrEqual(after)
        // The engine-stamped line sorts before the read-time fallback.
        expect(page.lines.map((line) => line.text)).toEqual([
            'stamped',
            'unstamped',
        ])
    })

    it("follows only the caller deployment's containers with the replay window", async () => {
        const logCalls: LogCall[] = []
        const engine = engineOver({
            containers: [
                container({ id: 'c1' }),
                container({
                    id: 'c2',
                    labels: { 'deployer.deployment_id': 'dep-2' },
                }),
            ],
            streamsById: {
                c1: () =>
                    framesOf(
                        frame('stdout', '2026-01-01T00:00:00.000Z first'),
                        frame('stdout', '2026-01-01T00:00:01.000Z second')
                    ),
                c2: () =>
                    framesOf(frame('stdout', '2026-01-01T00:00:00.000Z other')),
            },
            logCalls,
        })

        const lines = await collect(
            await run(
                [],
                new RuntimeService.live().streamLogs('dep-1', {
                    tail: 5,
                    since: new Date('2026-01-01T00:00:00.999Z'),
                }),
                engine
            )
        )

        expect(lines.map((line) => line.text)).toEqual(['first', 'second'])
        expect(lines.every((line) => line.containerId === 'c1')).toBe(true)
        expect(logCalls).toEqual([
            {
                id: 'c1',
                options: {
                    follow: true,
                    timestamps: true,
                    tail: 5,
                    since: '1767225600',
                },
            },
        ])
    })

    it('returns an iterator that ends immediately when the deployment has no containers here', async () => {
        const logCalls: LogCall[] = []
        const lines = await collect(
            await run(
                [],
                new RuntimeService.live().streamLogs('dep-1', { tail: 10 }),
                engineOver({
                    containers: [
                        container({
                            id: 'c1',
                            labels: { 'deployer.deployment_id': 'dep-2' },
                        }),
                        container({ id: 'c2', labels: {} }),
                    ],
                    logCalls,
                })
            )
        )

        expect(lines).toEqual([])
        expect(logCalls).toEqual([])
    })

    it('closes the streams it already opened when another open fails', async () => {
        const closed: string[] = []

        const openedStream = (): AsyncGenerator<LogFrame> => {
            async function* frames(): AsyncGenerator<LogFrame> {
                try {
                    await Promise.resolve()
                    yield frame('stdout', '2026-01-01T00:00:00.000Z first')
                } finally {
                    closed.push('c1')
                }
            }
            const iterator = frames()
            // The engine delivers as soon as a stream opens, so this reader is
            // suspended at its first `yield` when the other open fails.
            void iterator.next()
            return iterator
        }

        const error = await run(
            [],
            Effect.flip(
                new RuntimeService.live().streamLogs('dep-1', { tail: 1 })
            ),
            engineOver({
                containers: [container({ id: 'c1' }), container({ id: 'c2' })],
                streamsById: { c1: openedStream },
                failedIds: ['c2'],
            })
        )

        await eventually(() => closed.includes('c1'))

        expect(error).toBeInstanceOf(DockerEngineError)
        expect(error.message).toBe('boom')
        expect(closed).toEqual(['c1'])
    })

    it('computes CPU percent from the two samples and rounds to two decimals, sorted by container name', async () => {
        const snapshot = await run(
            [],
            new RuntimeService.live().metrics('dep-1'),
            engineOver({
                containers: [
                    container({ id: 'c2', names: ['web.2'] }),
                    container({ id: 'c1', names: ['api.1'] }),
                ],
                samplesById: {
                    c1: statsPayload({
                        totalUsage: 112.345,
                        previousTotalUsage: 100,
                        systemUsage: 1000,
                        previousSystemUsage: 900,
                        usage: 2048,
                        limit: 4096,
                    }),
                    c2: statsPayload({
                        totalUsage: 150,
                        previousTotalUsage: 100,
                        systemUsage: 1000,
                        previousSystemUsage: 900,
                        usage: 1024,
                        limit: 4096,
                    }),
                },
            })
        )

        expect(
            snapshot.containers.map((sample) => sample.containerName)
        ).toEqual(['api.1', 'web.2'])
        expect(snapshot.containers[0]).toMatchObject({
            cpuUsage: 12.35,
            memoryUsage: 2048,
            memoryLimit: 4096,
        })
        expect(snapshot.containers[1]?.cpuUsage).toBe(50)
        for (const sample of snapshot.containers) {
            expect(sample.at).toBe(snapshot.at)
        }
        expect(Number.isNaN(Date.parse(snapshot.at))).toBe(false)
    })

    it('omits a container whose stats read fails', async () => {
        const calls: string[] = []
        const snapshot = await run(
            [],
            new RuntimeService.live().metrics('dep-1'),
            engineOver({
                containers: [
                    container({ id: 'c1', names: ['api.1'] }),
                    container({ id: 'c2', names: ['web.1'] }),
                ],
                samplesById: {
                    c1: statsPayload({
                        totalUsage: 150,
                        previousTotalUsage: 100,
                        systemUsage: 1000,
                        previousSystemUsage: 900,
                    }),
                },
                statsCalls: calls,
            })
        )

        expect(snapshot.containers.map((sample) => sample.containerId)).toEqual(
            ['c1']
        )
        expect(calls.sort()).toEqual(['c1', 'c2'])
    })

    it('answers an empty snapshot without reading stats when the deployment has no containers on this node', async () => {
        const calls: string[] = []
        const snapshot = await run(
            [],
            new RuntimeService.live().metrics('dep-1'),
            engineOver({
                containers: [
                    container({
                        id: 'c1',
                        labels: { 'deployer.deployment_id': 'dep-2' },
                    }),
                    container({ id: 'c2', labels: {} }),
                ],
                statsCalls: calls,
            })
        )

        expect(snapshot.containers).toEqual([])
        expect(calls).toEqual([])
        expect(Number.isNaN(Date.parse(snapshot.at))).toBe(false)
    })

    it('answers an empty snapshot when every stats read fails', async () => {
        const snapshot = await run(
            [],
            new RuntimeService.live().metrics('dep-1'),
            engineOver({
                containers: [
                    container({ id: 'c1', names: ['api.1'] }),
                    container({ id: 'c2', names: ['api.2'] }),
                ],
                samplesById: { c1: null, c2: null },
            })
        )

        expect(snapshot.containers).toEqual([])
    })
})
