import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source.service'

import { describeFailure } from '@/core/effects'
import type { StatusCheckTargets } from '@/modules/status-checks/services/status-check-targets.service'

import {
    ServiceHealthRepository,
    type ServiceHealthConfigRecord,
    type ServiceHealthRepositoryShape,
    type ServiceHealthServiceRow,
} from '../repositories/service-health.repository'
import {
    isFailureTransition,
    isRecoveryTransition,
    normalizeProbeMethod,
    probeConfigSnapshot,
    probeStatus,
    retentionCutoff,
    SERVICE_HEALTH_DEFAULT_INTERVAL_SECONDS,
    SERVICE_HEALTH_DEFAULT_RETRIES,
    SERVICE_HEALTH_DEFAULT_START_PERIOD_SECONDS,
    SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS,
    SERVICE_HEALTH_JOB_NAME,
    SERVICE_HEALTH_MAX_CONCURRENCY,
    SERVICE_HEALTH_MAX_JOB_TIMEOUT_SECONDS,
    SERVICE_HEALTH_PROBE_TIMEOUT_MAX_SECONDS,
    SERVICE_HEALTH_PROBE_TIMEOUT_MIN_SECONDS,
    SERVICE_HEALTH_SWEEP_INTERVAL_MS,
    type ServiceHealthStatus,
} from '../service-health.model'
import { ServiceHealthEventPort } from '../service-health.ports'

import {
    ServiceHealthProbe,
    type ServiceHealthProbeShape,
} from './service-health-probe.service'
import {
    ServiceHealthTargets,
    type ServiceHealthTarget,
} from './service-health-targets.service'

/**
 * The service-health sweep.
 *
 * ── WHAT ONE SWEEP DOES ─────────────────────────────────────────────────────
 * Reads the durable `health_check_jobs` ledger row (creating `service-health-sweep` when
 * absent), lists the active services and their config/check state, resolves one public
 * target per service, probes the declared HTTP method/path/expected-status/text, writes
 * one bounded `health_checks` row per probe and prunes history past the retention
 * window. The same `checkedAt` is used for every row in a sweep, so a sweep is a slice
 * rather than a scatter.
 *
 * ── WHY SOME SERVICES GET NO ROW ────────────────────────────────────────────
 * A service whose declared probe is a shell command, whose config row is disabled, or
 * which has no public target (no declared public host and no verified custom-domain
 * route) is skipped. Writing `unknown` would fabricate evidence: the honest statement
 * is "not probed", and the absence of a row is that statement.
 *
 * ── THE TRANSITION ALERT ────────────────────────────────────────────────────
 * Only a change is announced: the first unhealthy observation is `service.down`, a
 * healthy observation after an unhealthy one is `service.up`, and an unchanged verdict
 * is silent. Events go through the transactional outbox; the identity service's
 * dispatcher consumes them, resolves `service_health_configs` via
 * `planAlertRuleChannels`, opens/resolves `notification_incidents` and applies its
 * 15-minute cooldown. Fleet does not import or call the notifications module, and an
 * event carries no response body, webhook URL or secret.
 */

export type ServiceHealthServiceShape = {
    /**
     * One bounded sweep. A second overlapping call is a no-op (the in-process
     * single-flight gate); the scheduler's advisory lease additionally makes the sweep
     * fleet-singleton.
     */
    readonly runOnce: () => Effect.Effect<
        void,
        StorageFailure,
        | ServiceHealthRepository
        | ServiceHealthTargets
        | ServiceHealthProbe
        | ServiceHealthEventPort
        | DatabasePort
        | PlatformRoutesSource
        | StatusCheckTargets
    >
}

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value))

const hasCommandProbe = (service: ServiceHealthServiceRow): boolean =>
    (service.healthCheckCommand ?? '').trim() !== ''

/** The config a service would have after `ensureConfig` created its row. */
function configFor(
    configs: ReadonlyMap<string, ServiceHealthConfigRecord>,
    service: ServiceHealthServiceRow
): ServiceHealthConfigRecord {
    const existing = configs.get(service.id)
    if (existing !== undefined) return existing
    return {
        serviceId: service.id,
        enabled: true,
        alertOnFailure: true,
        alertWebhookUrl: null,
        alertEmail: null,
        checkType: 'http',
        interval:
            service.healthCheckInterval ??
            SERVICE_HEALTH_DEFAULT_INTERVAL_SECONDS,
        timeout:
            service.healthCheckTimeout ??
            SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS,
        retries: service.healthCheckRetries ?? SERVICE_HEALTH_DEFAULT_RETRIES,
        startPeriod:
            service.healthCheckStartPeriod ??
            SERVICE_HEALTH_DEFAULT_START_PERIOD_SECONDS,
    }
}

type ProbeOneInput = {
    readonly repository: Pick<ServiceHealthRepositoryShape, 'insertCheck'>
    readonly probe: ServiceHealthProbeShape
    readonly events: {
        readonly enqueue: (input: {
            readonly topic: string
            readonly payload: Record<string, unknown>
        }) => Effect.Effect<void, unknown>
    }
    readonly service: ServiceHealthServiceRow
    readonly config: ServiceHealthConfigRecord
    readonly target: ServiceHealthTarget
    readonly previousStatus: ServiceHealthStatus | null
    readonly now: Date
}

export class ServiceHealthService extends Context.Service<
    ServiceHealthService,
    ServiceHealthServiceShape
>()('fleet/ServiceHealthService') {
    static readonly live = class ServiceHealthServiceImpl implements ServiceHealthServiceShape {
        /**
         * The one sweep this process is currently running.
         *
         * A scheduled tick and any other caller share it: two overlapping sweeps would
         * double the outbound probes, write duplicate rows and race the transition
         * decision against itself.
         */
        private running = false

        constructor(private readonly now: () => Date = () => new Date()) {}

        runOnce(): ReturnType<ServiceHealthServiceShape['runOnce']> {
            return Effect.gen({ self: this }, function* () {
                if (this.running) return
                this.running = true
                yield* this.sweep().pipe(
                    Effect.ensuring(
                        Effect.sync(() => {
                            this.running = false
                        })
                    )
                )
            })
        }

        private sweep(): ReturnType<ServiceHealthServiceShape['runOnce']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* ServiceHealthRepository
                const targets = yield* ServiceHealthTargets
                const probe = yield* ServiceHealthProbe
                const events = yield* ServiceHealthEventPort
                const now = this.now()

                // The ledger row documents the cadence; the scheduler below drives it.
                // No cron parser is involved, and `nextRun` is written every sweep.
                yield* repository.ensureJob(SERVICE_HEALTH_JOB_NAME, now)
                const job = yield* repository.job(SERVICE_HEALTH_JOB_NAME)
                if (job?.enabled !== true) return

                const concurrency = clamp(
                    job.batchSize,
                    1,
                    SERVICE_HEALTH_MAX_CONCURRENCY
                )
                const budgetMs =
                    clamp(
                        job.timeout,
                        1,
                        SERVICE_HEALTH_MAX_JOB_TIMEOUT_SECONDS
                    ) * 1_000

                const active = yield* repository.listActiveServices()
                const serviceIds = active.map((service) => service.id)
                const [configs, latest] = yield* Effect.all(
                    [
                        repository.listConfigs(serviceIds),
                        repository.latestChecks(serviceIds),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

                const candidates: ServiceHealthServiceRow[] = []
                for (const service of active) {
                    if (hasCommandProbe(service)) {
                        yield* Effect.logDebug(
                            `Service health skipped ${service.id}: the declared probe is a shell command the control plane cannot execute.`
                        )
                        continue
                    }
                    const config = configs.get(service.id)
                    if (config !== undefined && !config.enabled) {
                        yield* Effect.logDebug(
                            `Service health skipped ${service.id}: the config row is disabled.`
                        )
                        continue
                    }
                    candidates.push(service)
                }

                const resolved = yield* targets.resolve(candidates)
                const probed = candidates.flatMap((service) => {
                    const target = resolved.get(service.id)
                    return target === undefined ? [] : [{ service, target }]
                })
                for (const service of candidates) {
                    if (resolved.has(service.id)) continue
                    yield* Effect.logDebug(
                        `Service health skipped ${service.id}: no reachable public target.`
                    )
                }

                // Create the alert/config row BEFORE an event can name it, so the
                // identity dispatcher always has a row to plan channels from. The
                // insert is DO NOTHING on conflict: an existing operator row is never
                // overwritten.
                yield* Effect.forEach(
                    probed,
                    ({ service }) =>
                        repository
                            .ensureConfig(service, now)
                            .pipe(
                                Effect.catch((error) =>
                                    Effect.logWarning(
                                        `Service health config for ${service.id} was not stored: ${describeFailure(error)}`
                                    )
                                )
                            ),
                    { concurrency: 'unbounded', discard: true }
                )

                const finished = yield* Effect.forEach(
                    probed,
                    ({ service, target }) =>
                        this.probeOne({
                            repository,
                            probe,
                            events,
                            service,
                            config: configFor(configs, service),
                            target,
                            previousStatus:
                                latest.get(service.id)?.status ?? null,
                            now,
                        }),
                    { concurrency, discard: true }
                ).pipe(Effect.timeoutOption(budgetMs))

                if (Option.isNone(finished)) {
                    yield* Effect.logWarning(
                        `Service health sweep exceeded its ${String(budgetMs)}ms budget; unprobed services keep their previous row.`
                    )
                }

                yield* repository
                    .pruneChecks(retentionCutoff(now))
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Service health retention failed: ${describeFailure(error)}`
                            )
                        )
                    )

                // Recorded for every non-disabled sweep, including one that timed out
                // or had per-service failures: the ledger says a tick happened.
                yield* repository.recordRun(
                    SERVICE_HEALTH_JOB_NAME,
                    now,
                    SERVICE_HEALTH_SWEEP_INTERVAL_MS
                )
            })
        }

        /**
         * One service, one row, at most one event.
         *
         * Every failure — probe, insert, enqueue — is caught here so one broken service
         * cannot abort the sweep for the rest. The event carries identifiers and
         * categories only; the response body never leaves the probe.
         */
        private probeOne(
            input: ProbeOneInput
        ): Effect.Effect<void, never, DatabasePort> {
            return Effect.gen(function* () {
                const timeoutMs =
                    clamp(
                        input.service.healthCheckTimeout ??
                            SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS,
                        SERVICE_HEALTH_PROBE_TIMEOUT_MIN_SECONDS,
                        SERVICE_HEALTH_PROBE_TIMEOUT_MAX_SECONDS
                    ) * 1_000
                const method = normalizeProbeMethod(
                    input.service.healthCheckMethod
                )
                const result = yield* input.probe.probe({
                    url: input.target.url,
                    method,
                    timeoutMs,
                    expectedStatus:
                        input.service.healthCheckExpectedStatus ?? null,
                    expectedText: input.service.healthCheckExpectedText ?? null,
                })
                const status = probeStatus(result)

                yield* input.repository.insertCheck({
                    serviceId: input.service.id,
                    // The column exists; the runner is service-scoped today.
                    environmentId: null,
                    status,
                    message: result.message,
                    details: {
                        httpStatus: result.statusCode,
                        target: input.target.source,
                    },
                    responseTime: result.latencyMs,
                    checkType: 'http',
                    checkConfig: probeConfigSnapshot({
                        path: input.service.healthCheckPath,
                        method: input.service.healthCheckMethod,
                        scheme: input.service.healthCheckScheme,
                        host: input.service.healthCheckHost,
                        port: input.service.healthCheckPort,
                        expectedStatus: input.service.healthCheckExpectedStatus,
                        expectedText: input.service.healthCheckExpectedText,
                    }),
                    checkedAt: input.now,
                })

                const eventType = isFailureTransition(
                    input.previousStatus,
                    status
                )
                    ? 'service.down'
                    : isRecoveryTransition(input.previousStatus, status)
                      ? 'service.up'
                      : null
                if (eventType === null || !input.config.alertOnFailure) return

                yield* input.events.enqueue({
                    topic: eventType,
                    payload: {
                        eventId: randomUUID(),
                        aggregateType: 'service',
                        aggregateId: input.service.id,
                        eventType,
                        version: '1',
                        occurredAt: input.now.toISOString(),
                        payload: {
                            serviceId: input.service.id,
                            projectId: input.service.projectId,
                            service: input.service.name,
                            status,
                            checkedAt: input.now.toISOString(),
                            httpStatus: result.statusCode,
                            latencyMs: result.latencyMs,
                        },
                    },
                })
            }).pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Service health probe for ${input.service.id} did not complete: ${describeFailure(error)}`
                    )
                )
            )
        }
    }
}
