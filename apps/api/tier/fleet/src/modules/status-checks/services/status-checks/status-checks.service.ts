import { Context, Effect, Option } from 'effect'

import type {
    StatusCheckLastProbe,
    StatusCheckPublicService,
    StatusCheckPublicView,
    StatusCheckRefreshResult,
    StatusCheckService,
    StatusCheckView,
} from '@deployer/fleet-contracts/modules/status-checks/contracts'
import { EffectHost } from '@deployer/nest-effect'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import {
    EMPTY_UPTIME_COUNTS,
    StatusCheckRepository,
    type StatusCheckRepositoryShape,
    type StatusCheckUptimeCounts,
} from '../../repositories/status-check.repository'
import {
    NO_PUBLISHED_ROUTE_REASON,
    type StatusCheckTarget,
} from '../../status-check-targets.model'
import {
    StatusCheckServiceNotFoundError,
    StatusCheckTargetMissingError,
    StatusCheckTargetsUnavailableError,
} from '../../status-checks.errors'
import {
    certificateFromSample,
    retentionCutoff,
    statusCheckReasons,
    statusCheckServiceState,
    statusCheckSweepBudgetMs,
    STATUS_CHECK_PROBE_CONCURRENCY,
    UNKNOWN_CERTIFICATE,
    uptimeWindow,
    uptimeWindowStart,
} from '../../status-checks.model'

import {
    StatusCheckProbe,
    type StatusCheckProbeShape,
} from '../status-check-probe/status-check-probe.service'
import { StatusCheckTargets } from '../status-check-targets.service'

import type {
    StatusCheckConfigRow,
    StatusCheckSampleRow,
} from '../../status-checks.tables'

export type StatusChecksServiceShape = {
    /** The operator view: one row per known service, with host and reasons. */
    readonly list: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckView,
        StorageFailure,
        | StatusCheckRepository
        | StatusCheckTargets
        | PlatformRoutesSource
        | DatabasePort
    >
    /**
     * The anonymous projection: no host, no error, no issuer, no service name.
     *
     * The public status page has no session, so it reads this procedure; the operator
     * view stays behind authentication. Both are computed by the same `list`, so the
     * public word and the console row cannot disagree.
     */
    readonly publicView: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        StatusCheckPublicView,
        StorageFailure,
        | StatusCheckRepository
        | StatusCheckTargets
        | PlatformRoutesSource
        | DatabasePort
    >
    /**
     * Accept a manual sweep.
     *
     * The request does not wait for the probes: one sweep can outlive any HTTP deadline
     * (a wave per `STATUS_CHECK_PROBE_CONCURRENCY`, two probe timeouts per wave), and the
     * scheduler already owns the same work. The returned token says whether this call
     * started a job or an existing sweep is still running.
     */
    readonly refresh: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<StatusCheckRefreshResult, never, EffectHost>
    /** The operator switch. Enabling resolves a target first, so it cannot be a no-op. */
    readonly setEnabled: (
        serviceId: string,
        enabled: boolean
    ) => Effect.Effect<
        StatusCheckService,
        | StorageFailure
        | StatusCheckServiceNotFoundError
        | StatusCheckTargetMissingError
        | StatusCheckTargetsUnavailableError,
        | StatusCheckRepository
        | StatusCheckTargets
        | PlatformRoutesSource
        | DatabasePort
    >
    /** One sweep: probe every enabled service once, store a sample, prune old rows. */
    readonly runOnce: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<
        void,
        StorageFailure,
        | StatusCheckRepository
        | StatusCheckTargets
        | StatusCheckProbe
        | PlatformRoutesSource
        | DatabasePort
    >
}

const iso = (value: Date): string => value.toISOString()

function lastProbeOf(sample: StatusCheckSampleRow): StatusCheckLastProbe {
    return {
        observedAt: iso(sample.observedAt),
        outcome: sample.outcome,
        latencyMs: sample.latencyMs,
        statusCode: sample.statusCode,
        error: sample.error,
    }
}

function countsOfRow(
    counts: StatusCheckUptimeCounts | undefined,
    window: 'day' | 'week' | 'month'
) {
    const value = counts?.[window] ?? EMPTY_UPTIME_COUNTS[window]
    return uptimeWindow(value.up, value.total)
}

/**
 * The synthetic checker's use cases.
 *
 * ── WHY THE VIEW IS BUILT IN ONE PLACE ─────────────────────────────────────
 * The scheduler stores a sample and the console reads a row; both must agree about what
 * "operational" means. `viewOf` is the only place that decides, from the switch, the
 * target, the newest sample and the certificate, so a console row cannot call a service
 * green while the public page calls it degraded.
 *
 * ── WHY AN UNREADABLE ROUTE SOURCE IS NOT A FAILED READ ─────────────────────
 * The stored switch and history are still useful when the ingress cannot be read; the
 * view marks availability `unknown` and the row `not-checked`. That is a different fact
 * from "the service is down", and the page says so.
 */
export class StatusChecksService extends Context.Service<
    StatusChecksService,
    StatusChecksServiceShape
>()('fleet/StatusChecksService') {
    static readonly live = class StatusChecksServiceImpl implements StatusChecksServiceShape {
        /**
         * The one sweep this process is currently running.
         *
         * Shared by the scheduled tick and a manual refresh: two sweeps inserting the same
         * samples would double the outbound probes and skew uptime. The refresh returns
         * `accepted:false` while this is set instead of starting a second one.
         */
        private running: { readonly startedAt: Date } | null = null

        constructor(private readonly now: () => Date = () => new Date()) {}

        list(
            serviceIds?: readonly string[]
        ): ReturnType<StatusChecksServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* StatusCheckRepository
                const targets = yield* StatusCheckTargets
                const configs = yield* repository.listConfigs(serviceIds)
                const ids =
                    serviceIds === undefined
                        ? [
                              ...new Set(
                                  configs.map((config) => config.serviceId)
                              ),
                          ]
                        : [...new Set(serviceIds)]
                if (ids.length === 0) {
                    return {
                        services: [],
                        generatedAt: this.now().toISOString(),
                    }
                }

                const now = this.now()
                const [services, resolution, latest, counts] =
                    yield* Effect.all(
                        [
                            repository.listServices(ids),
                            targets.resolve(ids),
                            repository.latestSamples(ids),
                            repository.uptimeCounts(ids, {
                                day: uptimeWindowStart(now, 'day'),
                                week: uptimeWindowStart(now, 'week'),
                                month: uptimeWindowStart(now, 'month'),
                            }),
                        ] as const,
                        { concurrency: 'unbounded' }
                    )
                const configByService = new Map(
                    configs.map((config) => [config.serviceId, config])
                )

                return {
                    services: services
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map((service) =>
                            this.viewOf({
                                serviceId: service.id,
                                serviceName: service.name,
                                serviceActive: service.isActive,
                                enabled:
                                    configByService.get(service.id)?.enabled ??
                                    false,
                                resolution,
                                last: latest.get(service.id) ?? null,
                                counts: counts.get(service.id),
                                now,
                            })
                        ),
                    // The answer's timestamp is when the evidence last changed, not when
                    // this read ran: a stable payload is what lets a snapshot consumer
                    // (or the public page's cache) stay unchanged between samples.
                    generatedAt: this.dataTime(
                        configs,
                        latest,
                        now
                    ).toISOString(),
                }
            })
        }

        publicView(
            serviceIds?: readonly string[]
        ): ReturnType<StatusChecksServiceShape['publicView']> {
            return Effect.gen({ self: this }, function* () {
                const view = yield* this.list(serviceIds)
                return {
                    generatedAt: view.generatedAt,
                    services: view.services.map(
                        (service): StatusCheckPublicService => ({
                            serviceId: service.serviceId,
                            state: service.state,
                            uptime: service.uptime,
                            certificate: {
                                state: service.certificate.state,
                                expiresAt: service.certificate.expiresAt,
                            },
                        })
                    ),
                }
            })
        }

        refresh(
            serviceIds?: readonly string[]
        ): ReturnType<StatusChecksServiceShape['refresh']> {
            return Effect.gen({ self: this }, function* () {
                const host = yield* EffectHost
                const startedAt = this.now()
                const running = this.running
                if (running !== null) {
                    return {
                        accepted: false,
                        running: true,
                        startedAt: running.startedAt.toISOString(),
                    }
                }
                this.running = { startedAt }
                host.fork(
                    'fleet/status-check-refresh',
                    this.sweep(serviceIds, startedAt).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Status check refresh failed: ${String(cause)}`
                            )
                        ),
                        Effect.ensuring(
                            Effect.sync(() => {
                                this.running = null
                            })
                        )
                    )
                )
                return {
                    accepted: true,
                    running: true,
                    startedAt: startedAt.toISOString(),
                }
            })
        }

        setEnabled(
            serviceId: string,
            enabled: boolean
        ): ReturnType<StatusChecksServiceShape['setEnabled']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* StatusCheckRepository
                const service = yield* repository.findService(serviceId)
                if (service === null) {
                    return yield* new StatusCheckServiceNotFoundError({
                        serviceId,
                    })
                }
                if (enabled) {
                    const targets = yield* StatusCheckTargets
                    const resolution = yield* targets.resolve([serviceId])
                    if (resolution.unavailable) {
                        return yield* new StatusCheckTargetsUnavailableError({
                            reason:
                                resolution.reason ??
                                'The published routes could not be read.',
                        })
                    }
                    if (!resolution.targets.has(serviceId)) {
                        return yield* new StatusCheckTargetMissingError({
                            serviceId,
                        })
                    }
                }
                yield* repository.setEnabled(serviceId, enabled, this.now())
                const view = yield* this.list([serviceId])
                const row = view.services[0]
                if (row === undefined) {
                    return yield* Effect.die(
                        new Error(
                            `status check row for ${serviceId} disappeared after save`
                        )
                    )
                }
                return row
            })
        }

        runOnce(
            serviceIds?: readonly string[]
        ): ReturnType<StatusChecksServiceShape['runOnce']> {
            return Effect.gen({ self: this }, function* () {
                if (this.running !== null) return
                const now = this.now()
                this.running = { startedAt: now }
                yield* this.sweep(serviceIds, now).pipe(
                    Effect.ensuring(
                        Effect.sync(() => {
                            this.running = null
                        })
                    )
                )
            })
        }

        /**
         * One sweep, with a deadline that covers the real worst case.
         *
         * A target that refuses HEAD is asked again with GET, so one wave costs up to two
         * probe timeouts. The budget is computed from the wave count; an unresponsive
         * target can then never hold the whole sweep past its bound. The single-flight
         * gate above means a long sweep delays the next tick instead of overlapping it.
         */
        private sweep(
            serviceIds: readonly string[] | undefined,
            now: Date
        ): Effect.Effect<
            void,
            StorageFailure,
            | StatusCheckRepository
            | StatusCheckTargets
            | StatusCheckProbe
            | PlatformRoutesSource
            | DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* StatusCheckRepository
                const targets = yield* StatusCheckTargets
                const probe = yield* StatusCheckProbe

                const configs = yield* repository.listConfigs(serviceIds)
                const enabledIds = [
                    ...new Set(
                        configs
                            .filter((config) => config.enabled)
                            .map((config) => config.serviceId)
                    ),
                ]
                if (enabledIds.length > 0) {
                    const resolution = yield* targets.resolve(enabledIds)
                    const budgetMs = statusCheckSweepBudgetMs(enabledIds.length)
                    const finished = yield* Effect.forEach(
                        enabledIds,
                        (serviceId) => {
                            const target = resolution.targets.get(serviceId)
                            if (target === undefined) {
                                // No published route: there is nothing to probe and
                                // nothing to record. The list view explains why.
                                return Effect.void
                            }
                            return this.record(
                                repository,
                                probe,
                                serviceId,
                                target,
                                now
                            )
                        },
                        {
                            concurrency: STATUS_CHECK_PROBE_CONCURRENCY,
                            discard: true,
                        }
                    ).pipe(Effect.timeoutOption(budgetMs))
                    if (Option.isNone(finished)) {
                        yield* Effect.logWarning(
                            `Status check sweep exceeded its ${String(budgetMs)}ms budget; unprobed services keep their previous sample.`
                        )
                    }
                }

                // Retention rides the same sweep. It is bounded by the widest uptime
                // window, so the page can never ask for a sample the sweep already deleted.
                yield* repository
                    .prune(retentionCutoff(now))
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Status check retention failed: ${String(error)}`
                            )
                        )
                    )
            })
        }

        /** When the evidence in this view last changed, so an unchanged read is stable. */
        private dataTime(
            configs: readonly StatusCheckConfigRow[],
            latest: ReadonlyMap<string, StatusCheckSampleRow>,
            fallback: Date
        ): Date {
            let newest: Date | null = null
            for (const config of configs) {
                if (newest === null || config.updatedAt > newest) {
                    newest = config.updatedAt
                }
            }
            for (const sample of latest.values()) {
                if (newest === null || sample.observedAt > newest) {
                    newest = sample.observedAt
                }
            }
            return newest ?? fallback
        }

        private record(
            repository: StatusCheckRepositoryShape,
            probe: StatusCheckProbeShape,
            serviceId: string,
            target: StatusCheckTarget,
            now: Date
        ): Effect.Effect<void, never, DatabasePort> {
            return Effect.gen(function* () {
                const result = yield* probe.probe(target)
                yield* repository.insertSample({
                    serviceId,
                    observedAt: now,
                    outcome: result.outcome,
                    latencyMs: result.latencyMs,
                    statusCode: result.statusCode,
                    error: result.error,
                    certIssuer: result.certificate.issuer,
                    certExpiresAt: result.certificate.notAfter,
                })
            }).pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Status check sample for ${serviceId} was not stored: ${String(error)}`
                    )
                )
            )
        }

        private viewOf(input: {
            readonly serviceId: string
            readonly serviceName: string
            readonly serviceActive: boolean
            readonly enabled: boolean
            readonly resolution: {
                readonly targets: Map<string, StatusCheckTarget>
                readonly unavailable: boolean
                readonly reason: string | null
            }
            readonly last: StatusCheckSampleRow | null
            readonly counts: StatusCheckUptimeCounts | undefined
            readonly now: Date
        }): StatusCheckService {
            const target = input.resolution.targets.get(input.serviceId) ?? null
            const availability = input.resolution.unavailable
                ? 'unknown'
                : target === null
                  ? 'no-route'
                  : 'available'
            const availabilityReason = input.resolution.unavailable
                ? input.resolution.reason
                : target === null
                  ? NO_PUBLISHED_ROUTE_REASON
                  : null
            const last = input.last === null ? null : lastProbeOf(input.last)
            const certificate =
                input.last === null
                    ? UNKNOWN_CERTIFICATE
                    : certificateFromSample(input.last, input.now)
            const state = statusCheckServiceState({
                enabled: input.enabled,
                availability,
                last,
                lastObservedAt: input.last?.observedAt ?? null,
                certificate,
                now: input.now,
            })
            return {
                serviceId: input.serviceId,
                serviceName: input.serviceName,
                serviceActive: input.serviceActive,
                enabled: input.enabled,
                state,
                availability,
                availabilityReason,
                target: target === null ? null : { ...target },
                last,
                uptime: {
                    day: countsOfRow(input.counts, 'day'),
                    week: countsOfRow(input.counts, 'week'),
                    month: countsOfRow(input.counts, 'month'),
                },
                certificate,
                reasons: statusCheckReasons({
                    enabled: input.enabled,
                    availability,
                    availabilityReason,
                    last,
                    lastObservedAt: input.last?.observedAt ?? null,
                    certificate,
                    now: input.now,
                }),
            }
        }
    }
}
