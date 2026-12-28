import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { describeFailure } from '@deployer/shared/core/utils/effects'

import {
    ServiceHealthRepository,
    type ServiceHealthConfigRecord,
    type ServiceHealthRepositoryShape,
    type ServiceHealthServiceRow,
} from '../../repositories/service-health.repository'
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
} from '../../service-health.model'
import { ServiceHealthEventPort } from '../../service-health.ports'
import { StatusCheckTargets } from '../../status-check-targets/status-check-targets.service'
import {
    ServiceHealthNodeProbe,
    type ServiceHealthContainerProbeResult,
} from '../service-health-node-probe.service'
import { ServiceHealthProbe } from '../service-health-probe/service-health-probe.service'
import {
    ServiceHealthTargets,
    type ServiceHealthTarget,
} from '../service-health-targets.service'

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
 * A service whose config row is disabled, or whose private service has no container
 * on any node the agent asked, is skipped. Writing `unknown` would fabricate
 * evidence: the honest statement is "not probed", and the absence of a row is that
 * statement. A container that declares no healthcheck and has no usable probe
 * declaration is stored as `unknown`, which says exactly that.
 *
 * ── WHERE A PROBE RUNS ──────────────────────────────────────────────────────
 * The public lane (declared public host or verified route) is the HTTP probe. A
 * private service is probed through the node-agent on the node that owns its
 * container: Docker's healthcheck, the declared command, or a fixed container-local
 * HTTP request. Every check records the environment of the service's newest
 * successful deployment, so history and uptime can be read per environment.
 *
 * ── THE TRANSITION ALERT ────────────────────────────────────────────────────
 * Only a change is announced: the first unhealthy observation is `service.down`, a
 * healthy observation after an unhealthy one is `service.up`, and an unchanged verdict
 * is silent. Events go through the transactional outbox; the identity service's
 * dispatcher consumes them, feeds the event's `alertConfig` into
 * `planAlertRuleChannels`, opens/resolves `notification_incidents` and applies its
 * 15-minute cooldown. This service does not import or call the notifications module,
 * and an event carries no response body or secret beyond the three non-secret alert
 * columns the dispatcher needs.
 */

export type ServiceHealthServiceShape = {
    /**
     * One bounded sweep. A second overlapping call is a no-op (the in-process
     * single-flight gate); the scheduler's advisory lease additionally makes the sweep
     * platform-singleton.
     */
    readonly runOnce: () => Effect.Effect<
        void,
        StorageFailure,
        | ServiceHealthRepository
        | ServiceHealthTargets
        | ServiceHealthProbe
        | ServiceHealthNodeProbe
        | ServiceHealthEventPort
        | DatabasePort
        | StatusCheckTargets
    >
}

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value))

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
    readonly environment: {
        readonly id: string | null
        readonly name: string | null
    }
    readonly now: Date
}

export class ServiceHealthService extends Context.Service<
    ServiceHealthService,
    ServiceHealthServiceShape
>()('health/ServiceHealthService') {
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
                const [configs, latest, environmentMap] = yield* Effect.all(
                    [
                        repository.listConfigs(serviceIds),
                        repository.latestChecks(serviceIds),
                        repository.latestEnvironments(serviceIds),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

                const candidates: ServiceHealthServiceRow[] = []
                for (const service of active) {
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

                // Create the alert/config row BEFORE an event can name it, so this
                // sweep can read the operator's alert fields and put them on the
                // event. The insert is DO NOTHING on conflict: an existing operator
                // row is never overwritten.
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
                            events,
                            service,
                            config: configFor(configs, service),
                            target,
                            previousStatus:
                                latest.get(service.id)?.status ?? null,
                            environment: environmentMap.get(service.id) ?? {
                                id: null,
                                name: null,
                            },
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
         *
         * The target decides the lane. A public URL runs the HTTP probe the platform has
         * always run; a container target goes through the node-agent, which either
         * reads Docker's healthcheck or executes the declared probe inside the
         * workload. A container the agent cannot find writes no row: "not on any
         * node I asked" is not "unhealthy".
         */
        private probeOne(
            input: ProbeOneInput
        ): Effect.Effect<
            void,
            never,
            DatabasePort | ServiceHealthProbe | ServiceHealthNodeProbe
        > {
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

                const outcome =
                    input.target.mode === 'http'
                        ? yield* probeHttp(input, method, timeoutMs)
                        : yield* probeContainer(input, method, timeoutMs)
                if (outcome === null) {
                    yield* Effect.logDebug(
                        `Service health skipped ${input.service.id}: no node reported a container for it.`
                    )
                    return
                }

                yield* input.repository.insertCheck({
                    serviceId: input.service.id,
                    environmentId: input.environment.id,
                    status: outcome.status,
                    message: outcome.message,
                    details: outcome.details,
                    responseTime: outcome.latencyMs,
                    checkType: outcome.checkType,
                    checkConfig: outcome.checkConfig,
                    checkedAt: input.now,
                })

                const verdict =
                    outcome.status === 'healthy' ||
                    outcome.status === 'unhealthy'
                        ? outcome.status
                        : null
                const eventType =
                    verdict === null
                        ? null
                        : isFailureTransition(input.previousStatus, verdict)
                          ? 'service.down'
                          : isRecoveryTransition(input.previousStatus, verdict)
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
                            status: outcome.status,
                            checkedAt: input.now.toISOString(),
                            httpStatus: outcome.httpStatus,
                            latencyMs: outcome.latencyMs,
                            environmentId: input.environment.id,
                            alertConfig: {
                                alertOnFailure: input.config.alertOnFailure,
                                alertWebhookUrl: input.config.alertWebhookUrl,
                                alertEmail: input.config.alertEmail,
                            },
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

type ProbeOutcome = {
    readonly status: ServiceHealthStatus
    readonly message: string
    readonly latencyMs: number | null
    readonly httpStatus: number | null
    readonly checkType: 'http' | 'docker' | 'command'
    readonly checkConfig: Record<string, unknown>
    readonly details: Record<string, unknown>
}

/** The public lane: the existing HTTP probe against the reachable URL. */
function probeHttp(
    input: ProbeOneInput,
    method: 'GET' | 'HEAD' | 'POST',
    timeoutMs: number
): Effect.Effect<ProbeOutcome, never, ServiceHealthProbe> {
    if (input.target.mode !== 'http') {
        return Effect.die(new Error('probeHttp called for a container target'))
    }
    const target = input.target
    return Effect.gen(function* () {
        const probe = yield* ServiceHealthProbe
        const result = yield* probe.probe({
            url: target.url,
            method,
            timeoutMs,
            expectedStatus: input.service.healthCheckExpectedStatus ?? null,
            expectedText: input.service.healthCheckExpectedText ?? null,
        })
        return {
            status: probeStatus(result),
            message: result.message,
            latencyMs: result.latencyMs,
            httpStatus: result.statusCode,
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
            details: { httpStatus: result.statusCode, target: target.source },
        }
    })
}

/**
 * The private lane: the node-agent's in-container probe.
 *
 * `found: false` is not a verdict. It means the agent asked (or had no agent)
 * and no container for the service answered, so the sweep writes nothing.
 * A `starting` or `unknown` status is stored as itself: the dashboard can say
 * "the container declares no healthcheck" instead of inventing a failure.
 */
function probeContainer(
    input: ProbeOneInput,
    method: 'GET' | 'HEAD' | 'POST',
    timeoutMs: number
): Effect.Effect<ProbeOutcome | null, never, ServiceHealthNodeProbe> {
    if (input.target.mode !== 'container') {
        return Effect.die(new Error('probeContainer called for an http target'))
    }
    const target = input.target
    return Effect.gen(function* () {
        const nodeProbe = yield* ServiceHealthNodeProbe
        const result: ServiceHealthContainerProbeResult =
            yield* nodeProbe.probe({
                serviceId: input.service.id,
                environment: input.environment.name,
                probe: target.probe,
                url: target.url,
                command: target.command,
                method,
                expectedStatus: input.service.healthCheckExpectedStatus ?? null,
                expectedText: input.service.healthCheckExpectedText ?? null,
                timeoutMs,
            })
        if (!result.found) return null
        return {
            status: result.status,
            message: result.message,
            latencyMs: result.latencyMs,
            httpStatus: result.httpStatus,
            checkType:
                target.probe === 'command'
                    ? 'command'
                    : target.probe === 'health'
                      ? 'docker'
                      : 'http',
            checkConfig: {
                kind:
                    target.probe === 'command'
                        ? 'command'
                        : target.probe === 'health'
                          ? 'docker'
                          : 'http',
                lane: 'container',
                ...(target.command === null ? {} : { hasCommand: true }),
                path: input.service.healthCheckPath ?? '/',
                port: input.service.healthCheckPort ?? input.service.port,
            },
            details: {
                httpStatus: result.httpStatus,
                target: 'container',
                probe: target.probe,
                nodeId: result.nodeId,
                container: result.container,
                exitCode: result.exitCode,
            },
        } satisfies ProbeOutcome
    })
}
