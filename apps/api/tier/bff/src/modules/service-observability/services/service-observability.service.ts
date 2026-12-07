import { Context, Duration, Effect, Result, Stream } from 'effect'

import type {
    ServiceObservabilityLogs,
    ServiceObservabilityMetrics,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/utils/observable/contract'
import { dockerContract } from '@deployer/runtime-contracts'

import { ScreenReadService } from '../../shared/services/screen-read.service'
import {
    aggregateSamples,
    isDenial,
    toLiveMetricSample,
    toLogLine,
    toObservabilityContainer,
    toSample,
    type ObservabilityContainerSource,
} from '../service-observability.mappers'
import { ServiceObservabilityClientsPort } from '../service-observability.ports'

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

class ServiceObservabilityServiceImpl {
    /** The service's containers plus the merged tail of their recent output. */
    logs(input: {
        serviceId: string
        containers?: readonly string[] | undefined
        since?: Date | undefined
        limit: number
    }) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: string[] = []
            const denied: string[] = []

            const [service, page] = yield* Effect.all(
                [
                    readBlock(
                        notChecked,
                        denied,
                        'service',
                        screenRead.findService(input.serviceId)
                    ),
                    readBlock(
                        notChecked,
                        denied,
                        'containers',
                        docker.containers.list({
                            query: {
                                limit: CONTAINER_PAGE,
                                offset: 0,
                                filter: {
                                    serviceId: {
                                        operator: 'eq',
                                        value: input.serviceId,
                                    },
                                },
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

    /** Every selected container's live output, merged as it arrives. */
    logsStream(serviceId: string, selected: readonly string[] | undefined) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const page = yield* docker.containers.list({
                query: {
                    limit: CONTAINER_PAGE,
                    offset: 0,
                    filter: {
                        serviceId: { operator: 'eq', value: serviceId },
                    },
                },
            })
            const containers = selectContainers(page.data, selected)
            if (containers.length === 0) {
                return Stream.empty
            }

            const streams = yield* Effect.all(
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
                                Stream.map((entry) =>
                                    toLogLine(container, entry)
                                )
                            )
                    )
                ),
                { concurrency: 'unbounded' }
            )
            return Stream.mergeAll(streams, { concurrency: 'unbounded' })
        })
    }

    /**
     * The containers' status and the newest live sample of each, plus the aggregate.
     *
     * The runtime keeps no history, so this waits a bounded moment on the live Docker event
     * feed and returns what arrived. A container that produced no sample keeps `null`: the
     * screen says "no sample", never 0 %.
     */
    metrics(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const screenRead = yield* ScreenReadService
            const docker = clients.effectFor('runtime', dockerContract)
            const notChecked: string[] = []
            const denied: string[] = []

            const [service, page] = yield* Effect.all(
                [
                    readBlock(
                        notChecked,
                        denied,
                        'service',
                        screenRead.findService(serviceId)
                    ),
                    readBlock(
                        notChecked,
                        denied,
                        'containers',
                        docker.containers.list({
                            query: {
                                limit: CONTAINER_PAGE,
                                offset: 0,
                                filter: {
                                    serviceId: {
                                        operator: 'eq',
                                        value: serviceId,
                                    },
                                },
                            },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const containers = page?.data ?? []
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

    /** The service's live container samples, from subscription onwards. */
    metricsStream(serviceId: string) {
        return Effect.gen(function* () {
            const clients = yield* ServiceObservabilityClientsPort
            const docker = clients.effectFor('runtime', dockerContract)
            const page = yield* docker.containers.list({
                query: {
                    limit: CONTAINER_PAGE,
                    offset: 0,
                    filter: {
                        serviceId: { operator: 'eq', value: serviceId },
                    },
                },
            })
            if (page.data.length === 0) {
                return Stream.empty
            }

            const names = new Map(
                page.data.map((container) => [container.id, container.name])
            )
            const events = yield* docker.runtime.stream({
                query: {
                    filter: {
                        source: { operator: 'eq', value: 'container' },
                        action: { operator: 'eq', value: 'metrics' },
                        containerId: {
                            operator: 'in',
                            value: page.data.map((container) => container.id),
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
