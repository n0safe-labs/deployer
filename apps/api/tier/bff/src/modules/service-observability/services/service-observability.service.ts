import { withEventMeta } from '@orpc/server'
import { Context, Duration, Effect, Result, Stream } from 'effect'

import type {
    ServiceObservabilityLogs,
    ServiceObservabilityLogsHistory,
    ServiceObservabilityMetrics,
    ServiceObservabilityMetricsHistory,
    ServiceObservabilitySample,
    ServiceObservabilityTraceResult,
} from '@deployer/bff-contracts'
import { clusterContract } from '@deployer/fleet-contracts'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import {
    dockerContract,
    observabilityContract,
} from '@deployer/runtime-contracts'
import type { LogsStreamEvent } from '@deployer/runtime-contracts/modules/logs'
import { logsContract as runtimeLogsServiceContract } from '@deployer/runtime-contracts/modules/logs'
import { serviceMetricHistoryRouter } from '@deployer/runtime-contracts/modules/observability/metrics-history'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ServiceObservabilityClientsPort } from '../service-observability.clients.port'
import {
    aggregateSamples,
    isDenial,
    toLiveMetricSample,
    toLogLine,
    toObservabilityContainer,
    toPersistedLogLine,
    toSample,
    type ObservabilityContainerSource,
} from '../service-observability.mappers'

import { runServiceTraceQuery } from './service-trace-query'

/** How long a metrics read waits for the live feed before answering with what it has. */
const SAMPLE_WAIT = Duration.seconds(3)

const CONTAINER_PAGE = 200

function now(): string {
    return new Date().toISOString()
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function unique(values: readonly string[]): string[] {
    return [...new Set(values)]
}

/** Resolve fleet node ids to display names; unavailable inventory yields an empty map. */
function fleetNodeNames(
    clients: ServiceObservabilityClientsPort['Service']
): Effect.Effect<ReadonlyMap<string, string>> {
    return Effect.suspend(() => {
        try {
            return clients
                .effectFor('fleet', clusterContract)
                .listNodes({ includeDown: true })
                .pipe(
                    Effect.map(
                        (nodes) =>
                            new Map(
                                nodes.map((node) => [
                                    node.nodeId,
                                    node.hostname !== ''
                                        ? node.hostname
                                        : node.nodeId.slice(0, 8),
                                ])
                            )
                    ),
                    Effect.catch(() =>
                        Effect.succeed(new Map<string, string>())
                    )
                )
        } catch {
            return Effect.succeed(new Map<string, string>())
        }
    })
}

/** The runtime's durable fleet-wide log stream, or an empty fallback when unavailable. */
function durableLogStream(
    clients: ServiceObservabilityClientsPort['Service'],
    query: {
        serviceIds: string[]
        deploymentId?: string
        containers?: string[]
        nodeId?: string
        since?: Date
        until?: Date
        after?: Date
        afterId?: string
        levels?: ('info' | 'warn' | 'error')[]
        streams?: ('stdout' | 'stderr')[]
        follow: boolean
        limit: number
    }
): Effect.Effect<Stream.Stream<LogsStreamEvent, unknown>> {
    return Effect.suspend(() => {
        try {
            const client = clients.effectFor(
                'runtime',
                runtimeLogsServiceContract
            )
            if (typeof client.stream !== 'function') {
                return Effect.succeed(Stream.empty)
            }
            return client.stream({ query }).pipe(
                Effect.map((observable) =>
                    Stream.fromAsyncIterable(
                        toAsyncIteratorFromObservable(observable),
                        (error) => error
                    )
                ),
                Effect.catch(() => Effect.succeed(Stream.empty))
            )
        } catch {
            return Effect.succeed(Stream.empty)
        }
    })
}

/**
 * Read one block, recording whether it failed or was refused. A refusal means another pair of
 * eyes can open it; a failure means the runtime itself did not answer.
 */
function readBlock<T extends string, A, E, R>(
    notChecked: T[],
    denied: T[],
    name: T,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A | null, never, R> {
    return Effect.matchEffect(effect, {
        onFailure: (error) => {
            if (isDenial(error)) {
                denied.push(name)
            } else {
                notChecked.push(name)
            }
            return Effect.as(
                Effect.logWarning(
                    `Observability block "${name}" not read: ${reasonOf(error)}`
                ),
                null
            )
        },
        onSuccess: (value) => Effect.succeed(value),
    })
}

/** The caller may name containers by engine id or by the name the operator sees. */
function selectContainers(
    containers: readonly ObservabilityContainerSource[],
    selected: readonly string[] | undefined
): ObservabilityContainerSource[] {
    if (selected === undefined || selected.length === 0) {
        return [...containers]
    }
    const wanted = new Set(selected.map((value) => value.toLowerCase()))
    return containers.filter(
        (container) =>
            wanted.has(container.id.toLowerCase()) ||
            wanted.has(container.name.toLowerCase())
    )
}

/** The containers a read may look at: the service's, narrowed to one deployment when named. */
type ContainerScope = {
    serviceId: string
    deploymentId?: string | undefined
}

/**
 * One inventory filter, built once for every tab.
 *
 * A release page needs its OWN replicas, and the runtime records that link on the container
 * (`managedDeploymentId`), so the BFF narrows there instead of guessing by name. Absent the
 * deployment, only the service filter is sent: the old behaviour, unchanged.
 */
function containerListFilter(scope: ContainerScope): {
    serviceId: { operator: 'eq'; value: string }
    managedDeploymentId?: { operator: 'eq'; value: string }
} {
    return {
        serviceId: { operator: 'eq', value: scope.serviceId },
        ...(scope.deploymentId === undefined
            ? {}
            : {
                  managedDeploymentId: {
                      operator: 'eq' as const,
                      value: scope.deploymentId,
                  },
              }),
    }
}

class ServiceObservabilityServiceImpl {
    /** The service's containers plus the merged tail of their recent output. */
    logs(input: {
        serviceId: string
        deploymentId?: string | undefined
        containers?: readonly string[] | undefined
        nodeId?: string | undefined
        since?: Date | undefined
        limit: number
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: string[] = []
            const denied: string[] = []

            // The service lookup is the tenancy gate: a refused read (another
            // organization's service, or no project role) FAILS the procedure.
            // It must never be folded into `notChecked` and fall through to the
            // containers, which would return runtime data for a service the
            // caller may not see.
            const service = yield* screenRead.findService(input.serviceId)

            const [page] = yield* Effect.all(
                [
                    readBlock(
                        notChecked,
                        denied,
                        'containers',
                        docker.containers.list({
                            query: {
                                limit: CONTAINER_PAGE,
                                offset: 0,
                                filter: containerListFilter(input),
                            },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const containers = selectContainers(
                page?.data ?? [],
                input.containers
            )
            const pages = yield* Effect.all(
                containers.map((container) =>
                    readBlock(
                        notChecked,
                        denied,
                        container.name,
                        docker.containers.logs.list({
                            query: {
                                containerId: container.id,
                                tail: input.limit,
                                ...(input.since === undefined
                                    ? {}
                                    : { since: input.since }),
                            },
                        })
                    )
                ),
                { concurrency: 4 }
            )

            const lines = pages
                .flatMap((snapshot, index) => {
                    const container = containers[index]
                    return container === undefined
                        ? []
                        : (snapshot?.entries ?? []).map((entry) =>
                              toLogLine(container, entry)
                          )
                })
                .filter(
                    (line) =>
                        input.nodeId === undefined ||
                        line.nodeId === input.nodeId
                )
                .sort((left, right) => left.at.localeCompare(right.at))
                .slice(-input.limit)

            const result: ServiceObservabilityLogs = {
                serviceName: service?.name ?? null,
                containers: containers.map(toObservabilityContainer),
                lines,
                notChecked: unique(notChecked),
                denied: unique(denied),
                generatedAt: now(),
            }
            return result
        })
    }

    /**
     * The persisted history of one service.
     *
     * The runtime store keeps lines after their container is gone; this read composes
     * that page with the same line shape the live tail uses. A failed or refused read
     * leaves `lines` empty and says which source it was, never a healthy empty page.
     */
    logsHistory(input: {
        serviceId: string
        deploymentId?: string | undefined
        environment?: string | undefined
        nodeId?: string | undefined
        containers?: readonly string[] | undefined
        levels?: readonly ('info' | 'warn' | 'error')[] | undefined
        search?: string | undefined
        since?: Date | undefined
        until?: Date | undefined
        before?: Date | undefined
        limit: number
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            // The history read must pass the same tenancy gate as the live tabs:
            // resolving the service asserts the caller's project role.
            yield* screenRead.findService(input.serviceId)
            const runtime = clients.effectFor('runtime', observabilityContract)
            const nodeNames = yield* fleetNodeNames(clients)
            const notChecked: string[] = []
            const denied: string[] = []
            const page = yield* readBlock(
                notChecked,
                denied,
                'logs',
                runtime.logs({
                    query: {
                        serviceId: input.serviceId,
                        ...(input.nodeId === undefined
                            ? {}
                            : { nodeId: input.nodeId }),
                        ...(input.deploymentId === undefined
                            ? {}
                            : { deploymentId: input.deploymentId }),
                        ...(input.environment === undefined
                            ? {}
                            : { environment: input.environment }),
                        ...(input.containers === undefined
                            ? {}
                            : { containers: [...input.containers] }),
                        ...(input.levels === undefined
                            ? {}
                            : { levels: [...input.levels] }),
                        ...(input.search === undefined
                            ? {}
                            : { search: input.search }),
                        ...(input.since === undefined
                            ? {}
                            : { since: input.since }),
                        ...(input.until === undefined
                            ? {}
                            : { until: input.until }),
                        ...(input.before === undefined
                            ? {}
                            : { before: input.before }),
                        limit: input.limit,
                    },
                })
            )
            const result: ServiceObservabilityLogsHistory = {
                lines: (page?.lines ?? []).map((line) =>
                    toPersistedLogLine(
                        line,
                        line.nodeId === null
                            ? null
                            : (nodeNames.get(line.nodeId) ?? null)
                    )
                ),
                nextCursor: page?.nextCursor ?? null,
                truncated: page?.truncated ?? false,
                retentionFrom: page?.retentionFrom ?? now(),
                notChecked: unique(notChecked),
                denied: unique(denied),
                generatedAt: page?.generatedAt ?? now(),
            }
            return result
        })
    }

    /**
     * Persisted fleet-wide lines plus the local container live tail.
     *
     * The durable half streams rows from the runtime's `runtime_logs` store across every node
     * (with node attribution), so a service whose replicas live on another node still streams.
     * The Docker container tail remains the freshest local tail when this node's engine has
     * the service's containers; a failure of that local source does not hide durable lines.
     */
    logsStream(input: {
        serviceId: string
        deploymentId?: string | undefined
        containers?: readonly string[] | undefined
        nodeId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            // Refuse a cross-organization service BEFORE opening any stream: a
            // stream has no later checkpoint at which to deny.
            yield* screenRead.findService(input.serviceId)
            const docker = clients.effectFor('runtime', dockerContract)
            const nodeNames = yield* fleetNodeNames(clients)
            const durable = (yield* durableLogStream(clients, {
                serviceIds: [input.serviceId],
                ...(input.deploymentId === undefined
                    ? {}
                    : { deploymentId: input.deploymentId }),
                ...(input.containers === undefined ||
                input.containers.length === 0
                    ? {}
                    : { containers: [...input.containers] }),
                ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
                follow: true,
                after: new Date(),
                limit: 500,
            })).pipe(
                Stream.filterMap((event) => {
                    if (event.type !== 'line') return Result.fail(undefined)
                    const line = toPersistedLogLine(
                        event.line,
                        event.line.nodeId === null
                            ? null
                            : (nodeNames.get(event.line.nodeId) ?? null)
                    )
                    return Result.succeed(withEventMeta(line, { id: line.id }))
                })
            )

            const page = yield* docker.containers
                .list({
                    query: {
                        limit: CONTAINER_PAGE,
                        offset: 0,
                        filter: containerListFilter(input),
                    },
                })
                .pipe(
                    Effect.catch(() => Effect.succeed({ data: [] as never[] }))
                )
            const containers = selectContainers(page.data, input.containers)
            if (containers.length === 0) {
                return durable
            }

            const localStreams = yield* Effect.all(
                containers.map((container) =>
                    Effect.map(
                        docker.containers.streams.logs({
                            query: { containerId: container.id },
                        }),
                        (observable) =>
                            Stream.fromAsyncIterable(
                                toAsyncIteratorFromObservable(observable),
                                (error) => error
                            ).pipe(
                                Stream.map((entry) => {
                                    // The line id is stable across reconnects, so emitting it as
                                    // the SSE event id lets `Last-Event-ID` resume the merged
                                    // stream instead of replaying from the start.
                                    const line = toLogLine(container, entry)
                                    return withEventMeta(line, { id: line.id })
                                })
                            )
                    )
                ),
                { concurrency: 'unbounded' }
            )
            return Stream.mergeAll([durable, ...localStreams], {
                concurrency: 'unbounded',
            })
        })
    }

    /**
     * The containers' status and the newest live sample of each, plus the aggregate.
     *
     * The runtime keeps no history, so this waits a bounded moment on the live Docker event
     * feed and returns what arrived. A container that produced no sample keeps `null`: the
     * screen says "no sample", never 0 %.
     */
    metrics(input: {
        serviceId: string
        deploymentId?: string | undefined
        containers?: readonly string[] | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: string[] = []
            const denied: string[] = []

            // The service lookup is the tenancy gate: a refused read (another
            // organization's service, or no project role) FAILS the procedure.
            // It must never be folded into `notChecked` and fall through to the
            // containers, which would return runtime data for a service the
            // caller may not see.
            const service = yield* screenRead.findService(input.serviceId)

            const [page] = yield* Effect.all(
                [
                    readBlock(
                        notChecked,
                        denied,
                        'containers',
                        docker.containers.list({
                            query: {
                                limit: CONTAINER_PAGE,
                                offset: 0,
                                filter: containerListFilter(input),
                            },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const containers = selectContainers(
                page?.data ?? [],
                input.containers
            )
            const names = new Map(
                containers.map((container) => [container.id, container.name])
            )
            const samples = new Map<string, ServiceObservabilitySample>()
            const running = containers.filter(
                (container) => container.status === 'running'
            )

            if (running.length > 0) {
                const events = yield* docker.runtime.stream({
                    query: {
                        filter: {
                            source: { operator: 'eq', value: 'container' },
                            action: { operator: 'eq', value: 'metrics' },
                            containerId: {
                                operator: 'in',
                                value: running.map((container) => container.id),
                            },
                        },
                    },
                })
                const stream = Stream.fromAsyncIterable(
                    toAsyncIteratorFromObservable(events),
                    (error) => error
                )
                yield* stream
                    .pipe(
                        Stream.filterMap((event) => {
                            const sample = toLiveMetricSample(names, event)
                            return sample === null
                                ? Result.fail(undefined)
                                : Result.succeed(sample)
                        }),
                        Stream.take(running.length),
                        Stream.runForEach((sample) =>
                            Effect.sync(() => {
                                samples.set(
                                    sample.containerId,
                                    toSample(sample)
                                )
                            })
                        )
                    )
                    .pipe(Effect.timeout(SAMPLE_WAIT), Effect.ignore)
            }

            const result: ServiceObservabilityMetrics = {
                serviceName: service?.name ?? null,
                aggregate: aggregateSamples(samples.values()),
                containers: containers.map((container) => ({
                    ...toObservabilityContainer(container),
                    sample: samples.get(container.id) ?? null,
                })),
                window: 'since this read',
                notChecked: unique(notChecked),
                denied: unique(denied),
                generatedAt: now(),
            }
            return result
        })
    }

    /**
     * Persisted per-service metric history (G09).
     *
     * The same tenancy gate as the live tabs (`findService`) runs before the
     * runtime read. The request organization is forwarded so the runtime query
     * is tenant-scoped; a failed/refused read leaves `buckets: []` with typed
     * `not_checked` and never a zero-filled series.
     */
    metricsHistory(input: {
        serviceId: string
        from: Date
        to: Date
        metric?: string | undefined
        environment?: string | undefined
        stepSeconds: number
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            yield* screenRead.findService(input.serviceId)
            const runtime = clients.effectFor(
                'runtime',
                serviceMetricHistoryRouter
            )
            const notChecked: string[] = []
            const denied: string[] = []
            const page = yield* readBlock(
                notChecked,
                denied,
                'metrics_history',
                runtime.history({
                    query: {
                        organizationId: currentOrganizationId(),
                        serviceId: input.serviceId,
                        ...(input.metric === undefined
                            ? {}
                            : { metric: input.metric }),
                        ...(input.environment === undefined
                            ? {}
                            : { environment: input.environment }),
                        from: input.from,
                        to: input.to,
                        stepSeconds: input.stepSeconds,
                        limit: 1_000,
                    },
                })
            )
            const result: ServiceObservabilityMetricsHistory = {
                serviceId: input.serviceId,
                metric: input.metric ?? null,
                environment: input.environment ?? null,
                source: page?.source ?? 'none',
                status:
                    page === null
                        ? 'not_checked'
                        : page.status === 'available' && page.buckets.length > 0
                          ? 'available'
                          : 'no_data',
                buckets: page?.buckets ?? [],
                from: input.from.toISOString(),
                to: input.to.toISOString(),
                retentionFrom: page?.retentionFrom ?? null,
                notChecked: unique(notChecked),
                denied: unique(denied),
                generatedAt: page?.generatedAt ?? now(),
            }
            return result
        })
    }

    /**
     * Service-scoped trace query (G09).
     *
     * The tenancy gate runs first (a cross-organization service is refused).
     * An absent `OBSERVABILITY_TRACE_QUERY_URL` returns the typed `unconfigured`
     * state naming the dependency/manual path; an upstream failure returns
     * `unavailable`; neither fabricates spans.
     */
    traceQuery(input: {
        serviceId: string
        service?: string | undefined
        operation?: string | undefined
        minDurationMs?: number | undefined
        from?: Date | undefined
        to?: Date | undefined
        limit: number
    }) {
        return Effect.gen(function* () {
            const screenRead = yield* ScreenReadService
            const service = yield* screenRead.findService(input.serviceId)
            const result: ServiceObservabilityTraceResult =
                yield* Effect.promise(() =>
                    runServiceTraceQuery({
                        serviceId: input.serviceId,
                        serviceName: service?.name ?? null,
                        query: {
                            ...(input.service === undefined
                                ? {}
                                : { service: input.service }),
                            ...(input.operation === undefined
                                ? {}
                                : { operation: input.operation }),
                            ...(input.minDurationMs === undefined
                                ? {}
                                : { minDurationMs: input.minDurationMs }),
                            ...(input.from === undefined
                                ? {}
                                : { from: input.from }),
                            ...(input.to === undefined ? {} : { to: input.to }),
                            limit: input.limit,
                        },
                    })
                )
            return result
        })
    }

    /** The service's (or one deployment's) live container samples, from subscription onwards. */
    metricsStream(input: {
        serviceId: string
        deploymentId?: string | undefined
        containers?: readonly string[] | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            // Same gate as `metrics`: refuse before subscribing to the feed.
            yield* screenRead.findService(input.serviceId)
            const docker = clients.effectFor('runtime', dockerContract)
            const page = yield* docker.containers.list({
                query: {
                    limit: CONTAINER_PAGE,
                    offset: 0,
                    filter: containerListFilter(input),
                },
            })
            const containers = selectContainers(page.data, input.containers)
            if (containers.length === 0) {
                return Stream.empty
            }

            const names = new Map(
                containers.map((container) => [container.id, container.name])
            )
            const events = yield* docker.runtime.stream({
                query: {
                    filter: {
                        source: { operator: 'eq', value: 'container' },
                        action: { operator: 'eq', value: 'metrics' },
                        containerId: {
                            operator: 'in',
                            value: containers.map((container) => container.id),
                        },
                    },
                },
            })
            return Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(
                Stream.filterMap((event) => {
                    const sample = toLiveMetricSample(names, event)
                    return sample === null
                        ? Result.fail(undefined)
                        : Result.succeed(sample)
                })
            )
        })
    }
}

export type ServiceObservabilityServiceShape = ServiceObservabilityServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class ServiceObservabilityService extends Context.Service<
    ServiceObservabilityService,
    ServiceObservabilityServiceShape
>()('bff/ServiceObservabilityService') {
    static readonly live = ServiceObservabilityServiceImpl
}
