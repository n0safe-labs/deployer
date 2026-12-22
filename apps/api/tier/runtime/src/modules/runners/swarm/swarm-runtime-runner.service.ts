/**
 * SwarmRuntimeRunner — deploys user deployments as Swarm services
 * through the dockerode SDK (no CLI), behind the `DeploymentRuntimeRunner`
 * contract.
 *
 * Flow: cluster-ready gate → build canonical `SwarmServiceSpecInput` →
 * `toDockerServiceSpec` (pure mapper) → idempotent create/update →
 * wait for tasks to reach `running` within the health-gate budget.
 *
 * Swarm owns convergence: the service UpdateConfig uses
 * `FailureAction: rollback` + healthchecks, so the engine itself rolls back
 * failed updates. This runner adds the platform-level exec contract
 * (typed result, task-state verification, inventory-friendly labels).
 */

import { Context, Effect, Exit } from 'effect'

import { AppError, TimeoutError } from '@n0safe-labs/errors'

import type {
    DockerodeServiceSummary,
    DockerodeTaskSummary,
    SwarmConfigRef,
    SwarmHealthcheckConfig,
    SwarmSecretRef,
    SwarmServiceSpecInput,
    SwarmTaskStateCheck,
} from '@deployer/contracts-entities'
import { platformOverlayForPrefix } from '@deployer/docker'
import {
    DockerEngine,
    imageDigestFromReference,
    type DockerEngineShape,
} from '@deployer/docker'
import { toDockerServiceSpec } from '@deployer/docker'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import { verifySwarmRouteAgainstTraefik } from '@deployer/shared/core/modules/traefik/services/swarm-route-verifier/swarm-route-verifier'
import { SwarmCluster, type SwarmClusterShape } from '@deployer/swarm'

import { attempt } from '@deployer/shared/core/utils/effects'
import {
    RuntimeDb,
    type RuntimeDatabasePort,
} from '../../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import {
    parsePlacementConstraint,
    placementClusterNodeMatchesConstraints,
    type ParsedPlacementConstraint,
} from '../../deployment/services/workload-token/deployment-credential-placement.resolver'
import {
    evaluateFleetAdmission,
    evaluateFleetProjectQuota,
} from '../../deployment/services/workload-token/deployment-fleet-admission.rules'
import {
    loadSwarmFleetAdmissionEffect,
    type SwarmFleetAdmissionBundle,
} from '../../deployment/services/workload-token/deployment-fleet-admission.loader'
import {
    DeploymentFleetAdmissionDependencyError,
    fleetAdmissionErrorForRefusal,
    WorkloadCredentialTargetError,
} from '../../deployment/services/workload-token/workload-credential-lifecycle.errors'
import {
    storageBindingEnvironment,
    storageBindingLabels,
} from '../../deployment/storage/buckets/storage-binding-env/storage-binding-env'
import { resolveContainerImage } from '../base/container-image.guard'
import { mountSourceViolation } from '../base/mount-guard/mount-source.guard'
import { assertSingleContainerRunnerSupportsPod } from '../base/pod-guard/pod-guard'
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
    buildWorkloadHardening,
    swarmHardeningSpec,
} from '../base/workload-hardening'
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
    WorkloadEgress,
    type WorkloadEgressRequest,
    type WorkloadEgressServices,
} from '../egress/workload-egress.service'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../registry-credentials.service'
import { NODE_AGENT_RUNTIME_DIR } from '../node-agent-runtime.consts'
import { RunnerEnvPort } from '../runners.ports'

import {
    buildStorageMounts,
    computeTaskStateCheck,
    extractVerifyHost,
    resolvePlacement,
    swarmFleetAdmissionWorkload,
    sanitizeEnvironmentVariables,
    sanitizeExecutorLabels,
    supersededServiceNames,
    swarmCanaryServiceName,
    swarmServiceName,
} from './swarm-runner.helpers'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
} from '../runtime-runner.interface'
import type Docker from 'dockerode'

const RUNNER_TYPE = 'swarm' as const

/**
 * Consecutive healthy polls the gate accepts as "stable". One poll can catch a
 * task in a brief healthy window while its app is still starting.
 */
const MIN_STABLE_HEALTH_CHECKS = 2

/** What the swarm runner reads from the Effect context while it runs. */
export type SwarmRunnerServices =
    | DockerEngine
    | SwarmCluster
    | RunnerEnvPort
    | RegistryCredentials
    | RegistryCredentialsRequirements
    | DeploymentRepositoryPort
    | RuntimeDb
    | RuntimeDatabasePort
    | WorkloadEgress
    | WorkloadEgressServices

/** The swarm runner also manages the services it deployed (SW-027). */
export type SwarmFleetAdmissionLoader = (input: {
    readonly deploymentId: string
    readonly projectId: string | null
    readonly serviceId: string
}) => Effect.Effect<
    SwarmFleetAdmissionBundle | null,
    unknown,
    RuntimeDb | RuntimeDatabasePort
>

export type SwarmRuntimeRunnerOptions = {
    /** Test seam; production reads the RuntimeDb admission bundle. */
    readonly loadFleetAdmission?: SwarmFleetAdmissionLoader
}

export type SwarmRuntimeRunnerShape =
    DeploymentRuntimeRunner<SwarmRunnerServices> & {
        /** Graceful service removal (drains tasks). No-op when the service no longer exists. */
        readonly removeService: (
            serviceName: string
        ) => Effect.Effect<void, unknown, SwarmRunnerServices>
        /** Scale a service to an exact replica count (≥0). */
        readonly scaleService: (
            serviceName: string,
            replicas: number
        ) => Effect.Effect<void, unknown, SwarmRunnerServices>
        /** Roll back to the previous known-good spec (the engine applies the service's own RollbackConfig). */
        readonly rollbackService: (
            serviceName: string
        ) => Effect.Effect<void, unknown, SwarmRunnerServices>
    }

export class SwarmRuntimeRunner extends Context.Service<
    SwarmRuntimeRunner,
    SwarmRuntimeRunnerShape
>()('runtime/SwarmRuntimeRunner') {
    /** The engine, cluster and env are yielded when a call starts, so this is a constant a module provides with `useValue`. */
    static readonly live = class SwarmRuntimeRunnerImpl implements SwarmRuntimeRunnerShape {
        constructor(private readonly options: SwarmRuntimeRunnerOptions = {}) {}

        runnerType = RUNNER_TYPE

        executeRuntime = (input: RuntimeExecutionInput) =>
            Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const cluster = yield* SwarmCluster
                const env = yield* RunnerEnvPort
                return yield* this.execute(docker, cluster, env, input)
            })

        removeService = (name: string) =>
            Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const cluster = yield* SwarmCluster
                yield* this.remove(docker, cluster, name)
            })

        scaleService = (name: string, replicas: number) =>
            Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const cluster = yield* SwarmCluster
                yield* this.scale(docker, cluster, name, replicas)
            })

        rollbackService = (name: string) =>
            Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const cluster = yield* SwarmCluster
                yield* this.rollback(docker, cluster, name)
            })

        // `assertClusterReady` is evaluated on every call, and the cluster shape yields `DockerEngine`;
        // the runner already HOLDS the engine, so it is supplied here rather than pushed to every caller.
        private assertClusterReady(
            cluster: SwarmClusterShape,
            docker: DockerEngineShape
        ) {
            return Effect.provideService(
                cluster.assertClusterReady(),
                DockerEngine,
                docker
            )
        }

        private remove(
            docker: DockerEngineShape,
            cluster: SwarmClusterShape,
            serviceName: string
        ) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertClusterReady(cluster, docker)
                yield* docker.swarmServices.remove(serviceName)
                yield* Effect.logInfo(`Removed swarm service ${serviceName}`)
            })
        }

        private scale(
            docker: DockerEngineShape,
            cluster: SwarmClusterShape,
            serviceName: string,
            replicas: number
        ) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertClusterReady(cluster, docker)
                yield* docker.swarmServices.scale(serviceName, replicas)
                yield* Effect.logInfo(
                    `Scaled swarm service ${serviceName} → ${String(Math.max(0, Math.floor(replicas)))}`
                )
            })
        }

        private rollback(
            docker: DockerEngineShape,
            cluster: SwarmClusterShape,
            serviceName: string
        ) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertClusterReady(cluster, docker)
                yield* docker.swarmServices.rollback(serviceName)
                yield* Effect.logInfo(
                    `Rolled back swarm service ${serviceName}`
                )
            })
        }

        /** Idempotent create-or-update: an existing service is updated in place, a missing one created. */
        private createOrUpdateService(
            docker: DockerEngineShape,
            serviceName: string,
            spec: ReturnType<typeof toDockerServiceSpec>,
            registryAuth: Docker.AuthConfig | null
        ) {
            return Effect.gen(function* () {
                const existing = yield* docker.swarmServices
                    .inspect(serviceName)
                    .pipe(
                        Effect.map((summary) => ({
                            found: true as const,
                            summary,
                        })),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed({ found: false as const })
                        )
                    )
                if (existing.found) {
                    // `X-Registry-Auth` is what lets the tasks pull a private image:
                    // the engine forwards it to the nodes instead of every node
                    // needing a `docker login` of its own.
                    yield* docker.swarmServices.update(
                        serviceName,
                        existing.summary.Version.Index,
                        spec,
                        false,
                        registryAuth ?? undefined
                    )
                    // The service id does not change on an update, so the inspected
                    // summary is the identity after it — no second inspect round-trip.
                    yield* Effect.logInfo(
                        `Updated existing swarm service ${serviceName} (version=${String(existing.summary.Version.Index)})`
                    )
                    return { summary: existing.summary, created: false }
                }
                const summary = yield* docker.swarmServices.create(
                    spec,
                    registryAuth ?? undefined
                )
                yield* Effect.logInfo(
                    `Created swarm service ${serviceName} (id=${summary.ID ?? 'unknown'})`
                )
                return { summary, created: true }
            })
        }

        /**
         * Health gate. Tasks must reach Running; when the service has a health
         * check, their CONTAINERS must also report `healthy` for
         * {@link MIN_STABLE_HEALTH_CHECKS} consecutive polls — a workload with a
         * failing healthcheck therefore never converges (DEPLOY-059/069). A
         * failed task fails fast.
         */
        private awaitTaskConvergence(
            docker: DockerEngineShape,
            serviceId: string,
            serviceName: string,
            maxRetries: number,
            retryIntervalMs: number,
            healthCheckPath: string | null
        ) {
            const awaitHealthcheck = healthCheckPath !== null
            return Effect.gen(function* () {
                let check: SwarmTaskStateCheck = computeTaskStateCheck([], 1)
                let taskList: DockerodeTaskSummary[] = []
                let healthyPolls = 0
                let settled = false
                for (
                    let attemptNumber = 1;
                    attemptNumber <= maxRetries;
                    attemptNumber++
                ) {
                    taskList = yield* docker.swarmServices.listTasks(serviceId)
                    check = computeTaskStateCheck(taskList, 1)
                    yield* Effect.logDebug(
                        `Swarm task convergence attempt ${String(attemptNumber)}/${String(maxRetries)}: ${String(check.runningCount)} running, ${String(check.failedCount)} failed`
                    )
                    if (check.failedCount > 0) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: `Swarm service ${serviceName} tasks failed to converge (${String(check.failedCount)} failed)`,
                            })
                        )
                    }
                    if (check.ready) {
                        if (!awaitHealthcheck) {
                            settled = true
                            break
                        }
                        // The engine reports the task as running before its
                        // healthcheck has answered: the container record is what
                        // says whether the workload is actually ready.
                        const containerIds = taskList
                            .filter((task) => task.Status.State === 'running')
                            .map(
                                (task) =>
                                    task.Status.ContainerStatus?.ContainerID
                            )
                            .filter(
                                (id): id is string =>
                                    typeof id === 'string' && id.length > 0
                            )
                        const health = yield* Effect.forEach(
                            containerIds,
                            (id) => docker.containers.isHealthy(id),
                            { concurrency: 'unbounded' }
                        )
                        if (
                            containerIds.length > 0 &&
                            health.every((healthy) => healthy)
                        ) {
                            healthyPolls += 1
                            if (healthyPolls >= MIN_STABLE_HEALTH_CHECKS) {
                                settled = true
                                break
                            }
                        } else {
                            healthyPolls = 0
                        }
                    }
                    if (attemptNumber < maxRetries) {
                        yield* Effect.sleep(retryIntervalMs)
                    }
                }
                if (!settled) {
                    return yield* Effect.fail(
                        new TimeoutError(
                            `waiting for swarm service ${serviceName} to reach running state${
                                awaitHealthcheck
                                    ? ` with a healthy ${healthCheckPath} probe`
                                    : ''
                            }`,
                            maxRetries * retryIntervalMs
                        )
                    )
                }
                return { check, taskList }
            })
        }

        /** One health/metric sample across the candidate service's running tasks. */
        private observeCanaryService(
            docker: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<CanaryObservation> {
            return Effect.gen(function* () {
                const tasks = yield* docker.swarmServices.listTasks(serviceId)
                const containerIds = tasks
                    .filter((task) => task.Status.State === 'running')
                    .map((task) => task.Status.ContainerStatus?.ContainerID)
                    .filter(
                        (id): id is string =>
                            typeof id === 'string' && id.length > 0
                    )
                if (containerIds.length === 0) {
                    return {
                        healthy: false,
                        status: 'no running tasks',
                        restartCount: 0,
                    }
                }
                const health = yield* Effect.forEach(
                    containerIds,
                    (id) => docker.containers.health(id),
                    { concurrency: 'unbounded' }
                )
                const memoryUsageBytes = health.reduce(
                    (sum, sample) => sum + (sample.resources.memoryUsage ?? 0),
                    0
                )
                const memoryLimitBytes = health.reduce(
                    (sum, sample) => sum + (sample.resources.memoryLimit ?? 0),
                    0
                )
                return {
                    healthy: health.every((sample) => sample.isHealthy),
                    status: health.map((sample) => sample.status).join(', '),
                    restartCount: health.reduce(
                        (sum, sample) => sum + sample.restartCount,
                        0
                    ),
                    ...(memoryUsageBytes > 0 ? { memoryUsageBytes } : {}),
                    ...(memoryLimitBytes > 0 ? { memoryLimitBytes } : {}),
                }
            }).pipe(
                Effect.catch(() =>
                    Effect.succeed({
                        healthy: false,
                        status: 'unreachable',
                        restartCount: 0,
                    })
                )
            )
        }

        /** The weighted ramp, shared in shape with the docker runner. */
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
            SwarmRunnerServices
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
                        `Swarm canary step ${String(index + 1)}/${String(input.steps.length)}: sending ${String(step.weight)}% to ${input.newContainerName}`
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

        /**
         * Removes the swarm services this deploy superseded: the same service, same
         * environment, different name. Best effort — a leftover must never fail a
         * healthy deploy, and an unlabelled (pre-upgrade) service is left alone
         * rather than guessed at.
         */
        private reapSupersededServices(
            docker: DockerEngineShape,
            currentName: string,
            serviceId: string,
            environment: string | null
        ) {
            return Effect.gen(function* () {
                const services = yield* docker.swarmServices.list()
                const stale = supersededServiceNames({
                    currentName,
                    serviceId,
                    environment,
                    services,
                })
                if (stale.length === 0) {
                    return
                }
                yield* Effect.forEach(
                    stale,
                    (name) =>
                        docker.swarmServices.remove(name).pipe(
                            Effect.tap(() =>
                                Effect.logInfo(
                                    `Reaped superseded swarm service ${name}`
                                )
                            ),
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Could not reap superseded swarm service ${name}: ${String(error)}`
                                )
                            )
                        ),
                    { concurrency: 'unbounded', discard: true }
                )
            })
        }

        /**
         * Resolves the secret names a deployment references into mount
         * references, failing BEFORE the service is created when one is missing:
         * an unknown name otherwise surfaces as an opaque service-create error.
         */
        private resolveSecretRefs(
            docker: DockerEngineShape,
            names: readonly string[]
        ) {
            return Effect.gen(function* () {
                if (names.length === 0) return [] as SwarmSecretRef[]
                const existing = new Set(
                    (yield* docker.swarmSecrets.list()).map(
                        (secret) => secret.Spec.Name
                    )
                )
                const missing = names.filter((name) => !existing.has(name))
                if (missing.length > 0) {
                    return yield* Effect.fail(
                        new AppError(
                            `Swarm secret(s) not found: ${missing.join(', ')}`,
                            'SWARM_SECRET_NOT_FOUND',
                            { missing }
                        )
                    )
                }
                return names.map((source): SwarmSecretRef => ({ source }))
            })
        }

        private resolveConfigRefs(
            docker: DockerEngineShape,
            names: readonly string[]
        ) {
            return Effect.gen(function* () {
                if (names.length === 0) return [] as SwarmConfigRef[]
                const existing = new Set(
                    (yield* docker.swarmConfigs.list()).map(
                        (config) => config.Spec.Name
                    )
                )
                const missing = names.filter((name) => !existing.has(name))
                if (missing.length > 0) {
                    return yield* Effect.fail(
                        new AppError(
                            `Swarm config(s) not found: ${missing.join(', ')}`,
                            'SWARM_CONFIG_NOT_FOUND',
                            { missing }
                        )
                    )
                }
                return names.map((source): SwarmConfigRef => ({ source }))
            })
        }

        private enforceFleetAdmission(
            deployment: RuntimeExecutionInput['deployment'],
            placementConstraints: readonly string[]
        ) {
            return Effect.gen({ self: this }, function* () {
                const loader =
                    this.options.loadFleetAdmission ??
                    loadSwarmFleetAdmissionEffect
                const bundle = yield* loader({
                    deploymentId: deployment.deploymentId,
                    projectId: deployment.projectId ?? null,
                    serviceId: deployment.serviceId,
                }).pipe(
                    Effect.catch((error) =>
                        Effect.fail(
                            new DeploymentFleetAdmissionDependencyError({
                                code: 'admission_dependency_missing',
                                reason: `Fleet admission refused (admission_dependency_missing): could not read allocation/capacity admission data for deployment '${deployment.deploymentId}': ${error instanceof Error && error.message.length > 0 ? error.message : 'the fleet admission store is unavailable'}`,
                                dependency:
                                    'cluster_server_allocations, node_drain_states, cluster_nodes',
                                manualPath:
                                    'Verify the platform Postgres connection and the fleet allocation tables, then retry.',
                            })
                        )
                    )
                )
                if (bundle === null) return
                const workload = swarmFleetAdmissionWorkload(deployment)
                if (
                    bundle.snapshot.quota !== undefined &&
                    bundle.snapshot.quota !== null
                ) {
                    const quotaRefusal = evaluateFleetProjectQuota({
                        settings: bundle.snapshot.quota.settings,
                        plan: bundle.snapshot.quota.plan,
                        usage: bundle.snapshot.quota.usage,
                        workload,
                    })
                    if (quotaRefusal !== null) {
                        return yield* Effect.fail(
                            fleetAdmissionErrorForRefusal(quotaRefusal)
                        )
                    }
                }
                let parsedConstraints: ParsedPlacementConstraint[]
                try {
                    parsedConstraints = placementConstraints.map(
                        parsePlacementConstraint
                    )
                } catch (error) {
                    return yield* Effect.fail(
                        error instanceof WorkloadCredentialTargetError
                            ? error
                            : new RuntimeInvalid({
                                  reason:
                                      error instanceof Error &&
                                      error.message.length > 0
                                          ? error.message
                                          : 'malformed placement constraints',
                              })
                    )
                }
                const candidates =
                    parsedConstraints.length === 0
                        ? bundle.nodes
                        : bundle.nodes.filter((node) =>
                              placementClusterNodeMatchesConstraints(
                                  node,
                                  parsedConstraints
                              )
                          )
                if (candidates.length === 0) {
                    const hasLedger =
                        bundle.snapshot.allocations.length > 0 ||
                        (bundle.snapshot.drainStates ?? []).length > 0
                    if (hasLedger) {
                        return yield* Effect.fail(
                            new WorkloadCredentialTargetError({
                                reason: `Fleet admission refused (no_matching_nodes): placement constraints [${placementConstraints.join(', ')}] matched no cluster nodes for deployment '${deployment.deploymentId}'`,
                            })
                        )
                    }
                    return
                }
                const decision = evaluateFleetAdmission({
                    nodes: candidates,
                    snapshot: bundle.snapshot,
                    workload,
                })
                const firstRefusal = decision.refusals[0]
                if (
                    decision.allowedNodeIds.length === 0 &&
                    firstRefusal !== undefined
                ) {
                    return yield* Effect.fail(
                        fleetAdmissionErrorForRefusal(firstRefusal)
                    )
                }
            })
        }

        private execute(
            docker: DockerEngineShape,
            cluster: SwarmClusterShape,
            env: EnvService,
            input: RuntimeExecutionInput
        ) {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertClusterReady(cluster, docker)
                yield* Effect.try({
                    try: () => {
                        assertSingleContainerRunnerSupportsPod(
                            input,
                            RUNNER_TYPE
                        )
                    },
                    catch: (cause) => cause,
                })
                const runtimeProvisioning = yield* Effect.try({
                    try: () => resolveWorkloadRuntimeProvisioning(env),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({
                                  reason: `Invalid workload runtime door configuration: ${String(cause)}`,
                              }),
                })

                const {
                    deployment,
                    artifact,
                    healthGateConfig,
                    executorOptions,
                    convergenceConfig,
                } = input
                const containerImage = yield* Effect.try({
                    try: () =>
                        resolveContainerImage(
                            artifact,
                            deployment,
                            RUNNER_TYPE
                        ),
                    catch: (cause) => cause,
                })
                const serviceName = swarmServiceName({
                    deploymentContainerName:
                        deployment.deploymentContainerName ?? null,
                    serviceId: deployment.serviceId,
                    environment: deployment.environment ?? null,
                })
                const networkMode = deployment.networkMode ?? null
                // The digest reference the builder returned is what every node pulls;
                // the credential is forwarded as `X-Registry-Auth` on apply so a node
                // that never built the image can still fetch it.
                const credentials = yield* RegistryCredentials
                const registryAuth =
                    yield* credentials.authForImage(containerImage)

                const healthCheckUrl = deployment.healthCheckUrl ?? null
                const healthCheck = input.healthCheck ?? null

                const managedLabels: Record<string, string> = {
                    ...(yield* Effect.try({
                        try: () =>
                            sanitizeExecutorLabels(executorOptions?.labels),
                        catch: (cause) => cause,
                    })),
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'deployment_service',
                    'deployer.managed_reason': 'deployment_execution',
                    'deployer.deployment_id': deployment.deploymentId,
                    'deployer.service_id': deployment.serviceId,
                    'deployer.environment': deployment.environment ?? '',
                    'deployer.runtime_runner': RUNNER_TYPE,
                    'deployer.image_ref': containerImage,
                    ...(deployment.projectId
                        ? { 'deployer.project_id': deployment.projectId }
                        : {}),
                    // DEPLOY-069: the health/endpoint settings that produced the
                    // spec are visible on the service, so an operator can compare
                    // `docker service inspect` with the service config.
                    ...(healthCheck
                        ? {
                              'deployer.health_check_path': healthCheck.path,
                              'deployer.health_check_interval_s': String(
                                  healthCheck.intervalSeconds
                              ),
                              'deployer.health_check_timeout_s': String(
                                  healthCheck.timeoutSeconds
                              ),
                              'deployer.health_check_retries': String(
                                  healthCheck.retries
                              ),
                          }
                        : {}),
                    ...(healthCheck?.port !== null &&
                    healthCheck?.port !== undefined
                        ? { 'deployer.service_port': String(healthCheck.port) }
                        : {}),
                }

                // DEPLOY-069: the saved service health config becomes a real Docker
                // healthcheck on the task, so "converged" means the app answers its own
                // probe — not merely that a task is Running. An explicit probe URL
                // (operator/runner option) still wins.
                const workloadHealthcheck =
                    healthCheckUrl === null
                        ? resolveWorkloadHealthcheck(healthCheck)
                        : null
                const healthcheck: SwarmHealthcheckConfig = workloadHealthcheck
                    ? {
                          test: workloadHealthcheck.test,
                          intervalMs: workloadHealthcheck.intervalMs,
                          timeoutMs: workloadHealthcheck.timeoutMs,
                          retries: workloadHealthcheck.retries,
                          // PROJ-047: `startPeriodMs` is positive-only in the spec schema.
                          ...(workloadHealthcheck.startPeriodMs > 0
                              ? {
                                    startPeriodMs:
                                        workloadHealthcheck.startPeriodMs,
                                }
                              : {}),
                      }
                    : healthCheckUrl
                      ? {
                            test: [
                                'CMD-SHELL',
                                `wget --no-verbose --tries=1 --spider "${healthCheckUrl}" || exit 1`,
                            ],
                            intervalMs: healthGateConfig.retryIntervalMs,
                            timeoutMs: Math.max(
                                5_000,
                                healthGateConfig.retryIntervalMs
                            ),
                            retries: Math.min(
                                5,
                                Math.max(1, healthGateConfig.maxRetries)
                            ),
                        }
                      : null
                const healthCheckPath = healthCheckPathOf(
                    healthCheck,
                    healthCheckUrl
                )

                const networks: SwarmServiceSpecInput['networks'] = []
                if (
                    networkMode &&
                    networkMode !== 'host' &&
                    networkMode !== 'none'
                ) {
                    // ── `bridge` IS NOT A JOINABLE SWARM NETWORK ─────────────────────────
                    // A swarm task cannot attach to the engine's default `bridge`: that
                    // network is NODE-LOCAL, so a task scheduled on another node would
                    // fail to join it outright. The service-config default really is the
                    // literal string `"bridge"` (see `service-config-defaults`), so
                    // forwarding it blindly made every default-configured deployment
                    // depend on landing on the same node as... nothing, since no other
                    // task is on it either.
                    //
                    // Skipped rather than rejected: the platform overlay below is what
                    // makes the service reachable, and failing a deploy over a default
                    // the operator never chose would be worse than ignoring it.
                    if (networkMode !== 'bridge') {
                        // Alias the service name on every network it joins: a swarm service
                        // without aliases only answers to its own name, which breaks the
                        // alias-based URLs this platform persists.
                        networks.push({
                            target: networkMode,
                            aliases: [serviceName],
                        })
                    }
                }
                const networkSettings = deployment.network ?? null
                const egressMode = networkSettings?.egress.mode ?? 'platform'
                const projectOverlay =
                    deployment.projectId === undefined ||
                    deployment.projectId === null
                        ? null
                        : `deployer-${deployment.projectId}`
                if (deployment.projectId) {
                    const overlayName =
                        projectOverlay ?? `deployer-${deployment.projectId}`
                    const projectId = deployment.projectId
                    // C10: the boundary decides whether this network has an external route.
                    // `none` is enforced by the engine itself (`Internal: true`), so a second
                    // attachment cannot quietly restore egress.
                    const subnet =
                        networkSettings?.range ??
                        networkSettings?.egress.subnet ??
                        null
                    yield* docker.networks.ensureOverlay({
                        name: overlayName,
                        driver: 'overlay',
                        attachable: true,
                        ingress: false,
                        labels: {
                            'deployer.project_id': projectId,
                            'deployer.managed': 'true',
                            'deployer.egress': egressMode,
                        },
                        enableIpv6: false,
                        ...(egressMode === 'none' ? { internal: true } : {}),
                        ...(subnet === null ? {} : { subnet }),
                    })
                    if (
                        !networks.some(
                            (attachment) => attachment.target === overlayName
                        )
                    ) {
                        networks.push({
                            target: overlayName,
                            aliases: [serviceName],
                        })
                    }
                }

                // ── THE PLATFORM OVERLAY: HOW TRAEFIK REACHES THIS SERVICE ───────────
                // WITHOUT THIS THE DEPLOYMENT IS UNREACHABLE. The platform routes a
                // deployed hostname to `http://<containerName>:<port>` — a NAME, which
                // resolves only on a network the ingress is also attached to. Traefik
                // sits on `deployer-platform-overlay`, while the project overlay above is
                // a DIFFERENT network, and nothing joined the two: the route existed, the
                // service ran, and every request through the ingress answered 502 because
                // the backend name resolved nowhere Traefik could see.
                //
                // So the service is attached to BOTH: its project overlay (sibling
                // services reach it there) and the platform overlay (the ingress reaches
                // it there). That is what makes a workload publishable at all.
                //
                // EGRESS `none` IS THE EXCEPTION: the platform overlay is a shared,
                // NON-internal network, so joining it would restore the egress the
                // internal project overlay just removed (and make every project
                // reachable). A `none` workload stays on its own network.
                const platformOverlay = platformOverlayForPrefix(
                    env.get('DEPLOYER_PREFIX')
                )
                yield* docker.networks.ensureOverlay({
                    name: platformOverlay,
                    driver: 'overlay',
                    attachable: true,
                    ingress: false,
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.platform': 'true',
                    },
                    enableIpv6: false,
                })
                if (
                    egressMode !== 'none' &&
                    !networks.some(
                        (attachment) => attachment.target === platformOverlay
                    )
                ) {
                    // Aliased by service name for the same reason as every other
                    // attachment: the route's backend is the NAME, and Traefik resolves it
                    // on this network.
                    networks.push({
                        target: platformOverlay,
                        aliases: [serviceName],
                    })
                }

                // ── WORKLOAD EGRESS: THE LABEL IS THE POLICY ─────────────────────
                // The rules are NOT installed here: the runtime image has no iptables and
                // no NET_ADMIN. The plan resolves the policy and the labels; the node
                // agent, which runs in the host network namespace, installs and verifies
                // it, and reconciles every labelled workload on every node from them.
                const workloadEgress = yield* WorkloadEgress
                const egressRequest: WorkloadEgressRequest = {
                    mode: egressMode,
                    serviceName,
                    deploymentId: deployment.deploymentId,
                    serviceId: deployment.serviceId,
                    projectId: deployment.projectId ?? null,
                    boundaryId: deployment.projectId ?? deployment.serviceId,
                    networkName: projectOverlay,
                    boundaryNetworkName: projectOverlay,
                    platformNetworkName: platformOverlay,
                    boundarySubnet:
                        networkSettings?.range ??
                        networkSettings?.egress.subnet ??
                        null,
                    interfaceName:
                        networkSettings?.egress.interfaceName ?? null,
                    staticDestinations:
                        networkSettings?.egress.staticDestinations ?? [],
                    dnsResolvers: networkSettings?.egress.dnsResolvers ?? [],
                }
                const egressPlan = yield* workloadEgress.plan(egressRequest)
                Object.assign(managedLabels, egressPlan.labels)

                const placement = resolvePlacement(input)
                if (placement.refusal !== undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({ reason: placement.refusal })
                    )
                }
                yield* this.enforceFleetAdmission(
                    deployment,
                    placement.constraints
                )
                // CLUSTER-039: a limit tells the engine how much a task MAY use; only a
                // reservation tells the SCHEDULER what it WILL use. With reservations
                // empty the scheduler packed every task onto the least loaded node and
                // then the tasks fought for the same cores. Same numbers, both fields —
                // unless the service declared its own reservation (PROJ-042).
                const resources = {
                    ...(typeof deployment.cpuShares === 'number' &&
                    deployment.cpuShares > 0
                        ? {
                              // `cpuShares` is a CPU COUNT parsed from `resourceLimits.cpu`
                              // ("0.5"), not docker's relative `CpuShares` weight; the
                              // ×1e9 conversion to NanoCPUs is the correct one. The name is
                              // the misleading part (renaming it crosses the deployment
                              // pipeline, see CLUSTER-038).
                              nanoCpus: Math.trunc(
                                  deployment.cpuShares * 1_000_000_000
                              ),
                          }
                        : {}),
                    ...(typeof deployment.memoryLimitBytes === 'number' &&
                    deployment.memoryLimitBytes > 0
                        ? {
                              memoryBytes: Math.trunc(
                                  deployment.memoryLimitBytes
                              ),
                          }
                        : {}),
                }
                const reservationCpu =
                    deployment.cpuReservationShares ?? deployment.cpuShares
                const reservationMemory =
                    deployment.memoryReservationBytes ??
                    deployment.memoryLimitBytes
                const reservations = {
                    ...(typeof reservationCpu === 'number' && reservationCpu > 0
                        ? {
                              nanoCpus: Math.trunc(
                                  reservationCpu * 1_000_000_000
                              ),
                          }
                        : {}),
                    ...(typeof reservationMemory === 'number' &&
                    reservationMemory > 0
                        ? { memoryBytes: Math.trunc(reservationMemory) }
                        : {}),
                }
                const secrets = yield* this.resolveSecretRefs(
                    docker,
                    executorOptions?.secretRefs ?? []
                )
                const configs = yield* this.resolveConfigRefs(
                    docker,
                    executorOptions?.configRefs ?? []
                )

                // An s3 binding is object-store delivery: the workload receives
                // the bucket environment and labels, never a mount. The helper
                // throws RuntimeInvalid when the binding lacks bucket metadata.
                const objectStoreBinding =
                    input.storageBinding?.storageType === 's3'
                        ? input.storageBinding
                        : null
                const storageEnvironment =
                    objectStoreBinding === null
                        ? {}
                        : storageBindingEnvironment(objectStoreBinding)
                const storageLabels =
                    objectStoreBinding === null
                        ? {}
                        : storageBindingLabels(objectStoreBinding)

                // Layer-2 guard: a user mount naming a host/engine path is
                // rejected before the service spec's mounts array is built or
                // the swarm service is created. Platform mounts (storage, the
                // runtime volume and the workflow's trusted token-directory
                // mount) are built by this runner / the workflow, not the user;
                // only the exact trusted token mount is exempted.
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
                const workloadEnv = yield* Effect.try({
                    try: () =>
                        workloadRuntimeEnvironment(
                            runtimeProvisioning,
                            executorOptions?.environmentVariables
                        ),
                    catch: (cause) => cause,
                })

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
                const swarmHardening = swarmHardeningSpec(hardening, {
                    ...(runtimeProvisioning.enabled
                        ? { socketGroups: [runtimeProvisioning.socketGid] }
                        : {}),
                }).fields
                const specInput: SwarmServiceSpecInput = {
                    ...swarmHardening,
                    name: serviceName,
                    image: containerImage,
                    mode: 'replicated',
                    // DEPLOY-060: the resolved desired count, not a hardcoded 1. A redeploy
                    // converges the service back to what the config says; only the scale
                    // procedure changes it in between.
                    replicas: Math.max(0, Math.trunc(deployment.replicas ?? 1)),
                    env: sanitizeEnvironmentVariables({
                        ...workloadEnv,
                        ...storageEnvironment,
                    }),
                    command: [],
                    args: executorOptions?.startupCommand
                        ? ['sh', '-lc', executorOptions.startupCommand]
                        : [],
                    labels: { ...managedLabels, ...storageLabels },
                    containerLabels: egressPlan.labels,
                    mounts: [
                        ...(yield* Effect.try({
                            try: () => buildStorageMounts(input),
                            catch: (cause) => cause,
                        })).filter(
                            (mount) => !isRuntimeDoorMountTarget(mount.target)
                        ),
                        ...userDeploymentMounts
                            .filter(
                                (mount) =>
                                    !isRuntimeDoorMountTarget(mount.target)
                            )
                            .map((mount) => ({
                                type: mount.type,
                                source: mount.source,
                                target: mount.target,
                                readOnly: mount.readOnly === true,
                            })),
                        ...(tokenFileMount === null
                            ? []
                            : [
                                  {
                                      type: 'bind' as const,
                                      source: tokenFileMount.source,
                                      target: WORKLOAD_TOKEN_MOUNT_DIR,
                                      readOnly: true,
                                  },
                              ]),
                        // The dedicated runtime volume is mounted ONLY when the
                        // deployment explicitly enabled the workload runtime
                        // door. Appended last, with any user/storage mount on
                        // the runtime targets dropped above, so the platform
                        // runtime mount wins (last-wins).
                        ...(runtimeProvisioning.enabled
                            ? [
                                  {
                                      type: 'volume' as const,
                                      source: runtimeProvisioning.volumeName,
                                      target: NODE_AGENT_RUNTIME_DIR,
                                      readOnly: false,
                                  },
                              ]
                            : []),
                    ],
                    ...(secrets.length > 0 ? { secrets } : {}),
                    ...(configs.length > 0 ? { configs } : {}),
                    placementPreferences: placement.preferences,
                    placementConstraints: placement.constraints,
                    resourcesLimits: resources,
                    resourcesReservations: reservations,
                    // Each overlay is attached with the service name as its DNS alias, so
                    // sibling services and Traefik reach this deployment by the same name
                    // they already use.
                    networks,
                    healthcheck,
                    // PROJ-042: the saved rolling-update shape; defaults stay the safe
                    // start-first/one-at-a-time/rollback behaviour.
                    updateConfig: {
                        parallelism: deployment.updateParallelism ?? 1,
                        delayMs: deployment.updateDelayMs ?? 0,
                        order: deployment.updateOrder ?? 'start-first',
                        failureAction:
                            deployment.updateFailureAction ?? 'rollback',
                        ...(typeof deployment.updateMonitorMs === 'number'
                            ? { monitorMs: deployment.updateMonitorMs }
                            : {}),
                        ...(typeof deployment.updateMaxFailureRatio === 'number'
                            ? {
                                  maxFailureRatio:
                                      deployment.updateMaxFailureRatio,
                              }
                            : {}),
                    },
                    // DEPLOY-069: the app port the health probe and the route target.
                    // The VIP endpoint needs it to front the tasks' port; a command-only
                    // probe has no port to publish.
                    endpointPorts: (() => {
                        const ports = new Map<
                            string,
                            {
                                targetPort: number
                                publishedPort?: number
                                protocol: 'tcp' | 'udp'
                            }
                        >()
                        const healthPort =
                            workloadHealthcheck?.endpointPort ?? null
                        if (healthPort !== null) {
                            ports.set(`${String(healthPort)}:tcp`, {
                                targetPort: healthPort,
                                protocol: 'tcp',
                            })
                        }
                        for (const mapping of deployment.portMappings ?? []) {
                            const key = `${String(mapping.containerPort)}:${mapping.protocol}`
                            const existing = ports.get(key)
                            ports.set(key, {
                                targetPort: mapping.containerPort,
                                protocol: mapping.protocol,
                                ...(mapping.hostPort === undefined
                                    ? existing?.publishedPort === undefined
                                        ? {}
                                        : {
                                              publishedPort:
                                                  existing.publishedPort,
                                          }
                                    : { publishedPort: mapping.hostPort }),
                            })
                        }
                        return [...ports.values()]
                    })(),
                    capabilitiesAdd: [],
                    // DEPLOY-061/PROJ-042: state the restart behaviour instead of inheriting
                    // an engine default nobody wrote down. Absent a saved policy the previous
                    // behaviour stands: "any" = restart whatever exits, forever; a crash-looping
                    // task is bounded by the orchestrator, not by a silent cap. A saved
                    // `maxAttempts` is what parks the task instead.
                    restartPolicy: {
                        condition: deployment.restartPolicy ?? 'any',
                        ...(typeof deployment.restartMaxAttempts === 'number'
                            ? { maxAttempts: deployment.restartMaxAttempts }
                            : {}),
                        ...(typeof deployment.restartDelaySeconds === 'number'
                            ? {
                                  delayMs: Math.trunc(
                                      deployment.restartDelaySeconds * 1000
                                  ),
                              }
                            : {}),
                    },
                    // USER WORKLOADS keep the default VIP endpoint: they may be scaled to
                    // many replicas, so the load-balanced name is what consumers want.
                    endpointMode: 'vip',
                    // Give workloads a window to shut down on their own terms (PROJ-042:
                    // the saved `gracefulShutdownSeconds` when the service sets one).
                    stopGracePeriodSeconds: deployment.stopGraceSeconds ?? 30,
                }
                const spec = toDockerServiceSpec(specInput)

                yield* Effect.logInfo(
                    `Deploying swarm service ${serviceName} (image=${containerImage}, attachments=${networks.length > 0 ? networks.map((n) => n.target).join(',') : 'none'}, secrets=${String(secrets.length)}, configs=${String(configs.length)})`
                )

                const start = Date.now()
                const strategy = deployment.deploymentStrategy ?? {
                    mode: 'rolling' as const,
                }
                const canarySteps =
                    strategy.mode === 'canary' || strategy.mode === 'blue-green'
                        ? resolveCanarySteps(strategy)
                        : []
                const retryIntervalMs = Math.max(
                    500,
                    healthGateConfig.retryIntervalMs
                )
                // A healthcheck only reports after `interval` (× retries before it is
                // unhealthy), so the poll budget must cover the probe it installed —
                // otherwise the gate "passes" before the first probe ever runs.
                const healthcheckBudgetAttempts = workloadHealthcheck
                    ? Math.ceil(
                          (workloadHealthcheck.intervalMs *
                              (workloadHealthcheck.retries + 1) +
                              workloadHealthcheck.timeoutMs) /
                              retryIntervalMs
                      ) + MIN_STABLE_HEALTH_CHECKS
                    : 0
                const maxRetries = Math.max(
                    1,
                    healthGateConfig.maxRetries,
                    healthcheckBudgetAttempts
                )
                let serviceSummary: DockerodeServiceSummary
                let created: boolean
                let check: ReturnType<typeof computeTaskStateCheck>
                let taskList: DockerodeTaskSummary[]
                const existing =
                    canarySteps.length === 0
                        ? ({ found: false } as const)
                        : yield* docker.swarmServices.inspect(serviceName).pipe(
                              Effect.map((summary) => ({
                                  found: true as const,
                                  summary,
                              })),
                              Effect.catchTag('DockerNotFound', () =>
                                  Effect.succeed({ found: false as const })
                              )
                          )
                if (canarySteps.length > 0 && existing.found) {
                    const repository = yield* DeploymentRepositoryPort
                    const candidateName = swarmCanaryServiceName(
                        serviceName,
                        deployment.deploymentId
                    )
                    const candidateSpecInput: SwarmServiceSpecInput = {
                        ...specInput,
                        name: candidateName,
                        labels: {
                            ...specInput.labels,
                            'deployer.canary_parent': serviceName,
                        },
                    }
                    const candidate = yield* this.createOrUpdateService(
                        docker,
                        candidateName,
                        toDockerServiceSpec(candidateSpecInput),
                        registryAuth
                    )
                    const candidateId = candidate.summary.ID
                    if (candidateId === undefined) {
                        return yield* Effect.fail(
                            new AppError(
                                `Swarm canary service ${candidateName} was inspected without an ID`,
                                'SWARM_SERVICE_MISSING_ID',
                                { serviceName: candidateName }
                            )
                        )
                    }
                    // Egress is part of the rollout gate: the candidate does not get a
                    // convergence poll until the local agent confirms its chain. A
                    // refusal stops the canary instead of serving it unfiltered.
                    const stopCandidate = Effect.gen(function* () {
                        yield* Effect.tryPromise(() =>
                            repository.removeMetadataKey(
                                deployment.deploymentId,
                                'canary'
                            )
                        ).pipe(Effect.ignore)
                        yield* docker.swarmServices
                            .remove(candidateName)
                            .pipe(Effect.ignore)
                    })
                    const candidateEgress = yield* Effect.exit(
                        workloadEgress.enforce(egressRequest)
                    )
                    if (Exit.isFailure(candidateEgress)) {
                        yield* stopCandidate
                        return yield* Effect.failCause(candidateEgress.cause)
                    }
                    yield* Effect.logInfo(
                        `Swarm canary ${candidateName} egress ${candidateEgress.value.state} (chain=${candidateEgress.value.chain}, scope=${candidateEgress.value.scope})`
                    )
                    const candidateConverged = yield* Effect.exit(
                        this.awaitTaskConvergence(
                            docker,
                            candidateId,
                            candidateName,
                            maxRetries,
                            retryIntervalMs,
                            workloadHealthcheck ? healthCheckPath : null
                        )
                    )
                    if (Exit.isFailure(candidateConverged)) {
                        yield* stopCandidate
                        return yield* Effect.failCause(candidateConverged.cause)
                    }
                    const ramp = yield* this.runCanaryRamp({
                        deploymentId: deployment.deploymentId,
                        oldContainerName: serviceName,
                        newContainerName: candidateName,
                        steps: canarySteps,
                        observe: this.observeCanaryService(docker, candidateId),
                    })
                    if (ramp.outcome !== 'promoted') {
                        yield* stopCandidate
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason:
                                    ramp.reason ??
                                    'The swarm canary ramp did not complete',
                            })
                        )
                    }
                    // The 100% step made the candidate serve; now update the
                    // stable service in place so the final route is the stable
                    // name, then retire the candidate.
                    const stable = yield* this.createOrUpdateService(
                        docker,
                        serviceName,
                        spec,
                        registryAuth
                    )
                    const stableId = stable.summary.ID
                    if (stableId === undefined) {
                        yield* stopCandidate
                        return yield* Effect.fail(
                            new AppError(
                                `Swarm service ${serviceName} was inspected without an ID`,
                                'SWARM_SERVICE_MISSING_ID',
                                { serviceName }
                            )
                        )
                    }
                    // The stable service is the one that survives the ramp; it must be
                    // filtered before it starts serving.
                    const stableEgress = yield* Effect.exit(
                        workloadEgress.enforce(egressRequest)
                    )
                    if (Exit.isFailure(stableEgress)) {
                        yield* docker.swarmServices
                            .rollback(serviceName)
                            .pipe(Effect.ignore)
                        yield* stopCandidate
                        return yield* Effect.failCause(stableEgress.cause)
                    }
                    yield* Effect.logInfo(
                        `Swarm service ${serviceName} egress ${stableEgress.value.state} (chain=${stableEgress.value.chain}, scope=${stableEgress.value.scope})`
                    )
                    const stableConverged = yield* Effect.exit(
                        this.awaitTaskConvergence(
                            docker,
                            stableId,
                            serviceName,
                            maxRetries,
                            retryIntervalMs,
                            workloadHealthcheck ? healthCheckPath : null
                        )
                    )
                    if (Exit.isFailure(stableConverged)) {
                        yield* docker.swarmServices
                            .rollback(serviceName)
                            .pipe(Effect.ignore)
                        yield* stopCandidate
                        return yield* Effect.failCause(stableConverged.cause)
                    }
                    yield* stopCandidate
                    serviceSummary = stable.summary
                    created = false
                    check = stableConverged.value.check
                    taskList = stableConverged.value.taskList
                } else {
                    const upserted = yield* this.createOrUpdateService(
                        docker,
                        serviceName,
                        spec,
                        registryAuth
                    )
                    serviceSummary = upserted.summary
                    created = upserted.created

                    // Docker types `ID` as optional; a service we just created or
                    // inspected must have one. Fail fast rather than assert a string.
                    const serviceId = serviceSummary.ID
                    if (serviceId === undefined) {
                        return yield* Effect.fail(
                            new AppError(
                                `Swarm service ${serviceName} was inspected without an ID`,
                                'SWARM_SERVICE_MISSING_ID',
                                {
                                    serviceName,
                                }
                            )
                        )
                    }

                    // C10/B03: verify the host firewall before the service is declared
                    // converged. The node agent owns the kernel; the runtime only records
                    // the verified state (and fails the deploy when it cannot). A refusal
                    // rolls back an update / removes a fresh service, so an unfiltered
                    // workload is not left running behind a failed deployment.
                    const egressResult = yield* Effect.exit(
                        workloadEgress.enforce(egressRequest)
                    )
                    if (Exit.isFailure(egressResult)) {
                        yield* (
                            created
                                ? docker.swarmServices.remove(serviceName)
                                : docker.swarmServices.rollback(serviceName)
                        ).pipe(Effect.ignore)
                        return yield* Effect.failCause(egressResult.cause)
                    }
                    yield* Effect.logInfo(
                        `Swarm service ${serviceName} egress ${egressResult.value.state} (chain=${egressResult.value.chain}, scope=${egressResult.value.scope})`
                    )

                    // A failed UPDATE must not leave a half-rolled service: the engine's
                    // FailureAction is the first line, an explicit rollback is the second,
                    // and the previous tasks keep serving in both cases. A failed CREATE
                    // has nothing to roll back to.
                    const converged = yield* Effect.exit(
                        this.awaitTaskConvergence(
                            docker,
                            serviceId,
                            serviceName,
                            maxRetries,
                            retryIntervalMs,
                            workloadHealthcheck ? healthCheckPath : null
                        )
                    )
                    if (Exit.isFailure(converged)) {
                        if (!created) {
                            yield* docker.swarmServices
                                .rollback(serviceName)
                                .pipe(
                                    Effect.catch((error) =>
                                        Effect.logWarning(
                                            `Rollback of ${serviceName} after a failed update failed: ${String(error)}`
                                        )
                                    )
                                )
                        }
                        return yield* Effect.failCause(converged.cause)
                    }
                    check = converged.value.check
                    taskList = converged.value.taskList
                }

                const verifiedAt = new Date().toISOString()
                yield* Effect.logInfo(
                    `Swarm service ${serviceName} converged (${String(check.runningCount)} running, created=${String(created)}, durationMs=${String(Date.now() - start)})`
                )
                const resultServiceId = serviceSummary.ID
                if (resultServiceId === undefined) {
                    return yield* Effect.fail(
                        new AppError(
                            `Swarm service ${serviceName} was inspected without an ID`,
                            'SWARM_SERVICE_MISSING_ID',
                            { serviceName }
                        )
                    )
                }

                // One workload per service: remove the services this deploy superseded
                // (pre-stable-naming ones carry the service label). Best effort — a
                // leftover service must never fail a healthy deploy.
                yield* this.reapSupersededServices(
                    docker,
                    serviceName,
                    deployment.serviceId,
                    deployment.environment ?? null
                )

                // SW-023: with the Traefik swarm provider, routes converge from labels.
                // Verify-only probe (never writes config); fallback to the label-based
                // statement when the Traefik API is unreachable (converges async).
                const fallbackRouteVerification = {
                    applied: true,
                    syncResult: {
                        configId: serviceName,
                        configName: serviceName,
                        action: 'labels_applied',
                        message:
                            'Traefik swarm provider converges from service labels',
                        syncedAt: verifiedAt as string | null,
                    },
                    healthSummary: taskList.map((task) => ({
                        id: task.ID,
                        state: task.Status.State,
                        nodeId: task.NodeID ?? null,
                    })) as unknown,
                    attempts: 1,
                    verifiedAt,
                }

                let routeVerification = fallbackRouteVerification
                const verifyHost = extractVerifyHost(input)
                if (verifyHost) {
                    const probe = yield* attempt(() =>
                        verifySwarmRouteAgainstTraefik(verifyHost, {
                            maxAttempts:
                                convergenceConfig?.traefikSyncMaxAttempts ?? 3,
                            retryDelayMs:
                                convergenceConfig?.retryBaseDelayMs ?? 250,
                        })
                    ).pipe(
                        Effect.map((result) => ({ ok: true as const, result })),
                        Effect.catch((error) =>
                            Effect.succeed({ ok: false as const, error })
                        )
                    )
                    if (probe.ok) {
                        const { result } = probe
                        yield* Effect.logInfo(
                            `Traefik swarm route verification for ${verifyHost}: ${
                                result.verified ? 'converged' : 'pending'
                            }${result.routerName ? ` (router=${result.routerName})` : ''}${!result.verified && result.error ? ` — ${result.error}` : ''}`
                        )
                        routeVerification = {
                            ...fallbackRouteVerification,
                            syncResult: {
                                ...fallbackRouteVerification.syncResult,
                                action: result.verified
                                    ? 'verified'
                                    : 'labels_applied',
                                message: result.verified
                                    ? `Traefik route converged (router=${result.routerName ?? 'unknown'})`
                                    : fallbackRouteVerification.syncResult
                                          .message,
                            },
                            attempts: Math.max(1, result.attempts),
                        }
                    } else {
                        yield* Effect.logWarning(
                            `Traefik route verification probe failed for ${verifyHost}: ${
                                probe.error instanceof Error
                                    ? probe.error.message
                                    : String(probe.error)
                            }`
                        )
                    }
                }

                return {
                    containerId: resultServiceId,
                    containerName: serviceName,
                    containerImage,
                    // DEPLOY-005: the builder's digest reference is what the tasks pull, so the digest
                    // the row records is read from the reference itself; a mutable tag yields null.
                    imageDigest: imageDigestFromReference(containerImage),
                    routeVerification,
                    healthGate: {
                        passed: true as const,
                        mode: 'swarm_task' as const,
                        containerId: resultServiceId,
                        // A loopback probe is not a reachable URL: only an explicit
                        // one is recorded, so reconciliation never probes 127.0.0.1.
                        healthCheckUrl,
                        healthCheckPath,
                        maxRetries,
                        retryIntervalMs,
                        verifiedAt,
                    },
                    serviceId: resultServiceId,
                    serviceName,
                    taskIds: taskList.map((task) => task.ID),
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
            })
        }
    }
}
