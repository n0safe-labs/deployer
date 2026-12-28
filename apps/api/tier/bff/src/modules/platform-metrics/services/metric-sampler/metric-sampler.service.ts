import { hostname } from 'node:os'

import {
    Cause,
    Context,
    Duration,
    Effect,
    Option,
    Result,
    Schedule,
    Stream,
} from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'
import { dockerContract } from '@deployer/runtime-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { toLiveMetricSample } from '../../../service-observability/service-observability.mappers'
import {
    readObservabilityEnv,
    type ObservabilityEnv,
} from '../../observability/observability.env'
import { seriesKeyOf } from '../../observability/observability.model'
import { PlatformMetricsClientsPort } from '../../domain/platform-metrics.clients.port'
import {
    MetricStoreRepository,
    type MetricSampleWrite,
} from '../../repositories/metric-store.repository'
import {
    PlatformMetricsRepository,
    type PlatformMetricsRepositoryShape,
} from '../../repositories/platform-metrics.repository'

import { MetricStoreService } from '../metric-store/metric-store.service'

/**
 * The metric sampler.
 *
 * ── WHY THE DB BASELINE COMES FIRST ────────────────────────────────────────
 * Container metrics need a runtime credential, and a background tick has no
 * request identity: `svc-runtime` refuses `requireAuth` procedures that are not
 * called for a user, and the BFF container has no Docker socket. Failing every
 * tick would leave the store empty and the status dishonest. So each tick first
 * records PLATFORM series it can read itself — deployment counts, queue depth
 * and inventory — with `source: 'system'`. Those are real measurements taken
 * now, not invented history.
 *
 * ── WHY THE CONTAINER LEG IS STILL ATTEMPTED ───────────────────────────────
 * In a deployment where the background worker CAN reach the runtime (a service
 * token, a co-located engine), `container.cpu`/`container.memory` are the
 * series an operator most wants. The attempt is honest: a refusal is recorded
 * verbatim as `container metrics unavailable: …`, and it never prevents the DB
 * baseline write or kills the loop.
 *
 * ── WHY THE LEASE ──────────────────────────────────────────────────────────
 * Every BFF replica runs the loop, but only the lease holder samples. The lease
 * is a row in `metric_ingest_state`, so a dead replica's lease expires and the
 * next tick takes over without a re-deploy.
 */

/** One tick reads at most this many containers, and writes at most two rows each. */
export const MAX_SAMPLED_CONTAINERS = 200

/** How long one tick waits on the live engine feed before using what arrived. */
export const SAMPLE_WAIT_MS = 5_000

/** The tick lease lasts three intervals: one slow tick is not a lost lease. */
export const LEASE_TTL_INTERVALS = 3

/** The DB baseline's metric names; a reader keys on these strings. */
export const PLATFORM_DEPLOYMENTS_METRIC = 'platform.deployments'
export const PLATFORM_QUEUE_READY_METRIC = 'platform.queue.ready'
export const PLATFORM_QUEUE_RUNNING_METRIC = 'platform.queue.running'
export const PLATFORM_QUEUE_DEAD_METRIC = 'platform.queue.dead'
export const PLATFORM_INVENTORY_SERVICES_METRIC = 'platform.inventory.services'
export const PLATFORM_INVENTORY_PROJECTS_METRIC = 'platform.inventory.projects'
export const PLATFORM_INVENTORY_GROUPS_METRIC = 'platform.inventory.groups'
export const CONTAINER_CPU_METRIC = 'container.cpu'
export const CONTAINER_MEMORY_METRIC = 'container.memory'

export type MetricSamplerServiceOptions = {
    readonly env?: ObservabilityEnv
    readonly now?: () => Date
    readonly hostname?: string
    readonly pid?: number
    readonly maxContainers?: number
    readonly sampleWaitMs?: number
}

function redactSecrets(text: string): string {
    return text
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s"'`]+/gi, '$1***')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
            '$1=***'
        )
        .replace(/\s+/g, ' ')
        .trim()
}

function boundedMessage(text: string): string {
    const cleaned = redactSecrets(text)
    return cleaned.length > 1_000 ? `${cleaned.slice(0, 1_000)}…` : cleaned
}

function errorMessageOf(error: unknown): string {
    return boundedMessage(
        error instanceof Error ? error.message : String(error)
    )
}

/** A cause reduced to one line; a tick's failure must not be an essay in a DB column. */
function causeText(cause: Cause.Cause<unknown>): string {
    return boundedMessage(Cause.pretty(cause))
}

/** A platform series: no service, no container, a value measured at the tick. */
function systemSample(
    metric: string,
    value: number,
    labels: Record<string, string>,
    observedAt: Date
): MetricSampleWrite {
    return {
        seriesKey: seriesKeyOf({
            source: 'system',
            serviceId: null,
            metric,
            labels,
        }),
        source: 'system',
        serviceId: null,
        metric,
        kind: 'gauge',
        value,
        labels,
        observedAt,
    }
}

/** Record one write attempt without hiding its failure from the tick. */
function attemptWrite<A, R>(
    effect: Effect.Effect<A, StorageFailure, R>
): Effect.Effect<
    { readonly value: A | null; readonly error: string | null },
    never,
    R
> {
    return Effect.matchEffect(effect, {
        onFailure: (error) =>
            Effect.succeed({
                value: null,
                error: `sample write failed: ${errorMessageOf(error)}`,
            }),
        onSuccess: (value) => Effect.succeed({ value, error: null }),
    })
}

class MetricSamplerServiceImpl implements MetricSamplerServiceShape {
    constructor(private readonly options: MetricSamplerServiceOptions = {}) {}

    private env(): ObservabilityEnv {
        return this.options.env ?? readObservabilityEnv()
    }

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    private owner(): string {
        const host = this.options.hostname ?? hostname()
        const pid = this.options.pid ?? process.pid
        return `${host}:${String(pid)}`
    }

    /** The legacy loop; the standalone platform worker schedules `sampleOnce` via `platform.metrics.sample`. */
    run(): Effect.Effect<
        void,
        never,
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | MetricStoreService
        | MetricStoreRepository
        | ServiceClients
        | PlatformSecret
    > {
        const intervalMs = this.env().sampleIntervalMs
        return Effect.repeat(
            Effect.suspend(() => this.sampleOnce()).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `metric sampler tick failed: ${causeText(cause)}`
                    )
                )
            ),
            Schedule.spaced(intervalMs)
        ).pipe(Effect.asVoid)
    }

    sampleOnce(): Effect.Effect<
        void,
        StorageFailure,
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | MetricStoreService
        | MetricStoreRepository
        | ServiceClients
        | PlatformSecret
    > {
        const env = this.env()
        return Effect.gen({ self: this }, function* () {
            const repository = yield* MetricStoreRepository
            const store = yield* MetricStoreService
            const platform = yield* PlatformMetricsRepository
            const clients = yield* PlatformMetricsClientsPort

            const startedAt = this.now()
            const claimed = yield* repository.claimIngestLease(
                this.owner(),
                env.sampleIntervalMs * LEASE_TTL_INTERVALS
            )
            if (!claimed) return

            const errors: string[] = []
            const errorSources = new Set<string>()
            let writtenSamples = 0

            // 1. The DB baseline: real counts, no credential, every tick.
            const baseline = yield* this.collectPlatformSamples(
                platform,
                startedAt
            ).pipe(
                Effect.map((rows) => ({ rows, error: null as string | null })),
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        rows: [] as MetricSampleWrite[],
                        error: `platform samples unavailable: ${causeText(cause)}`,
                    })
                )
            )
            if (baseline.error !== null) {
                errors.push(baseline.error)
                errorSources.add('platform')
            }
            if (baseline.rows.length > 0) {
                const write = yield* attemptWrite(
                    store.recordSamples(baseline.rows)
                )
                if (write.error !== null) {
                    errors.push(write.error)
                    errorSources.add('platform')
                }
                writtenSamples += write.value ?? 0
            }

            // 2. The container leg, honestly attempted and never fatal.
            const containers = yield* this.collectContainerSamples(
                clients
            ).pipe(
                Effect.map((result) => ({
                    ...result,
                    error: null as string | null,
                })),
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        rows: [] as MetricSampleWrite[],
                        containers: 0,
                        error: `container metrics unavailable: ${causeText(cause)}`,
                    })
                )
            )
            const sampledContainers = containers.containers
            if (containers.error !== null) {
                errors.push(containers.error)
                errorSources.add('container')
            }
            if (containers.rows.length > 0) {
                const write = yield* attemptWrite(
                    store.recordSamples(containers.rows)
                )
                if (write.error !== null) {
                    errors.push(write.error)
                    errorSources.add('container')
                }
                writtenSamples += write.value ?? 0
            }

            if (writtenSamples > 0) {
                const maintenance = yield* attemptWrite(
                    store.maintain(this.now())
                )
                if (maintenance.error !== null) {
                    errors.push(maintenance.error)
                    errorSources.add('store')
                }
            }

            if (errors.length > 0) {
                yield* Effect.logWarning(
                    `metric sampler tick completed with errors: source=${[...errorSources].join(',')} summary=${errors.join('; ')} writtenSamples=${String(writtenSamples)} sampledContainers=${String(sampledContainers)}`
                )
            }

            yield* repository.finishIngest({
                owner: this.owner(),
                startedAt,
                finishedAt: this.now(),
                success: writtenSamples > 0,
                error: errors.length === 0 ? null : errors.join('; '),
                sampledContainers,
                writtenSamples,
            })
        })
    }

    /**
     * The platform counts, as of this tick.
     *
     * Every deployment status is written, including a true zero: a count is a
     * measurement, unlike a series query whose empty bucket is unknown. Queue
     * `running` folds `claimed + running`, the same definition the summary uses.
     */
    private collectPlatformSamples(
        platform: PlatformMetricsRepositoryShape,
        observedAt: Date
    ): Effect.Effect<
        MetricSampleWrite[],
        StorageFailure,
        ServiceClients | PlatformSecret
    > {
        return Effect.gen(function* () {
            const [deployments, queue, inventory] = yield* Effect.all(
                [
                    platform.deploymentsByStatus(),
                    platform.queueCounts(),
                    platform.inventoryCounts(),
                ] as const,
                { concurrency: 'unbounded' }
            )
            const rows: MetricSampleWrite[] = []
            for (const [status, value] of Object.entries(
                deployments.byStatus
            )) {
                rows.push(
                    systemSample(
                        PLATFORM_DEPLOYMENTS_METRIC,
                        value,
                        { status },
                        observedAt
                    )
                )
            }
            rows.push(
                systemSample(
                    PLATFORM_QUEUE_READY_METRIC,
                    queue.queued,
                    {},
                    observedAt
                ),
                systemSample(
                    PLATFORM_QUEUE_RUNNING_METRIC,
                    queue.claimed + queue.running,
                    {},
                    observedAt
                ),
                systemSample(
                    PLATFORM_QUEUE_DEAD_METRIC,
                    queue.dead,
                    {},
                    observedAt
                ),
                systemSample(
                    PLATFORM_INVENTORY_SERVICES_METRIC,
                    inventory.services,
                    {},
                    observedAt
                ),
                systemSample(
                    PLATFORM_INVENTORY_PROJECTS_METRIC,
                    inventory.projects,
                    {},
                    observedAt
                ),
                systemSample(
                    PLATFORM_INVENTORY_GROUPS_METRIC,
                    inventory.groups,
                    {},
                    observedAt
                )
            )
            return rows
        })
    }

    /**
     * The live container samples, bounded in both cardinality and time.
     *
     * One sample per container is enough for a 30-second tick; waiting for the
     * SECOND sample would only make the tick slower. A container that never
     * publishes keeps no row — the absence says "no sample", never 0 %.
     */
    private collectContainerSamples(
        clients: Context.Service.Shape<typeof PlatformMetricsClientsPort>
    ): Effect.Effect<
        { readonly rows: MetricSampleWrite[]; readonly containers: number },
        unknown
    > {
        const maxContainers =
            this.options.maxContainers ?? MAX_SAMPLED_CONTAINERS
        const waitMs = this.options.sampleWaitMs ?? SAMPLE_WAIT_MS
        return Effect.gen(function* () {
            const docker = clients.bindEffect('runtime', dockerContract)
            const page = yield* docker.containers.list({
                query: { limit: maxContainers, offset: 0, filter: {} },
            })
            // The list item's `service_id` is nullable. A container with no
            // owning service is not sampled: `container.*` without a service
            // would be a series nobody can filter, not a platform metric.
            const running = page.data
                .filter((container) => container.status === 'running')
                .map((container) => ({
                    ...container,
                    serviceId:
                        typeof container.serviceId === 'string'
                            ? container.serviceId
                            : '',
                }))
                .filter((container) => container.serviceId.length > 0)
                .slice(0, maxContainers)
            if (running.length === 0) {
                return { rows: [], containers: 0 }
            }

            const names = new Map<string, string>(
                running.map(
                    (container) => [container.id, container.name] as const
                )
            )
            const serviceIds = new Map<string, string>(
                running.map(
                    (container) => [container.id, container.serviceId] as const
                )
            )
            const seen = new Set<string>()
            const rows: MetricSampleWrite[] = []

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
            const stopped = yield* Stream.fromAsyncIterable(
                toAsyncIteratorFromObservable(events),
                (error) => error
            ).pipe(
                Stream.filterMap((event) => {
                    const sample = toLiveMetricSample(names, event)
                    if (sample === null || seen.has(sample.containerId)) {
                        return Result.fail(undefined)
                    }
                    seen.add(sample.containerId)
                    return Result.succeed(sample)
                }),
                Stream.take(running.length),
                Stream.runForEach((sample) =>
                    Effect.sync(() => {
                        const observedAt = new Date(sample.at)
                        if (Number.isNaN(observedAt.getTime())) return
                        const serviceId =
                            serviceIds.get(sample.containerId) ?? null
                        const labels = {
                            containerId: sample.containerId,
                            containerName: sample.containerName,
                        }
                        for (const [metric, value] of [
                            [CONTAINER_CPU_METRIC, sample.cpu],
                            [CONTAINER_MEMORY_METRIC, sample.memory],
                        ] as const) {
                            rows.push({
                                seriesKey: seriesKeyOf({
                                    source: 'docker',
                                    serviceId,
                                    metric,
                                    labels,
                                }),
                                source: 'docker',
                                serviceId,
                                metric,
                                kind: 'gauge',
                                value,
                                labels,
                                observedAt,
                            })
                        }
                    })
                ),
                // Bounded wait: a timeout returns Option.none and keeps the
                // partial rows; a stream failure still propagates to the
                // tick's container-leg catch instead of being swallowed.
                Effect.timeoutOption(Duration.millis(waitMs))
            )

            if (Option.isNone(stopped)) {
                yield* Effect.logWarning(
                    `container metrics stream timed out after ${String(waitMs)}ms; returning partial samples (sampled ${String(seen.size)} of ${String(running.length)})`
                )
            } else if (seen.size < running.length) {
                yield* Effect.logWarning(
                    `container metrics stream ended early; returning partial samples (sampled ${String(seen.size)} of ${String(running.length)})`
                )
            }

            return { rows, containers: seen.size }
        })
    }
}

export type MetricSamplerServiceShape = ServiceLifecycleShape<
    | PlatformMetricsClientsPort
    | PlatformMetricsRepository
    | MetricStoreService
    | MetricStoreRepository
    | ServiceClients
    | PlatformSecret
> & {
    /** One bounded tick; a spec states the clock and the fake clients. */
    readonly sampleOnce: () => Effect.Effect<
        void,
        StorageFailure,
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | MetricStoreService
        | MetricStoreRepository
        | ServiceClients
        | PlatformSecret
    >
}

/** The sampler service; the standalone platform worker calls `sampleOnce()` on its schedule. */
export class MetricSamplerService extends Context.Service<
    MetricSamplerService,
    MetricSamplerServiceShape
>()('bff/MetricSamplerService') {
    static readonly live = MetricSamplerServiceImpl
}
