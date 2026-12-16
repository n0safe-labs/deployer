import { getEventMeta } from '@orpc/server'
import { Effect, Stream } from 'effect'
import { Observable } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { ServiceObservabilityMetricSample } from '@deployer/bff-contracts'
import type {
    DockerContainerLogEntry,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ServiceObservabilityClientsPort } from '../service-observability.clients.port'

import { ServiceObservabilityService } from './service-observability.service'

import type { ScreenReadServiceShape } from '../../../shared/screen-read/services/screen-read.service'

/**
 * Deployment scope for the log and metric tabs.
 *
 * A release page asks for ONE deployment's replicas, but the runtime only knows the service
 * on the list call it gets by id. The BFF narrows the inventory by `managedDeploymentId` and
 * keeps the old service-only query when the caller names no deployment. These cases pin that
 * filter, the container selection on top of it, and the live stream's container set.
 *
 * The fake inventory applies the filter it receives, like the runtime does, so a filter the
 * service forgot would show up as extra containers rather than a missed assertion.
 */
const SERVICE_ID = 'ea51d504-a0c0-46a7-a855-3a96ce52b854'
const DEPLOYMENT_ID = 'd10a628f-afad-4c8b-b77d-0d5ba4534430'
const PREVIOUS_DEPLOYMENT_ID = '7b1e2f3a-4c5d-4e6f-8a9b-0c1d2e3f4a5b'

const REPLICA_A = 'replica-a'
const REPLICA_B = 'replica-b'
const PREVIOUS_REPLICA = 'replica-previous'

type FixtureContainer = {
    id: string
    name: string
    serviceId: string
    managedDeploymentId: string | null
    status: 'running'
    health: 'healthy'
    restartCount: number
    startedAt: string | null
}

const CONTAINERS: readonly FixtureContainer[] = [
    {
        id: REPLICA_A,
        name: 'api-1',
        serviceId: SERVICE_ID,
        managedDeploymentId: DEPLOYMENT_ID,
        status: 'running',
        health: 'healthy',
        restartCount: 0,
        startedAt: '2026-12-08T10:00:00.000Z',
    },
    {
        id: REPLICA_B,
        name: 'api-2',
        serviceId: SERVICE_ID,
        managedDeploymentId: DEPLOYMENT_ID,
        status: 'running',
        health: 'healthy',
        restartCount: 0,
        startedAt: '2026-12-08T10:00:00.000Z',
    },
    {
        id: PREVIOUS_REPLICA,
        name: 'api-old',
        serviceId: SERVICE_ID,
        managedDeploymentId: PREVIOUS_DEPLOYMENT_ID,
        status: 'running',
        health: 'healthy',
        restartCount: 0,
        startedAt: '2026-12-07T09:00:00.000Z',
    },
]

type InventoryFilter = {
    serviceId: { operator: 'eq'; value: string }
    managedDeploymentId?: { operator: 'eq'; value: string }
}

function selectFixtures(
    filter: InventoryFilter,
    containers: readonly FixtureContainer[]
): FixtureContainer[] {
    return containers.filter(
        (container) =>
            container.serviceId === filter.serviceId.value &&
            (filter.managedDeploymentId === undefined ||
                container.managedDeploymentId ===
                    filter.managedDeploymentId.value)
    )
}

function logEntry(
    id: string,
    containerId: string,
    at: string
): DockerContainerLogEntry {
    return {
        id,
        timestamp: at,
        stream: 'stdout',
        level: 'info',
        message: `${containerId} line ${id}`,
    }
}

function metricEvent(
    containerId: string,
    containerName: string
): DockerRuntimeEvent {
    return {
        type: 'docker_event',
        source: 'container',
        action: 'metrics',
        actorId: null,
        actorAttributes: {},
        scope: null,
        from: null,
        eventId: null,
        nodeId: null,
        timestamp: '2026-12-08T12:00:00.000Z',
        timestampNano: null,
        raw: {},
        payload: {
            containerId,
            containerName,
            image: null,
            exitCode: null,
            signal: null,
            metrics: {
                at: '2026-12-08T12:00:00.000Z',
                cpu: containerId === REPLICA_B ? 42 : 10,
                memory: 20,
                networkRxKb: 1,
                networkTxKb: 2,
                ioReadKb: 3,
                ioWriteKb: 4,
            },
            metricsSource: 'systeminformation',
        },
    }
}

function sourceOf<T>(values: readonly T[]): Observable<T> {
    return new Observable<T>((subscriber) => {
        for (const value of values) subscriber.next(value)
        subscriber.complete()
    })
}

function makeService(
    options: {
        containers?: readonly FixtureContainer[]
        entries?: Readonly<Record<string, readonly DockerContainerLogEntry[]>>
        events?: readonly DockerRuntimeEvent[]
        list?: ReturnType<typeof vi.fn>
        findService?: ReturnType<typeof vi.fn>
        nodes?: readonly { nodeId: string; hostname: string }[]
        logsPage?: unknown
        durableStream?: ReturnType<typeof vi.fn>
    } = {}
) {
    const fixtures = options.containers ?? CONTAINERS
    const entries = options.entries ?? {}
    const events = options.events ?? []
    const findService: ReturnType<typeof vi.fn> =
        options.findService ??
        vi.fn(() => Effect.succeed({ id: SERVICE_ID, name: 'api' }))

    const list =
        options.list ??
        vi.fn((input: { query: { filter: InventoryFilter } }) =>
            Effect.succeed({
                data: selectFixtures(input.query.filter, fixtures),
            })
        )
    const logsList = vi.fn((input: { query: { containerId: string } }) =>
        Effect.succeed({
            generatedAt: '2026-12-08T12:00:00.000Z',
            entries: entries[input.query.containerId] ?? [],
        })
    )
    const logsStream = vi.fn((input: { query: { containerId: string } }) =>
        Effect.succeed(sourceOf(entries[input.query.containerId] ?? []))
    )
    const runtimeStream = vi.fn(
        (input: {
            query: { filter: { containerId: { value: readonly string[] } } }
        }) =>
            Effect.succeed(
                sourceOf(
                    events.filter(
                        (event) =>
                            event.source === 'container' &&
                            event.payload.containerId !== null &&
                            input.query.filter.containerId.value.includes(
                                event.payload.containerId
                            )
                    )
                )
            )
    )

    const listNodes = vi.fn(() =>
        Effect.succeed(
            options.nodes ?? [
                { nodeId: 'node-a', hostname: 'alpha' },
                { nodeId: 'node-b', hostname: 'beta' },
            ]
        )
    )
    const logs = vi.fn(() =>
        Effect.succeed(
            options.logsPage ?? {
                lines: [],
                nextCursor: null,
                truncated: false,
                retentionFrom: '2026-12-08T00:00:00.000Z',
                generatedAt: '2026-12-08T12:00:00.000Z',
            }
        )
    )
    const stream =
        options.durableStream ??
        vi.fn(() => Effect.fail(new Error('durable stream not configured')))
    const effectFor = vi.fn(() => ({
        containers: {
            list,
            logs: { list: logsList },
            streams: { logs: logsStream },
        },
        runtime: { stream: runtimeStream },
        logs,
        listNodes,
        stream,
    }))

    const reads = { findService } as unknown as ScreenReadServiceShape

    const service = provideTo(
        new ServiceObservabilityService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(ServiceObservabilityClientsPort, {
                    effectFor,
                } as unknown as ServiceObservabilityClientsPort['Service']),
                Effect.provideService(ScreenReadService, reads)
            )
    )

    return {
        service: service as unknown as {
            logs: (input: {
                serviceId: string
                deploymentId?: string
                containers?: readonly string[]
                limit: number
            }) => Effect.Effect<{
                serviceName: string | null
                containers: readonly { id: string; name: string }[]
                lines: readonly { containerId: string }[]
                notChecked: readonly string[]
                denied: readonly string[]
            }>
            // The service gate (`findService`) fails the effect before a stream
            // exists, so the error channel is no longer `never`.
            logsStream: (input: {
                serviceId: string
                deploymentId?: string
                containers?: readonly string[]
            }) => Effect.Effect<
                Stream.Stream<{ containerId: string; id: string }>,
                unknown
            >
            logsHistory: (input: {
                serviceId: string
                nodeId?: string
                limit: number
            }) => Effect.Effect<
                {
                    lines: readonly { containerId: string }[]
                },
                unknown
            >
            metrics: (input: {
                serviceId: string
                deploymentId?: string
                containers?: readonly string[]
            }) => Effect.Effect<{
                containers: readonly {
                    id: string
                    name: string
                    sample: { cpu: number } | null
                }[]
                notChecked: readonly string[]
                denied: readonly string[]
            }>
            metricsStream: (input: {
                serviceId: string
                deploymentId?: string
                containers?: readonly string[]
            }) => Effect.Effect<
                Stream.Stream<ServiceObservabilityMetricSample>,
                unknown
            >
        },
        list,
        logsList,
        logsStream,
        runtimeStream,
        findService,
        logs,
        listNodes,
        stream,
    }
}

describe('logs', () => {
    it('adds the managedDeploymentId filter when a deployment is named', async () => {
        const { service, list, logsList } = makeService({
            entries: {
                [REPLICA_A]: [
                    logEntry('1', REPLICA_A, '2026-12-08T12:00:00.000Z'),
                ],
                [REPLICA_B]: [
                    logEntry('1', REPLICA_B, '2026-12-08T12:00:01.000Z'),
                ],
                [PREVIOUS_REPLICA]: [
                    logEntry('1', PREVIOUS_REPLICA, '2026-12-08T12:00:02.000Z'),
                ],
            },
        })

        const result = await Effect.runPromise(
            service.logs({
                serviceId: SERVICE_ID,
                deploymentId: DEPLOYMENT_ID,
                limit: 100,
            })
        )

        expect(list).toHaveBeenCalledWith({
            query: {
                limit: 200,
                offset: 0,
                filter: {
                    serviceId: { operator: 'eq', value: SERVICE_ID },
                    managedDeploymentId: {
                        operator: 'eq',
                        value: DEPLOYMENT_ID,
                    },
                },
            },
        })
        expect(result.containers.map((container) => container.name)).toEqual([
            'api-1',
            'api-2',
        ])
        expect(result.lines.map((line) => line.containerId)).toEqual([
            REPLICA_A,
            REPLICA_B,
        ])
        expect(logsList).toHaveBeenCalledTimes(2)
        expect(result.notChecked).toEqual([])
        expect(result.denied).toEqual([])
    })

    it('sends only the service filter when no deployment is named', async () => {
        const { service, list } = makeService()

        await Effect.runPromise(
            service.logs({ serviceId: SERVICE_ID, limit: 100 })
        )

        const [{ query }] = list.mock.calls[0] as [
            { query: { filter: InventoryFilter } },
        ]
        expect(query.filter).toEqual({
            serviceId: { operator: 'eq', value: SERVICE_ID },
        })
        expect(query.filter).not.toHaveProperty('managedDeploymentId')
    })

    it('narrows the deployment scope further to the named containers', async () => {
        const { service, logsList } = makeService({
            entries: {
                [REPLICA_B]: [
                    logEntry('1', REPLICA_B, '2026-12-08T12:00:00.000Z'),
                ],
            },
        })

        const result = await Effect.runPromise(
            service.logs({
                serviceId: SERVICE_ID,
                deploymentId: DEPLOYMENT_ID,
                containers: ['api-2'],
                limit: 100,
            })
        )

        expect(result.containers.map((container) => container.id)).toEqual([
            REPLICA_B,
        ])
        expect(logsList).toHaveBeenCalledTimes(1)
        expect(logsList).toHaveBeenCalledWith({
            query: { containerId: REPLICA_B, tail: 100 },
        })
    })

    it('treats an empty replica set as an empty answer, not a failed block', async () => {
        const { service } = makeService({ containers: [] })

        const result = await Effect.runPromise(
            service.logs({
                serviceId: SERVICE_ID,
                deploymentId: DEPLOYMENT_ID,
                limit: 100,
            })
        )

        expect(result.containers).toEqual([])
        expect(result.lines).toEqual([])
        expect(result.notChecked).toEqual([])
        expect(result.denied).toEqual([])
    })

    it('names a failed container list in notChecked, not denied', async () => {
        const { service } = makeService({
            list: vi.fn(() => Effect.fail(new Error('runtime unavailable'))),
        })

        const result = await Effect.runPromise(
            service.logs({
                serviceId: SERVICE_ID,
                deploymentId: DEPLOYMENT_ID,
                limit: 100,
            })
        )

        expect(result.notChecked).toEqual(['containers'])
        expect(result.denied).toEqual([])
    })
})

describe('tenant gate', () => {
    it('fails the log read instead of falling through when findService is refused', async () => {
        const { service, findService, list, logsList } = makeService()
        findService.mockReturnValue(Effect.fail(new Error('Service not found')))

        await expect(
            Effect.runPromise(
                service.logs({ serviceId: SERVICE_ID, limit: 100 })
            )
        ).rejects.toThrow('Service not found')

        expect(findService).toHaveBeenCalledWith(SERVICE_ID)
        // No runtime data may be read after the refusal: not the container
        // inventory, and not one line.
        expect(list).not.toHaveBeenCalled()
        expect(logsList).not.toHaveBeenCalled()
    })

    it('refuses a log stream for a service findService rejects, before subscribing', async () => {
        const { service, findService, list, logsStream } = makeService()
        findService.mockReturnValue(Effect.fail(new Error('Service not found')))

        await expect(
            Effect.runPromise(service.logsStream({ serviceId: SERVICE_ID }))
        ).rejects.toThrow('Service not found')

        expect(list).not.toHaveBeenCalled()
        expect(logsStream).not.toHaveBeenCalled()
    })

    it('refuses a metrics stream for a service findService rejects, before subscribing', async () => {
        const { service, findService, list, runtimeStream } = makeService()
        findService.mockReturnValue(Effect.fail(new Error('Service not found')))

        await expect(
            Effect.runPromise(service.metricsStream({ serviceId: SERVICE_ID }))
        ).rejects.toThrow('Service not found')

        expect(list).not.toHaveBeenCalled()
        expect(runtimeStream).not.toHaveBeenCalled()
    })

    it('still serves a same-organization service', async () => {
        const { service, findService, list } = makeService()

        const result = await Effect.runPromise(
            service.logs({ serviceId: SERVICE_ID, limit: 100 })
        )

        expect(findService).toHaveBeenCalledWith(SERVICE_ID)
        expect(list).toHaveBeenCalledTimes(1)
        expect(result.serviceName).toBe('api')
    })
})

describe('logsStream', () => {
    it('subscribes only to the deployment replicas, then to the selected one', async () => {
        const { service, list, logsStream } = makeService({
            entries: {
                [REPLICA_A]: [
                    logEntry('1', REPLICA_A, '2026-12-08T12:00:00.000Z'),
                ],
                [REPLICA_B]: [
                    logEntry('1', REPLICA_B, '2026-12-08T12:00:01.000Z'),
                ],
            },
        })

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logsStream({
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                    containers: ['api-1'],
                }),
                (stream) => Stream.runCollect(stream)
            )
        )

        expect(list).toHaveBeenCalledWith({
            query: {
                limit: 200,
                offset: 0,
                filter: {
                    serviceId: { operator: 'eq', value: SERVICE_ID },
                    managedDeploymentId: {
                        operator: 'eq',
                        value: DEPLOYMENT_ID,
                    },
                },
            },
        })
        expect(logsStream).toHaveBeenCalledTimes(1)
        expect(logsStream).toHaveBeenCalledWith({
            query: { containerId: REPLICA_A },
        })
        expect([...lines].map((line) => line.containerId)).toEqual([REPLICA_A])
        // The line id travels as the SSE event id, so a reconnect can resume with
        // `Last-Event-ID` instead of replaying the merged stream.
        expect(getEventMeta([...lines][0])).toEqual({ id: `${REPLICA_A}:1` })
    })

    it('refuses a service the caller cannot read', async () => {
        const denied = new Error('not a member of this project')
        const { service, list, findService } = makeService({
            findService: vi.fn(() => Effect.fail(denied)),
        })

        await expect(
            Effect.runPromise(service.logsStream({ serviceId: SERVICE_ID }))
        ).rejects.toBe(denied)

        expect(findService).toHaveBeenCalledWith(SERVICE_ID)
        expect(list).not.toHaveBeenCalled()
    })

    it('checks access before listing containers', async () => {
        const { service, list, findService } = makeService()

        await Effect.runPromise(
            Effect.flatMap(
                service.logsStream({ serviceId: SERVICE_ID }),
                (stream) => Stream.runDrain(stream)
            )
        )

        expect(findService).toHaveBeenCalledWith(SERVICE_ID)
        expect(list).toHaveBeenCalledTimes(1)
        // `invocationCallOrder` is sparse-typed; the defaults keep the comparison
        // honest without a non-null assertion (a missing call sorts as 0 / +∞).
        const accessOrder = findService.mock.invocationCallOrder[0] ?? 0
        const listOrder =
            list.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY
        expect(accessOrder).toBeLessThan(listOrder)
    })
})

describe('metrics', () => {
    it('sends only the service filter when no deployment is named', async () => {
        const { service, list } = makeService()

        const result = await Effect.runPromise(
            service.metrics({ serviceId: SERVICE_ID })
        )

        expect(list).toHaveBeenCalledWith({
            query: {
                limit: 200,
                offset: 0,
                filter: {
                    serviceId: { operator: 'eq', value: SERVICE_ID },
                },
            },
        })
        expect(result.notChecked).toEqual([])
        expect(result.denied).toEqual([])
    })

    it('keeps the containers selection on top of the service scope', async () => {
        const { service } = makeService({
            events: [metricEvent(REPLICA_B, 'api-2')],
        })

        const result = await Effect.runPromise(
            service.metrics({
                serviceId: SERVICE_ID,
                containers: ['api-2'],
            })
        )

        expect(result.containers.map((container) => container.name)).toEqual([
            'api-2',
        ])
        expect(result.containers[0]?.sample?.cpu).toBe(42)
    })
})

describe('metricsStream', () => {
    it('scopes the list and the live feed to one deployment', async () => {
        const { service, list, runtimeStream } = makeService({
            events: [
                metricEvent(REPLICA_A, 'api-1'),
                metricEvent(REPLICA_B, 'api-2'),
                metricEvent(PREVIOUS_REPLICA, 'api-old'),
            ],
        })

        const samples = await Effect.runPromise(
            Effect.flatMap(
                service.metricsStream({
                    serviceId: SERVICE_ID,
                    deploymentId: DEPLOYMENT_ID,
                }),
                (stream) => Stream.runCollect(stream)
            )
        )

        expect(list).toHaveBeenCalledWith({
            query: {
                limit: 200,
                offset: 0,
                filter: {
                    serviceId: { operator: 'eq', value: SERVICE_ID },
                    managedDeploymentId: {
                        operator: 'eq',
                        value: DEPLOYMENT_ID,
                    },
                },
            },
        })
        expect(runtimeStream).toHaveBeenCalledWith({
            query: {
                filter: {
                    source: { operator: 'eq', value: 'container' },
                    action: { operator: 'eq', value: 'metrics' },
                    containerId: {
                        operator: 'in',
                        value: [REPLICA_A, REPLICA_B],
                    },
                },
            },
        })
        // The fake feed carries a sample for the previous release too, but the service asked
        // the runtime for this deployment's replica ids only; a release tab cannot show another
        // release's line.
        expect([...samples].map((sample) => sample.containerId)).toEqual([
            REPLICA_A,
            REPLICA_B,
        ])
    })

    it('refuses a service the caller cannot read', async () => {
        const denied = new Error('not a member of this project')
        const { service, list, findService, runtimeStream } = makeService({
            findService: vi.fn(() => Effect.fail(denied)),
        })

        await expect(
            Effect.runPromise(service.metricsStream({ serviceId: SERVICE_ID }))
        ).rejects.toBe(denied)

        expect(findService).toHaveBeenCalledWith(SERVICE_ID)
        expect(list).not.toHaveBeenCalled()
        expect(runtimeStream).not.toHaveBeenCalled()
    })
})

describe('fleet-wide durable service logs and node attribution', () => {
    const durableLine = {
        type: 'line' as const,
        line: {
            id: '11111111-1111-4111-8111-111111111111',
            containerId: 'remote-container',
            containerName: 'api-remote',
            nodeId: 'node-b',
            serviceId: SERVICE_ID,
            deploymentId: null,
            projectId: null,
            environment: 'production',
            occurredAt: '2026-12-08T12:00:02.000Z',
            stream: 'stdout' as const,
            level: 'info' as const,
            message: 'from another node',
        },
    }

    it('streams persisted lines from the durable store even with no local containers, with node names', async () => {
        const durableStream = vi.fn((_input: unknown) =>
            Effect.succeed(sourceOf([durableLine]))
        )
        const { service } = makeService({ containers: [], durableStream })

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logsStream({ serviceId: SERVICE_ID }),
                (stream) => Stream.runCollect(stream)
            )
        )

        const durableCall = durableStream.mock.calls[0]?.[0] as
            | {
                  query?: {
                      serviceIds?: string[]
                      follow?: boolean
                      limit?: number
                  }
              }
            | undefined
        expect(durableCall?.query?.serviceIds).toEqual([SERVICE_ID])
        expect(durableCall?.query?.follow).toBe(true)
        expect(durableCall?.query?.limit).toBe(500)
        expect([...lines]).toHaveLength(1)
        expect([...lines][0]).toMatchObject({
            containerId: 'remote-container',
            nodeId: 'node-b',
            nodeName: 'beta',
            text: 'from another node',
        })
    })

    it('merges durable fleet lines with the local container live tail', async () => {
        const durableStream = vi.fn((_input: unknown) =>
            Effect.succeed(sourceOf([durableLine]))
        )
        const { service } = makeService({
            durableStream,
            entries: {
                [REPLICA_A]: [
                    logEntry('1', REPLICA_A, '2026-12-08T12:00:00.000Z'),
                ],
            },
            containers: CONTAINERS.slice(0, 1),
        })

        const lines = await Effect.runPromise(
            Effect.flatMap(
                service.logsStream({ serviceId: SERVICE_ID }),
                (stream) => Stream.runCollect(stream)
            )
        )
        expect([...lines].map((line) => line.containerId).sort()).toEqual(
            ['remote-container', REPLICA_A].sort()
        )
        const local = [...lines].find((line) => line.containerId === REPLICA_A)
        expect(local).toMatchObject({ nodeId: null, nodeName: null })
    })

    it('reads node attribution into history lines and forwards the node filter', async () => {
        const logsPage = {
            lines: [
                {
                    id: 'line-1',
                    containerId: 'c1',
                    containerName: 'api-1',
                    nodeId: 'node-b',
                    serviceId: SERVICE_ID,
                    deploymentId: null,
                    projectId: null,
                    environment: 'production',
                    occurredAt: '2026-12-08T12:00:02.000Z',
                    stream: 'stdout' as const,
                    level: 'info' as const,
                    message: 'persisted',
                },
            ],
            nextCursor: null,
            truncated: false,
            retentionFrom: '2026-12-01T12:00:00.000Z',
            generatedAt: '2026-12-08T12:00:03.000Z',
        }
        const { service, logs } = makeService({ logsPage })

        const history = await Effect.runPromise(
            service.logsHistory({
                serviceId: SERVICE_ID,
                nodeId: 'node-b',
                limit: 100,
            })
        )

        expect(logs).toHaveBeenCalledWith({
            query: {
                serviceId: SERVICE_ID,
                nodeId: 'node-b',
                limit: 100,
            },
        })
        expect(history.lines[0]).toMatchObject({
            nodeId: 'node-b',
            nodeName: 'beta',
            text: 'persisted',
        })
    })
})
