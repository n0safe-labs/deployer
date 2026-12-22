import { Context, Duration, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type { ServiceProcess } from '@deployer/contracts-entities'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
    imageDigestOf,
    platformOverlayForPrefix,
} from '@deployer/docker'
import { ConfigNotFoundError } from '@deployer/shared/core/modules/traefik/errors/index'
import {
    TraefikService,
    type TraefikServiceShape,
} from '@deployer/shared/core/modules/traefik/services/traefik.service'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import { recordRuntimeBindingOptional } from '../../deployment/services/runtime-binding/deployment-runtime-binding.service'
import { resolveContainerImage } from '../base/container-image.guard'
import { mountSourceViolation } from '../base/mount-guard/mount-source.guard'
import { assertSingleContainerRunnerSupportsPod } from '../base/pod-guard/pod-guard'
import {
    canaryControlAction,
    canaryObservationProblem,
    canaryWindowForStep,
    nextCanaryControlPollMs,
    resolveCanarySteps,
    type CanaryObservation,
} from '../base/release-canary'
import {
    healthCheckPathOf,
    resolveWorkloadHealthcheck,
} from '../base/service-healthcheck/service-healthcheck'
import {
    buildWorkloadHardening,
    dockerHardeningHostConfig,
} from '../base/workload-hardening'
import {
    isRuntimeDoorMountTarget,
    isTrustedWorkloadTokenFileMount,
    resolveWorkloadRuntimeProvisioning,
    selectWorkloadTokenFileMount,
    WORKLOAD_TOKEN_MOUNT_DIR,
    workloadRuntimeEnvironment,
    workloadTokenFileDeliveryViolation,
} from '../base/workload-runtime.guard'
import {
    WorkloadEgress,
    type WorkloadEgressRequest,
    type WorkloadEgressServices,
} from '../egress/workload-egress.service'
import { NODE_AGENT_RUNTIME_DIR } from '../node-agent-runtime.consts'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../registry-credentials.service'
import { RunnerEnvPort } from '../runners.ports'

import {
    buildFallbackSubdomain,
    materializeStorageBinding,
    priorServiceContainersFilter,
    resolveRuntimeConvergenceConfig,
    sanitizeEnvironmentVariables,
    sanitizeExecutorLabels,
    sanitizeStartupCommand,
} from './docker-runner.helpers'

import type {
    DeploymentRuntimeRunner,
    HealthGateResult,
    RuntimeExecutionInput,
} from '../runtime-runner.interface'

const RUNNER_TYPE = 'docker' as const

/** One container a multi-process service starts. The `web` plan owns the route. */
type ProcessContainerPlan = {
    readonly name: string
    readonly command: string | null
    /** Owns the published ports and the readiness gate. */
    readonly isPrimary: boolean
    /** Joins the service-id alias, so the ingress reaches every web replica. */
    readonly sharesServiceAlias: boolean
    readonly processName: string
    /** Per-process overrides; absent falls back to the service-level limits. */
    readonly cpuShares?: number | undefined
    readonly memoryLimitBytes?: number | undefined
    /** Extra environment for this process; overrides the service map per key. */
    readonly environmentVariables?: Readonly<Record<string, string>> | undefined
    /** The process's own Docker healthcheck, workers included. */
    readonly healthCheck?:
        | {
              readonly command: string
              readonly intervalSeconds?: number | undefined
              readonly timeoutSeconds?: number | undefined
              readonly retries?: number | undefined
              readonly startPeriodSeconds?: number | undefined
          }
        | undefined
}

/** `512m`, `1g`, or a bare byte count — the same grammar the service limits use. */
function parseMemoryBytes(value: string | undefined): number | undefined {
    if (value === undefined) return undefined
    const match = /^(\d+(?:\.\d+)?)\s*([kmg])?b?$/i.exec(value.trim())
    if (match === null) return undefined
    const amount = Number(match[1])
    if (!Number.isFinite(amount)) return undefined
    const unit = (match[2] ?? '').toLowerCase()
    const factor =
        unit === 'g'
            ? 1_073_741_824
            : unit === 'm'
              ? 1_048_576
              : unit === 'k'
                ? 1_024
                : 1
    return Math.trunc(amount * factor)
}

/** A CPU count in cores; `0.5` becomes half a core. */
function parseCpuCores(value: string | undefined): number | undefined {
    if (value === undefined) return undefined
    const amount = Number(value.trim())
    return Number.isFinite(amount) && amount > 0 ? amount : undefined
}

function processOverrides(process: ServiceProcess | undefined): {
    cpuShares?: number
    memoryLimitBytes?: number
    environmentVariables?: Readonly<Record<string, string>>
    healthCheck?: {
        readonly command: string
        readonly intervalSeconds?: number | undefined
        readonly timeoutSeconds?: number | undefined
        readonly retries?: number | undefined
        readonly startPeriodSeconds?: number | undefined
    }
} {
    if (process === undefined) return {}
    const limits = process.resourceLimits
    const cpuShares = parseCpuCores(limits?.cpu)
    const memoryLimitBytes = parseMemoryBytes(limits?.memory)
    return {
        ...(cpuShares === undefined ? {} : { cpuShares }),
        ...(memoryLimitBytes === undefined ? {} : { memoryLimitBytes }),
        ...(process.environmentVariables === undefined ||
        Object.keys(process.environmentVariables).length === 0
            ? {}
            : { environmentVariables: process.environmentVariables }),
        ...(process.healthCheck === undefined
            ? {}
            : {
                  healthCheck: {
                      command: process.healthCheck.command,
                      ...(process.healthCheck.intervalSeconds === undefined
                          ? {}
                          : {
                                intervalSeconds:
                                    process.healthCheck.intervalSeconds,
                            }),
                      ...(process.healthCheck.timeoutSeconds === undefined
                          ? {}
                          : {
                                timeoutSeconds:
                                    process.healthCheck.timeoutSeconds,
                            }),
                      ...(process.healthCheck.retries === undefined
                          ? {}
                          : { retries: process.healthCheck.retries }),
                      ...(process.healthCheck.startPeriodSeconds === undefined
                          ? {}
                          : {
                                startPeriodSeconds:
                                    process.healthCheck.startPeriodSeconds,
                            }),
                  },
              }),
    }
}

/** A process healthcheck in the engine's nanosecond shape. */
function processHealthcheckConfig(
    healthCheck: NonNullable<ProcessContainerPlan['healthCheck']>
): {
    Test: string[]
    Interval: number
    Timeout: number
    Retries: number
    StartPeriod?: number
} {
    return {
        Test: ['CMD-SHELL', healthCheck.command],
        Interval: (healthCheck.intervalSeconds ?? 30) * 1_000_000,
        Timeout: (healthCheck.timeoutSeconds ?? 10) * 1_000_000,
        Retries: healthCheck.retries ?? 3,
        ...(healthCheck.startPeriodSeconds === undefined ||
        healthCheck.startPeriodSeconds <= 0
            ? {}
            : { StartPeriod: healthCheck.startPeriodSeconds * 1_000_000 }),
    }
}

/** Service env first, then the process map, so a process key wins. */
function processEnvironment(
    base: readonly string[],
    overrides: Readonly<Record<string, string>> | undefined
): string[] {
    if (overrides === undefined || Object.keys(overrides).length === 0) {
        return [...base]
    }
    const byKey = new Map<string, string>()
    for (const entry of base) {
        const separator = entry.indexOf('=')
        byKey.set(separator === -1 ? entry : entry.slice(0, separator), entry)
    }
    for (const [key, value] of Object.entries(overrides)) {
        byKey.set(key, `${key}=${value}`)
    }
    return [...byKey.values()]
}

/** Hard ceiling so a bad saved replica count cannot exhaust the host. */
const MAX_PROCESS_CONTAINERS = 20

/**
 * Turn a Procfile-style process list into the containers this deployment creates.
 * A service with no list (or one process) keeps its historic single-container
 * name, so every existing release and route stays valid. Each process gets its
 * own command override and replica count; the single `web` process is primary.
 */
function buildProcessContainerPlans(
    baseName: string,
    processes: readonly ServiceProcess[],
    startupCommand: string | null,
    serviceReplicas: number | null
): ProcessContainerPlan[] {
    const guard = (total: number): void => {
        if (total > MAX_PROCESS_CONTAINERS) {
            throw new RuntimeInvalid({
                reason: `The deployment starts ${String(total)} containers; the limit is ${String(MAX_PROCESS_CONTAINERS)}`,
            })
        }
    }
    // No declared process list: the service's replica count is the number of
    // identical web containers. They all share the service alias, so the ingress
    // reaches the set instead of the first container only.
    if (processes.length === 0) {
        if (serviceReplicas === 0) {
            throw new RuntimeInvalid({
                reason: 'Scaling a docker-runner service to zero is not supported; pause the service instead',
            })
        }
        const replicas = Math.max(
            1,
            Math.min(serviceReplicas ?? 1, MAX_PROCESS_CONTAINERS)
        )
        guard(replicas)
        return Array.from({ length: replicas }, (_, index) => ({
            name:
                replicas === 1 ? baseName : `${baseName}-${String(index + 1)}`,
            command: startupCommand,
            isPrimary: index === 0,
            sharesServiceAlias: true,
            processName: 'web',
        }))
    }
    // One declared process keeps the historic single-container name, so every
    // existing route and log link stays valid. Its own replica count still
    // expands to several containers.
    if (processes.length === 1) {
        const process = processes[0]
        if (process === undefined) return []
        const replicas = Math.max(1, Math.trunc(process.replicas))
        guard(replicas)
        return Array.from({ length: replicas }, (_, index) => ({
            name:
                replicas === 1
                    ? baseName
                    : `${baseName}-${process.name}-${String(index + 1)}`,
            command:
                process.command ??
                (process.role === 'web' ? startupCommand : null),
            isPrimary: index === 0,
            sharesServiceAlias: process.role === 'web',
            processName: process.name,
            ...processOverrides(process),
        }))
    }
    const plans: ProcessContainerPlan[] = []
    let total = 0
    for (const process of processes) {
        const replicas = Math.max(1, Math.trunc(process.replicas))
        total += replicas
        guard(total)
        for (let index = 0; index < replicas; index++) {
            const suffix =
                replicas === 1
                    ? process.name
                    : `${process.name}-${String(index + 1)}`
            plans.push({
                name: `${baseName}-${suffix}`,
                command:
                    process.command ??
                    (process.role === 'web' ? startupCommand : null),
                isPrimary: process.role === 'web' && index === 0,
                sharesServiceAlias: process.role === 'web',
                processName: process.name,
                ...processOverrides(process),
            })
        }
    }
    return plans
}

/**
 * What this runner reads from the Effect context while a run is in flight: the engine it talks to,
 * the Traefik surface it converges the route through, and — because those Traefik methods reach
 * further — the repository behind them. Written as the tag plus its own open requirements, so it
 * cannot drift from the methods it calls.
 */
export type DockerRuntimeRunnerRequirements =
    | DockerEngine
    | DeploymentRepositoryPort
    | TraefikService
    | RunnerEnvPort
    | RegistryCredentials
    | RegistryCredentialsRequirements
    | RequirementsOf<TraefikServiceShape>
    | WorkloadEgress
    | WorkloadEgressServices

/**
 * Runs a deployment as a plain container: replaces the deployment's previous containers, starts
 * the new one, applies and verifies its Traefik route, then holds it to the readiness gate. A
 * container created by a run that then fails is removed, including when the run is interrupted.
 *
 * The other image-based runners (dockerfile, compose, nixpacks, buildpack, railpack) are this
 * runner behind their own input preparation.
 *
 * Every step below IS the logic: a collaborator is yielded where it is used, and the pieces shared by
 * more than one step are `private` methods that name the tags they yield. There is no `ports` record
 * and no `buildDockerRuntimeRunner(ports)` factory (`docs/architecture/service-implementation-rule.md`).
 */
export class DockerRuntimeRunner extends Context.Service<
    DockerRuntimeRunner,
    DeploymentRuntimeRunner<DockerRuntimeRunnerRequirements>
>()('runtime/DockerRuntimeRunner') {
    static readonly live = class DockerRuntimeRunnerImpl implements DeploymentRuntimeRunner<DockerRuntimeRunnerRequirements> {
        readonly runnerType = RUNNER_TYPE

        /** Traefik's config for this service, created on first use so a retry has something to sync. */
        private bootstrapDefaultTraefikConfiguration(
            serviceId: string
        ): Effect.Effect<
            void,
            RuntimeInvalid,
            DockerRuntimeRunnerRequirements
        > {
            return Effect.gen(function* () {
                const traefik = yield* TraefikService
                yield* traefik
                    .createServiceConfiguration(serviceId, {
                        domain: 'localhost',
                        subdomain: buildFallbackSubdomain(serviceId),
                        port: 80,
                        sslEnabled: false,
                        pathPrefix: '/',
                        isActive: true,
                    })
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new RuntimeInvalid({ reason: error.message })
                        )
                    )
            })
        }

        /**
         * One sync attempt plus the health snapshot the verification reports. The return type is left
         * to inference: `SyncResult` is a discriminated union of a success and an error form, and both
         * carry different fields the caller narrows through `success`.
         */
        private syncRoute(serviceId: string) {
            return Effect.gen(function* () {
                const traefik = yield* TraefikService
                const syncResult =
                    yield* traefik.syncServiceConfiguration(serviceId)
                if (!syncResult.success) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: syncResult.message })
                    )
                }
                const healthSummary = yield* traefik.getHealthStatus()
                return { syncResult, healthSummary }
            })
        }

        /**
         * Applies and verifies the route, retrying with a growing delay. A missing configuration is
         * bootstrapped once and the attempt repeated; anything else consumes the attempt budget.
         */
        private applyRouteAndVerify(
            serviceId: string,
            maxAttempts: number,
            retryBaseDelayMs: number
        ): Effect.Effect<
            {
                applied: boolean
                syncResult: {
                    configId: string
                    configName: string
                    action: string
                    message: string
                    syncedAt: string | null
                }
                healthSummary: unknown
                attempts: number
                verifiedAt: string
            },
            RuntimeInvalid,
            DockerRuntimeRunnerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                let lastErrorMessage: string | null = null
                let attemptedAutoBootstrap = false

                for (
                    let attemptNumber = 1;
                    attemptNumber <= maxAttempts;
                    attemptNumber += 1
                ) {
                    if (attemptNumber > 1) {
                        yield* Effect.sleep(
                            retryBaseDelayMs * (attemptNumber - 1)
                        )
                    }

                    const outcome = yield* this.syncRoute(serviceId).pipe(
                        Effect.map((value) => ({ ok: true as const, value })),
                        Effect.catch((error) =>
                            Effect.succeed({ ok: false as const, error })
                        )
                    )
                    if (outcome.ok) {
                        const { syncResult, healthSummary } = outcome.value
                        const verifiedAt = new Date().toISOString()
                        return {
                            applied: true as const,
                            syncResult: {
                                configId: syncResult.configId,
                                configName: syncResult.configName,
                                action: syncResult.action,
                                message: syncResult.message,
                                // `SyncResult` carries no timestamp of its own; the file was written in
                                // this attempt, so the attempt's clock is the sync time.
                                syncedAt: verifiedAt,
                            },
                            healthSummary,
                            attempts: attemptNumber,
                            verifiedAt,
                        }
                    }

                    if (
                        !attemptedAutoBootstrap &&
                        outcome.error instanceof ConfigNotFoundError
                    ) {
                        yield* this.bootstrapDefaultTraefikConfiguration(
                            serviceId
                        )
                        attemptedAutoBootstrap = true
                        continue
                    }
                    lastErrorMessage =
                        outcome.error instanceof Error
                            ? outcome.error.message
                            : String(outcome.error)
                }

                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Traefik route apply/verification failed after ${String(maxAttempts)} attempts: ${lastErrorMessage ?? 'unknown error'}`,
                    })
                )
            })
        }

        /**
         * DEPLOY-071: a running container already carrying the exact name and image this run would create.
         * That is the workload an automatic restore puts back, so it is verified in place instead of being
         * stopped and recreated — replacing it would drop the requests it is serving for no gain. A name
         * held by a different image is not reused: the conflict must surface, not be papered over.
         */
        private findRunningContainerByName(
            containerName: string,
            containerImage: string
        ) {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const rows = yield* docker.containers.list({
                    filters: { name: [containerName] },
                })
                const match = rows.find(
                    (row) =>
                        row.Image === containerImage &&
                        row.Names.some(
                            (name) =>
                                name === containerName ||
                                name === `/${containerName}`
                        )
                )
                return match?.Id ?? null
            })
        }

        /** DEPLOY-069: poll the container's OWN healthcheck when no probe URL is used. */
        private waitForContainerHealthcheck(
            docker: DockerEngineShape,
            containerId: string,
            config: { maxRetries: number; retryIntervalMs: number }
        ) {
            return Effect.gen(function* () {
                for (let attempt = 1; attempt <= config.maxRetries; attempt++) {
                    if (yield* docker.containers.isHealthy(containerId)) {
                        return true
                    }
                    if (attempt < config.maxRetries) {
                        yield* Effect.sleep(config.retryIntervalMs)
                    }
                }
                return false
            })
        }

        /** Holds the container to its readiness probe; a container that never answers fails the run. */
        private enforceReadinessHealthGate(
            containerId: string,
            healthCheckUrl: string | null,
            config: { maxRetries: number; retryIntervalMs: number },
            options: {
                /** DEPLOY-069: the container carries a healthcheck from the saved config. */
                awaitHealthcheck: boolean
                healthCheckPath: string | null
            }
        ): Effect.Effect<
            HealthGateResult,
            RuntimeInvalid,
            DockerRuntimeRunnerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                // DEPLOY-069: with no probe URL, the container's own healthcheck is
                // what the gate waits for.
                const awaitOwnHealthcheck =
                    options.awaitHealthcheck && healthCheckUrl === null
                const isHealthy = yield* awaitOwnHealthcheck
                    ? this.waitForContainerHealthcheck(
                          docker,
                          containerId,
                          config
                      )
                    : docker.containers.waitForHealth(containerId, {
                          maxRetries: config.maxRetries,
                          retryIntervalMs: config.retryIntervalMs,
                          ...(healthCheckUrl === null
                              ? {}
                              : { healthCheckUrl }),
                      })
                if (!isHealthy) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Readiness health gate failed for container '${containerId}' after ${String(config.maxRetries)} retries`,
                        })
                    )
                }
                return {
                    passed: true as const,
                    mode:
                        healthCheckUrl !== null
                            ? ('http' as const)
                            : options.awaitHealthcheck
                              ? ('container_healthcheck' as const)
                              : ('container_running' as const),
                    containerId,
                    healthCheckUrl,
                    healthCheckPath: options.healthCheckPath,
                    maxRetries: config.maxRetries,
                    retryIntervalMs: config.retryIntervalMs,
                    verifiedAt: new Date().toISOString(),
                }
            })
        }

        /** One health/metric sample of a container the canary is exposing. */
        private observeCanaryContainer(
            docker: DockerEngineShape,
            containerId: string
        ): Effect.Effect<CanaryObservation> {
            return docker.containers.health(containerId).pipe(
                Effect.map((health) => ({
                    healthy: health.isHealthy,
                    status: health.status,
                    restartCount: health.restartCount,
                    ...(health.resources.memoryUsage === undefined
                        ? {}
                        : { memoryUsageBytes: health.resources.memoryUsage }),
                    ...(health.resources.memoryLimit === undefined
                        ? {}
                        : { memoryLimitBytes: health.resources.memoryLimit }),
                })),
                Effect.catch(() =>
                    Effect.succeed({
                        healthy: false,
                        status: 'unreachable',
                        restartCount: 0,
                    })
                )
            )
        }

        /**
         * Run the weighted ramp: publish each step's window, poll health and the
         * operator's control between steps, and stop on the first failed sample.
         * The caller owns cleanup (containers, window) so a failed step cannot
         * leave a route pointing at a version that is about to be removed.
         */
        private runCanaryRamp(input: {
            deploymentId: string
            oldContainerName: string
            newContainerName: string
            steps: ReturnType<typeof resolveCanarySteps>
            observe: Effect.Effect<CanaryObservation>
        }): Effect.Effect<
            {
                outcome: 'promoted' | 'aborted' | 'failed'
                reason: string | null
            },
            never,
            DockerRuntimeRunnerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DeploymentRepositoryPort
                const startedAt = new Date().toISOString()
                const baseline = yield* input.observe
                for (let index = 0; index < input.steps.length; index++) {
                    const step = input.steps[index]
                    if (step === undefined) continue
                    const window = canaryWindowForStep({
                        oldContainerName: input.oldContainerName,
                        newContainerName: input.newContainerName,
                        stepIndex: index,
                        steps: input.steps,
                        startedAt,
                    })
                    yield* Effect.tryPromise(() =>
                        repository.mergeMetadata(input.deploymentId, {
                            canary: window,
                        })
                    ).pipe(Effect.ignore)
                    yield* Effect.logInfo(
                        `Canary step ${String(index + 1)}/${String(input.steps.length)}: sending ${String(step.weight)}% to ${input.newContainerName}`
                    )
                    const stepStarted = Date.now()
                    for (;;) {
                        const record = yield* Effect.tryPromise(() =>
                            repository.findById(input.deploymentId)
                        ).pipe(
                            Effect.catch(() =>
                                Effect.succeed(
                                    null as {
                                        metadata?: Record<
                                            string,
                                            unknown
                                        > | null
                                    } | null
                                )
                            )
                        )
                        const control = canaryControlAction(record?.metadata)
                        if (control !== null) {
                            yield* Effect.tryPromise(() =>
                                repository.mergeMetadata(input.deploymentId, {
                                    canaryControl: null,
                                })
                            ).pipe(Effect.ignore)
                            if (control === 'abort') {
                                return {
                                    outcome: 'aborted' as const,
                                    reason: 'Canary aborted by an operator',
                                }
                            }
                            break
                        }
                        const observation = yield* input.observe
                        const problem = canaryObservationProblem(
                            observation,
                            baseline
                        )
                        if (problem !== null) {
                            return {
                                outcome: 'failed' as const,
                                reason: problem,
                            }
                        }
                        const elapsed = Date.now() - stepStarted
                        if (elapsed >= step.pauseMs) break
                        yield* Effect.sleep(
                            nextCanaryControlPollMs(step.pauseMs, elapsed)
                        )
                    }
                }
                return { outcome: 'promoted' as const, reason: null }
            })
        }

        executeRuntime(
            input: RuntimeExecutionInput
        ): ReturnType<
            DeploymentRuntimeRunner<DockerRuntimeRunnerRequirements>['executeRuntime']
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const env = yield* RunnerEnvPort
                const runtimeProvisioning = yield* Effect.try({
                    try: () => resolveWorkloadRuntimeProvisioning(env),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({
                                  reason: `Invalid workload runtime door configuration: ${String(cause)}`,
                              }),
                })
                yield* Effect.try({
                    try: () => {
                        assertSingleContainerRunnerSupportsPod(
                            input,
                            RUNNER_TYPE
                        )
                    },
                    catch: (cause) => cause,
                })
                const {
                    deployment,
                    artifact,
                    healthGateConfig,
                    healthCheck,
                    storageBinding,
                    executorOptions,
                    convergenceConfig,
                } = input
                // DEPLOY-069: the saved service health config becomes the container's
                // Docker healthcheck (and the gate polls it), so a failing healthcheck
                // fails the deploy instead of a "is the process up" check.
                const workloadHealthcheck = resolveWorkloadHealthcheck(
                    healthCheck ?? null
                )
                const healthCheckPath = healthCheckPathOf(
                    healthCheck ?? null,
                    deployment.healthCheckUrl
                )
                // dockerode health intervals are nanoseconds.
                const containerHealthcheck = workloadHealthcheck
                    ? {
                          Test: workloadHealthcheck.test,
                          Interval: workloadHealthcheck.intervalMs * 1_000_000,
                          Timeout: workloadHealthcheck.timeoutMs * 1_000_000,
                          Retries: workloadHealthcheck.retries,
                          // PROJ-047: `StartPeriod` is optional/positive-only in the API.
                          ...(workloadHealthcheck.startPeriodMs > 0
                              ? {
                                    StartPeriod:
                                        workloadHealthcheck.startPeriodMs *
                                        1_000_000,
                                }
                              : {}),
                      }
                    : null
                const sanitizedExecutorLabels = yield* Effect.try({
                    try: () => sanitizeExecutorLabels(executorOptions?.labels),
                    catch: (cause) => cause,
                })
                const sanitizedStartupCommand = yield* Effect.try({
                    try: () =>
                        sanitizeStartupCommand(executorOptions?.startupCommand),
                    catch: (cause) => cause,
                })
                const sanitizedEnvironmentVariables =
                    sanitizeEnvironmentVariables(
                        yield* Effect.try({
                            try: () =>
                                workloadRuntimeEnvironment(
                                    runtimeProvisioning,
                                    executorOptions?.environmentVariables
                                ),
                            catch: (cause) => cause,
                        })
                    )
                const resolvedConvergenceConfig =
                    resolveRuntimeConvergenceConfig(convergenceConfig)
                // DEPLOY-056: Traefik reaches a container by NAME, and a name only resolves on a
                // network the ingress also joined. `bridge` is Docker's node-local bridge, which the
                // ingress never joins — and it is every service's stored default — so a container
                // asking for it would be published as a route that can only answer 502. Both `bridge`
                // and "no choice" therefore mean the platform network; `host` and an explicit overlay
                // stay as they were asked for.
                // ponytail: attach only, do not create the overlay here (a plain-docker host has
                // no swarm manager); it is bootstrapped with the platform. Add an ensure when the
                // standalone runner must work on a bare engine (DEPLOY-058).
                // A compose stack names the network its ingress joins
                // (`DEPLOYER_RUNTIME_NETWORK`); a swarm stack leaves it unset and the
                // platform overlay is the ingress network.
                const configuredNetwork = (
                    env.get('DEPLOYER_RUNTIME_NETWORK') ?? ''
                ).trim()
                const platformNetwork =
                    configuredNetwork !== ''
                        ? configuredNetwork
                        : platformOverlayForPrefix(env.get('DEPLOYER_PREFIX'))
                const requestedNetwork = deployment.networkMode
                const networkMode =
                    requestedNetwork === undefined ||
                    requestedNetwork === 'bridge'
                        ? platformNetwork
                        : requestedNetwork
                const fallbackName = `deployer-${deployment.serviceId.slice(0, 12)}-${deployment.deploymentId.slice(0, 8)}`
                const containerName =
                    artifact.containerName ??
                    deployment.deploymentContainerName ??
                    fallbackName
                // ── Rollout strategy ────────────────────────────────────────
                // Resolved at plan time (environment override applied). The
                // strategy decides whether the old version stops first, how long
                // both versions stay live, and the deadline for the whole swap.
                const strategy = input.deployment.deploymentStrategy ?? {
                    mode: 'rolling' as const,
                }
                const stopFirst =
                    strategy.mode === 'recreate' ||
                    (strategy.mode === 'rolling' &&
                        (strategy.maxUnavailable ?? 0) > 0 &&
                        (strategy.maxSurge ?? 1) === 0)
                const observationMs =
                    strategy.mode === 'blue-green'
                        ? Math.max(0, strategy.drainSeconds ?? 10) * 1000
                        : strategy.mode === 'canary'
                          ? Math.max(
                                0,
                                strategy.canaryPauseSeconds ??
                                    strategy.drainSeconds ??
                                    15
                            ) * 1000
                          : 0
                const progressDeadlineSeconds = Math.max(
                    1,
                    strategy.progressDeadlineSeconds ?? 900
                )
                // ── Multi-process ───────────────────────────────────────────
                // PROJ-048: a declared process list runs one container per
                // process (and per replica), all from the same image. Only the
                // primary `web` container gets the route, ports and health gate.
                let processPlans = yield* Effect.try({
                    try: () =>
                        buildProcessContainerPlans(
                            containerName,
                            input.runtimeRunnerOptions?.processes ?? [],
                            sanitizedStartupCommand,
                            deployment.replicas ?? null
                        ),
                    catch: (cause) => cause,
                })
                processPlans = yield* Effect.try({
                    try: () =>
                        processPlans.map((plan) => ({
                            ...plan,
                            environmentVariables: workloadRuntimeEnvironment(
                                runtimeProvisioning,
                                plan.environmentVariables
                            ),
                        })),
                    catch: (cause) => cause,
                })
                const multiProcess = processPlans.length > 1
                const containerImage = yield* Effect.try({
                    try: () =>
                        resolveContainerImage(
                            artifact,
                            deployment,
                            RUNNER_TYPE
                        ),
                    catch: (cause) => cause,
                })
                // The image may be a private one the platform pushed; the pull must authenticate with
                // the stored credential instead of failing anonymously at the daemon.
                const credentialSource = yield* RegistryCredentials
                const registryAuth =
                    yield* credentialSource.authForImage(containerImage)
                // C10: the primary network the container joins. `platform` keeps the
                // platform network; static/none replace it with the egress bridge below.
                let workloadNetworkMode = networkMode
                const managedLabels = {
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'deployment_service',
                    'deployer.managed_reason': 'deployment_execution',
                    'deployer.deployment_id': deployment.deploymentId,
                    'deployer.service_id': deployment.serviceId,
                    ...(deployment.projectId
                        ? { 'deployer.project_id': deployment.projectId }
                        : {}),
                    ...(deployment.environment
                        ? { 'deployer.environment': deployment.environment }
                        : {}),
                    'deployer.network_mode': workloadNetworkMode,
                    'deployer.runtime_runner': RUNNER_TYPE,
                    'deployer.image_ref': containerImage,
                }
                // ── C10: the workload's egress boundary ─────────────────────────
                // `platform` keeps the platform network and its NAT. `static`/`none`
                // create a per-service bridge the platform owns and make it the
                // container's primary network. `none` does NOT also join the platform
                // network: that network is shared and non-internal, so a second attachment
                // would restore exactly the egress the internal bridge removed.
                const egressMode = deployment.network?.egress.mode ?? 'platform'
                // Host networking is the host's namespace: there is no Docker bridge to
                // scope a `DOCKER-USER` jump to and no task IP to select. `none`/`static`
                // would be a promise this runner cannot keep; refuse them.
                const hostNetworking = networkMode === 'host'
                if (hostNetworking && egressMode !== 'platform') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Workload egress '${egressMode}' cannot be enforced with host networking: the host namespace has no per-workload bridge or task address to filter. Use bridge networking or choose network.egress = platform.`,
                        })
                    )
                }
                const egressBridgeName = `dkre-${egressMode.slice(0, 2)}${deployment.serviceId
                    .replace(/-/g, '')
                    .slice(0, 8)}`
                const egressNetworkName = `deployer-egress-${egressMode}-${deployment.serviceId.slice(0, 8)}`
                const egressSubnet =
                    deployment.network?.range ??
                    deployment.network?.egress.subnet ??
                    null
                if (egressMode === 'static' || egressMode === 'none') {
                    yield* docker.networks.ensureBridge({
                        name: egressNetworkName,
                        labels: {
                            ...managedLabels,
                            'deployer.egress': egressMode,
                        },
                        internal: egressMode === 'none',
                        ...(egressSubnet === null
                            ? {}
                            : { subnet: egressSubnet }),
                        options: {
                            'com.docker.network.bridge.name': egressBridgeName,
                        },
                    })
                    workloadNetworkMode = egressNetworkName
                }
                // The rules are NOT installed here: this process has no iptables and no
                // NET_ADMIN. The plan only resolves the policy and its labels; the node
                // agent installs and verifies the chain, and reconciles every labelled
                // container on this node from them.
                const workloadEgress = yield* WorkloadEgress
                const egressRequest: WorkloadEgressRequest = {
                    mode: egressMode,
                    serviceName: containerName,
                    deploymentId: deployment.deploymentId,
                    serviceId: deployment.serviceId,
                    projectId: deployment.projectId ?? null,
                    boundaryId: deployment.projectId ?? deployment.serviceId,
                    networkName:
                        egressMode === 'platform'
                            ? networkMode
                            : egressNetworkName,
                    boundaryNetworkName:
                        egressMode === 'platform' ? null : egressNetworkName,
                    // Standalone Docker has no shared project overlay: each workload's
                    // boundary is its own bridge, so there is nothing to cross-isolate.
                    platformNetworkName: null,
                    platformIsolation: 'optional',
                    boundarySubnet:
                        egressMode === 'platform' ? null : egressSubnet,
                    interfaceName:
                        deployment.network?.egress.interfaceName ?? null,
                    staticDestinations:
                        deployment.network?.egress.staticDestinations ?? [],
                    dnsResolvers: deployment.network?.egress.dnsResolvers ?? [],
                }
                // Host networking has no workload boundary to label; platform is the only
                // mode allowed there and it is the host's own NAT path.
                const egressPlan = hostNetworking
                    ? { labels: {} as Record<string, string> }
                    : yield* workloadEgress.plan(egressRequest)
                Object.assign(managedLabels, egressPlan.labels)
                const storageMaterialization: ReturnType<
                    typeof materializeStorageBinding
                > = yield* Effect.try({
                    try: () => materializeStorageBinding(storageBinding),
                    catch: (cause) => cause,
                })
                // Layer-2 guard: a user mount naming a host/engine path is
                // rejected before HostConfig.Mounts is built or the engine sees
                // it. Platform mounts (storage, the runtime volume and the
                // workflow's trusted token-directory mount) are built by this
                // runner / the workflow, not declared by the user, so only the
                // exact trusted token mount is exempted here; every other mount
                // targeting the runtime directories is validated and dropped.
                const tokenMountContext = {
                    deploymentId: deployment.deploymentId,
                    serviceId: deployment.serviceId,
                    env,
                }
                const trustedTokenMount = selectWorkloadTokenFileMount(
                    deployment.mounts,
                    tokenMountContext
                )
                const userDeploymentMounts = (deployment.mounts ?? []).filter(
                    (mount) =>
                        !isTrustedWorkloadTokenFileMount(
                            mount,
                            tokenMountContext
                        )
                )
                const mountViolation = mountSourceViolation([
                    ...userDeploymentMounts,
                    ...(input.runtimeRunnerOptions?.mounts ?? []),
                ])
                if (mountViolation !== null) {
                    return yield* Effect.fail(mountViolation)
                }
                const tokenFileMount = runtimeProvisioning.enabled
                    ? trustedTokenMount
                    : null
                const tokenDeliveryViolation =
                    workloadTokenFileDeliveryViolation({
                        provisioning: runtimeProvisioning,
                        environmentVariables:
                            executorOptions?.environmentVariables,
                        tokenMount: tokenFileMount,
                        deploymentId: deployment.deploymentId,
                        serviceId: deployment.serviceId,
                    })
                if (tokenDeliveryViolation !== null) {
                    return yield* Effect.fail(tokenDeliveryViolation)
                }
                const hardening = buildWorkloadHardening({
                    ...(runtimeProvisioning.enabled
                        ? {
                              uid: runtimeProvisioning.socketUid,
                              gid: runtimeProvisioning.socketGid,
                          }
                        : {}),
                    ...(typeof deployment.memoryLimitBytes === 'number' &&
                    deployment.memoryLimitBytes > 0
                        ? { memoryLimitBytes: deployment.memoryLimitBytes }
                        : {}),
                    ...(typeof deployment.cpuShares === 'number' &&
                    deployment.cpuShares > 0
                        ? {
                              nanoCpus: Math.trunc(
                                  deployment.cpuShares * 1_000_000_000
                              ),
                          }
                        : {}),
                })
                const hostConfig = {
                    ...dockerHardeningHostConfig(hardening),
                    ...(runtimeProvisioning.enabled
                        ? {
                              GroupAdd: [String(runtimeProvisioning.socketGid)],
                          }
                        : {}),
                    NetworkMode: workloadNetworkMode,
                    // DEPLOY-061: a container that crashes was previously left dead — the
                    // engine's default is "no". `unless-stopped` restarts it, and an operator
                    // stopping it by hand still wins (unlike `always`). PROJ-042: a saved
                    // service policy wins; `maxAttempts` only applies to `on-failure`.
                    RestartPolicy:
                        deployment.restartPolicy === 'none'
                            ? { Name: 'no', MaximumRetryCount: 0 }
                            : deployment.restartPolicy === 'on-failure'
                              ? {
                                    Name: 'on-failure',
                                    MaximumRetryCount:
                                        deployment.restartMaxAttempts ?? 0,
                                }
                              : {
                                    Name: 'unless-stopped',
                                    MaximumRetryCount: 0,
                                },
                    ...(typeof deployment.cpuShares === 'number' &&
                    deployment.cpuShares > 0
                        ? {
                              NanoCpus: Math.trunc(
                                  deployment.cpuShares * 1_000_000_000
                              ),
                          }
                        : {}),
                    ...(typeof deployment.memoryLimitBytes === 'number' &&
                    deployment.memoryLimitBytes > 0
                        ? { Memory: Math.trunc(deployment.memoryLimitBytes) }
                        : {}),
                    ...((deployment.portMappings ?? []).filter(
                        (mapping) => mapping.hostPort !== undefined
                    ).length > 0
                        ? {
                              PortBindings: Object.fromEntries(
                                  (deployment.portMappings ?? [])
                                      .filter(
                                          (mapping) =>
                                              mapping.hostPort !== undefined
                                      )
                                      .map((mapping) => [
                                          `${String(mapping.containerPort)}/${mapping.protocol}`,
                                          [
                                              {
                                                  HostPort: String(
                                                      mapping.hostPort
                                                  ),
                                              },
                                          ],
                                      ])
                              ),
                          }
                        : {}),
                    ...(storageMaterialization.binds.length > 0
                        ? { Binds: storageMaterialization.binds }
                        : {}),
                    // The dedicated runtime volume is mounted ONLY when the
                    // deployment explicitly enabled the workload runtime door.
                    // Any user/storage mount already targeting the runtime dirs
                    // is always dropped so a user cannot inject their own mount
                    // where the runtime socket or token files live; the trusted
                    // platform token mount and runtime volume are appended last
                    // and win.
                    Mounts: [
                        ...storageMaterialization.mounts.filter(
                            (mount) => !isRuntimeDoorMountTarget(mount.Target)
                        ),
                        ...userDeploymentMounts
                            .filter(
                                (mount) =>
                                    !isRuntimeDoorMountTarget(mount.target)
                            )
                            .map((mount) => ({
                                Type: mount.type,
                                Source: mount.source,
                                Target: mount.target,
                                ReadOnly: mount.readOnly === true,
                            })),
                        ...(tokenFileMount === null
                            ? []
                            : [
                                  {
                                      Type: 'bind',
                                      Source: tokenFileMount.source,
                                      Target: WORKLOAD_TOKEN_MOUNT_DIR,
                                      ReadOnly: true,
                                  },
                              ]),
                        ...(runtimeProvisioning.enabled
                            ? [
                                  {
                                      Type: 'volume',
                                      Source: runtimeProvisioning.volumeName,
                                      Target: NODE_AGENT_RUNTIME_DIR,
                                  },
                              ]
                            : []),
                    ] as NonNullable<
                        CreateContainerOptions['HostConfig']
                    >['Mounts'],
                }

                const createdContainerIds: string[] = []
                const removeCreatedContainers = Effect.suspend(() =>
                    Effect.forEach(
                        createdContainerIds,
                        (id) =>
                            docker.containers.remove(id).pipe(Effect.ignore),
                        { discard: true }
                    )
                )

                return yield* Effect.gen({ self: this }, function* () {
                    // DEPLOY-071: the previous deployment's container is still serving when this run is an
                    // automatic restore. Reuse it — a stop/create cycle here would fail the requests the
                    // rollback exists to protect — and only create a container when nothing is running
                    // under that name.
                    let containerId: string | null = null
                    let primaryContainerName = containerName
                    // DEPLOY-071: only a start-first strategy may reuse the running
                    // workload (an automatic restore). Recreate must replace it.
                    if (!multiProcess && !stopFirst) {
                        containerId = yield* this.findRunningContainerByName(
                            containerName,
                            containerImage
                        )
                    }
                    if (containerId === null) {
                        // A planned name is held by the previous deployment (or by
                        // this deployment's failed attempt). Docker refuses a second
                        // container under a name in use, and that container is ours
                        // (`deployer.managed`): replacing it is what a redeploy means.
                        for (const plan of processPlans) {
                            const occupied = yield* docker.containers.list({
                                filters: { name: [plan.name] },
                            })
                            for (const previous of occupied) {
                                if (
                                    previous.Labels['deployer.managed'] !==
                                    'true'
                                ) {
                                    continue
                                }
                                yield* docker.containers.remove(previous.Id)
                            }
                        }
                        yield* docker.containers.stopByDeployment(
                            deployment.deploymentId
                        )
                        const staleContainers =
                            yield* docker.containers.listByDeployment(
                                deployment.deploymentId
                            )
                        for (const stale of staleContainers) {
                            yield* docker.containers.remove(stale.id)
                        }
                        // A stop-first strategy (recreate, or a rolling update that
                        // allows unavailability) retires the old version before the
                        // new one starts. Start-first keeps it serving until the new
                        // version passes the gate below.
                        if (stopFirst) {
                            const previous = yield* docker.containers.list(
                                priorServiceContainersFilter({
                                    serviceId: deployment.serviceId,
                                    environment: deployment.environment,
                                })
                            )
                            for (const old of previous) {
                                yield* docker.containers
                                    .remove(old.Id)
                                    .pipe(Effect.ignore)
                            }
                        }

                        for (const plan of processPlans) {
                            const planHealthcheck =
                                plan.healthCheck === undefined
                                    ? undefined
                                    : processHealthcheckConfig(plan.healthCheck)
                            const planEnvironment = processEnvironment(
                                sanitizedEnvironmentVariables,
                                {
                                    ...storageMaterialization.environment,
                                    ...plan.environmentVariables,
                                }
                            )
                            const created = yield* docker.containers.create({
                                Image: containerImage,
                                name: plan.name,
                                ...(registryAuth === null
                                    ? {}
                                    : { registryAuth }),
                                Labels: {
                                    ...storageMaterialization.labels,
                                    ...sanitizedExecutorLabels,
                                    ...managedLabels,
                                    ...(multiProcess
                                        ? {
                                              'deployer.process_name':
                                                  plan.processName,
                                              'deployer.process_role':
                                                  plan.sharesServiceAlias
                                                      ? 'web'
                                                      : 'worker',
                                          }
                                        : {}),
                                },
                                ...(plan.command
                                    ? {
                                          Cmd: ['sh', '-lc', plan.command],
                                      }
                                    : {}),
                                ...(planEnvironment.length > 0
                                    ? { Env: planEnvironment }
                                    : {}),
                                ...(plan.isPrimary &&
                                (deployment.portMappings ?? []).length > 0
                                    ? {
                                          ExposedPorts: Object.fromEntries(
                                              (
                                                  deployment.portMappings ?? []
                                              ).map((mapping) => [
                                                  `${String(mapping.containerPort)}/${mapping.protocol}`,
                                                  {},
                                              ])
                                          ),
                                      }
                                    : {}),
                                ...(plan.isPrimary
                                    ? planHealthcheck === undefined
                                        ? containerHealthcheck === null
                                            ? {}
                                            : {
                                                  Healthcheck:
                                                      containerHealthcheck,
                                              }
                                        : { Healthcheck: planHealthcheck }
                                    : planHealthcheck === undefined
                                      ? {}
                                      : { Healthcheck: planHealthcheck }),
                                HostConfig: {
                                    ...hostConfig,
                                    // Per-process limits override the service's;
                                    // the process schema owns them so a worker can
                                    // be sized independently of web.
                                    ...(plan.cpuShares === undefined
                                        ? {}
                                        : {
                                              NanoCpus: Math.trunc(
                                                  plan.cpuShares * 1_000_000_000
                                              ),
                                          }),
                                    ...(plan.memoryLimitBytes === undefined
                                        ? {}
                                        : {
                                              Memory: Math.trunc(
                                                  plan.memoryLimitBytes
                                              ),
                                          }),
                                    // Only the primary publishes host ports; a
                                    // worker binding them would fail the deploy on
                                    // a port the primary already owns.
                                    ...(plan.isPrimary
                                        ? {}
                                        : { PortBindings: undefined }),
                                },
                                // The service id is the primary's name on the
                                // platform network, so a sibling and the ingress
                                // reach it as `http://<service-id>:<port>`. A
                                // worker joins the network under its own name only.
                                // C10: a dedicated egress bridge is the primary
                                // network, so the platform network is attached as a
                                // second endpoint; both carry the alias for the web
                                // container.
                                ...(workloadNetworkMode !== 'host' &&
                                workloadNetworkMode !== 'none' &&
                                egressMode !== 'none' &&
                                (plan.sharesServiceAlias ||
                                    workloadNetworkMode !== networkMode)
                                    ? {
                                          NetworkingConfig: {
                                              EndpointsConfig:
                                                  workloadNetworkMode ===
                                                  networkMode
                                                      ? {
                                                            [workloadNetworkMode]:
                                                                {
                                                                    ...(plan.sharesServiceAlias
                                                                        ? {
                                                                              Aliases:
                                                                                  [
                                                                                      deployment.serviceId,
                                                                                  ],
                                                                          }
                                                                        : {}),
                                                                },
                                                        }
                                                      : networkMode !==
                                                              'host' &&
                                                          networkMode !== 'none'
                                                        ? {
                                                              [networkMode]: {
                                                                  ...(plan.sharesServiceAlias
                                                                      ? {
                                                                            Aliases:
                                                                                [
                                                                                    deployment.serviceId,
                                                                                ],
                                                                        }
                                                                      : {}),
                                                              },
                                                          }
                                                        : {},
                                          },
                                      }
                                    : {}),
                            })
                            createdContainerIds.push(created.id)
                            if (plan.isPrimary) {
                                containerId = created.id
                                primaryContainerName = plan.name
                            }
                            yield* docker.containers.start(created.id)
                            // A worker/replica with its own healthcheck is held
                            // to it; one without is only checked for an immediate
                            // exit. That is what stops a release whose worker
                            // crashed at boot without inventing a probe.
                            if (!plan.isPrimary) {
                                const healthy =
                                    planHealthcheck === undefined
                                        ? yield* docker.containers.isHealthy(
                                              created.id
                                          )
                                        : yield* this.waitForContainerHealthcheck(
                                              docker,
                                              created.id,
                                              {
                                                  maxRetries:
                                                      healthGateConfig.maxRetries,
                                                  retryIntervalMs:
                                                      healthGateConfig.retryIntervalMs,
                                              }
                                          )
                                if (!healthy) {
                                    return yield* Effect.fail(
                                        new RuntimeInvalid({
                                            reason: `Replica '${plan.name}' (process '${plan.processName}') failed its startup check`,
                                        })
                                    )
                                }
                            }
                        }
                    }
                    if (containerId === null) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: 'The deployment created no primary container',
                            })
                        )
                    }
                    // C10/B03: the container is up but must not pass the readiness gate
                    // until the node agent confirmed its egress chain. A runtime without an
                    // agent link fails here instead of running the workload unfiltered.
                    if (!hostNetworking) {
                        const egress =
                            yield* workloadEgress.enforce(egressRequest)
                        yield* Effect.logInfo(
                            `Container ${containerName} egress ${egress.state} (chain=${egress.chain}, scope=${egress.scope})`
                        )
                    } else {
                        yield* Effect.logWarning(
                            `Container ${containerName} uses host networking; network.egress=platform is the host NAT path and no workload firewall is installed.`
                        )
                    }
                    // DEPLOY-005: the image is present on this engine now (the pull just happened), so
                    // the engine can name the exact bytes that started — a prebuilt `repo:tag` has no
                    // digest until it is pulled. A failed inspect must not fail a healthy deploy.
                    const imageDigest = yield* docker.images
                        .inspect(containerImage)
                        .pipe(
                            Effect.map((info) => imageDigestOf(info)),
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Could not read the digest of ${containerImage}: ${String(error)}`
                                ).pipe(Effect.as(null))
                            )
                        )

                    const routeVerification =
                        egressMode === 'none'
                            ? {
                                  applied: false as const,
                                  syncResult: {
                                      configId: deployment.serviceId,
                                      configName: deployment.serviceId,
                                      action: 'skipped_no_ingress',
                                      message:
                                          'network.egress=none: the workload is not attached to the platform network, so no route is published',
                                      syncedAt: null,
                                  },
                                  healthSummary: null,
                                  attempts: 0,
                                  verifiedAt: new Date().toISOString(),
                              }
                            : yield* this.applyRouteAndVerify(
                                  deployment.serviceId,
                                  resolvedConvergenceConfig.traefikSyncMaxAttempts,
                                  resolvedConvergenceConfig.retryBaseDelayMs
                              )
                    // An HTTP probe only makes sense for a service that SAVED a path.
                    // A TCP service (redis, a database) has no path and does not speak
                    // HTTP; probing it was a guaranteed 67-retry failure.
                    const savedHealthPath = (healthCheck?.path ?? '').trim()
                    const healthGate = yield* this.enforceReadinessHealthGate(
                        containerId,
                        savedHealthPath === ''
                            ? null
                            : deployment.healthCheckUrl,
                        healthGateConfig,
                        {
                            awaitHealthcheck:
                                workloadHealthcheck !== null ||
                                processPlans.some(
                                    (plan) =>
                                        plan.isPrimary &&
                                        plan.healthCheck !== undefined
                                ),
                            healthCheckPath,
                        }
                    )

                    const webContainers = processPlans.filter(
                        (plan) => plan.sharesServiceAlias
                    )
                    // DEPLOY-057: the containers this release replaces. Lookup is by
                    // service/environment label (not deployment id) — the old version is
                    // a DIFFERENT deployment and used to run forever. Images are kept for
                    // retention; a container already gone must not fail a healthy deploy.
                    const previousContainers = yield* docker.containers.list(
                        priorServiceContainersFilter({
                            serviceId: deployment.serviceId,
                            environment: deployment.environment,
                        })
                    )
                    // The list includes the containers this attempt just
                    // created; the weighted window is between the OLD release
                    // and the new one, so only the old side counts.
                    const oldContainers = previousContainers.filter(
                        (container) =>
                            container.Id !== containerId &&
                            !createdContainerIds.includes(container.Id)
                    )

                    // Blue-green/canary: keep BOTH versions serving while the new
                    // one is observed. A weighted split publishes each ramp step
                    // through the ingress; the 100% step cuts over explicitly.
                    // Manual promote/abort and failed health/metrics stop the
                    // ramp before the old version is retired.
                    const canarySteps =
                        strategy.mode === 'canary' ||
                        strategy.mode === 'blue-green'
                            ? resolveCanarySteps(strategy)
                            : []
                    const canaryOld =
                        canarySteps.length > 0 &&
                        webContainers.length === 1 &&
                        oldContainers.length === 1
                            ? oldContainers[0]
                            : undefined
                    const oldContainerName =
                        canaryOld === undefined
                            ? null
                            : (canaryOld.Names[0] ?? '').replace(/^\//, '')
                    const canaryActive =
                        oldContainerName !== null &&
                        oldContainerName !== '' &&
                        primaryContainerName !== ''
                    if (canarySteps.length > 0 && canaryActive) {
                        const repository = yield* DeploymentRepositoryPort
                        const ramp = yield* this.runCanaryRamp({
                            deploymentId: deployment.deploymentId,
                            oldContainerName,
                            newContainerName: primaryContainerName,
                            steps: canarySteps,
                            observe: this.observeCanaryContainer(
                                docker,
                                containerId
                            ),
                        })
                        yield* Effect.tryPromise(() =>
                            repository.removeMetadataKey(
                                deployment.deploymentId,
                                'canary'
                            )
                        ).pipe(Effect.ignore)
                        if (ramp.outcome !== 'promoted') {
                            return yield* Effect.fail(
                                new RuntimeInvalid({
                                    reason:
                                        ramp.reason ??
                                        'The canary ramp did not complete',
                                })
                            )
                        }
                    } else if (observationMs > 0) {
                        // No single old/new pair to weight (an alias route or a
                        // multi-replica release): verify the new version is up,
                        // hold the old one for the window, then retire it.
                        yield* Effect.logInfo(
                            `Strategy '${strategy.mode}': holding the previous version for ${String(Math.trunc(observationMs / 1000))}s while the new version serves`
                        )
                        yield* Effect.sleep(Duration.millis(observationMs))
                    }

                    for (const previous of previousContainers) {
                        if (
                            previous.Id === containerId ||
                            createdContainerIds.includes(previous.Id)
                        ) {
                            continue
                        }
                        yield* docker.containers
                            .remove(previous.Id)
                            .pipe(Effect.ignore)
                    }

                    // More than one web container means the route targets the
                    // service alias, which Docker DNS resolves across all of
                    // them; one container keeps its concrete name.
                    const routeContainerName =
                        webContainers.length > 1
                            ? deployment.serviceId
                            : primaryContainerName
                    yield* recordRuntimeBindingOptional({
                        organizationId:
                            (
                                deployment as unknown as {
                                    organizationId?: string
                                }
                            ).organizationId ?? 'unknown',
                        projectId: deployment.projectId ?? null,
                        deploymentId: deployment.deploymentId,
                        serviceId: deployment.serviceId,
                        workloadId: `${deployment.serviceId}:${deployment.environment ?? 'unknown'}`,
                        nodeId: process.env.MESH_NODE_ID ?? 'local',
                        runnerType: RUNNER_TYPE,
                        provisioning: runtimeProvisioning,
                        status: 'bound',
                    })
                    return {
                        containerId,
                        containerName: routeContainerName,
                        containerImage,
                        imageDigest,
                        routeVerification,
                        healthGate,
                        managedRuntime: {
                            managedBy: 'deployment_service' as const,
                            managedReason: 'deployment_execution',
                            deploymentId: deployment.deploymentId,
                            serviceId: deployment.serviceId,
                            projectId: deployment.projectId ?? null,
                            imageRef: containerImage,
                            networkMode,
                            labels: managedLabels,
                        },
                    }
                }).pipe(
                    // DEPLOY: the strategy's deadline bounds the whole replacement
                    // (create, route, gate, observation). A release that cannot
                    // converge inside it is failed and its containers removed.
                    Effect.timeoutOrElse({
                        duration: Duration.seconds(progressDeadlineSeconds),
                        orElse: () =>
                            Effect.fail(
                                new RuntimeInvalid({
                                    reason: `Deployment strategy '${strategy.mode}' exceeded its ${String(progressDeadlineSeconds)}s progress deadline`,
                                })
                            ),
                    }),
                    Effect.onError(() =>
                        removeCreatedContainers.pipe(Effect.ignore)
                    )
                )
            })
        }
    }
}
