import { Context, Effect } from 'effect'

import {
    DockerEngine,
    type DockerEngineShape,
    imageDigestOf,
    platformOverlayForPrefix,
} from '@deployer/docker'
import { ConfigNotFoundError } from '@deployer/shared/core/modules/traefik/errors/index'
import {
    TraefikService,
    type TraefikServiceShape,
} from '@deployer/shared/core/modules/traefik/services/traefik.service'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { resolveContainerImage } from '../base/container-image.guard'
import { assertSingleContainerRunnerSupportsPod } from '../base/pod-guard'
import {
    healthCheckPathOf,
    resolveWorkloadHealthcheck,
} from '../base/service-healthcheck'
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

/**
 * What this runner reads from the Effect context while a run is in flight: the engine it talks to,
 * the Traefik surface it converges the route through, and — because those Traefik methods reach
 * further — the repository behind them. Written as the tag plus its own open requirements, so it
 * cannot drift from the methods it calls.
 */
export type DockerRuntimeRunnerRequirements =
    | DockerEngine
    | TraefikService
    | RunnerEnvPort
    | RegistryCredentials
    | RegistryCredentialsRequirements
    | RequirementsOf<TraefikServiceShape>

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
                applied: true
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
                        (row.Names ?? []).some(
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

        executeRuntime(
            input: RuntimeExecutionInput
        ): ReturnType<
            DeploymentRuntimeRunner<DockerRuntimeRunnerRequirements>['executeRuntime']
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const env = yield* RunnerEnvPort
                yield* Effect.try({
                    try: () =>
                        assertSingleContainerRunnerSupportsPod(input, RUNNER_TYPE),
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
                        executorOptions?.environmentVariables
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
                    'deployer.network_mode': networkMode,
                    'deployer.runtime_runner': RUNNER_TYPE,
                    'deployer.image_ref': containerImage,
                }
                const storageMaterialization = yield* Effect.try({
                    try: () => materializeStorageBinding(storageBinding),
                    catch: (cause) => cause,
                })
                const hostConfig = {
                    NetworkMode: networkMode,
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
                    ...(storageMaterialization.mounts.length > 0 ||
                    (deployment.mounts?.length ?? 0) > 0
                        ? {
                              Mounts: [
                                  ...storageMaterialization.mounts,
                                  ...(deployment.mounts ?? []).map(
                                      (mount) => ({
                                          Type: mount.type,
                                          Source: mount.source,
                                          Target: mount.target,
                                          ReadOnly:
                                              mount.readOnly === true,
                                      })
                                  ),
                              ],
                          }
                        : {}),
                }

                let createdContainerId: string | null = null
                const removeCreatedContainer = Effect.suspend(() => {
                    const containerId = createdContainerId
                    return containerId === null
                        ? Effect.void
                        : docker.containers.remove(containerId)
                })

                return yield* Effect.gen({ self: this }, function* () {
                    // DEPLOY-071: the previous deployment's container is still serving when this run is an
                    // automatic restore. Reuse it — a stop/create cycle here would fail the requests the
                    // rollback exists to protect — and only create a container when nothing is running
                    // under that name.
                    let containerId = yield* this.findRunningContainerByName(
                        containerName,
                        containerImage
                    )
                    if (containerId === null) {
                        // The container name is one per service (`<service>-<runner>`), so the
                        // PREVIOUS successful deployment still owns it. Docker refuses to create a
                        // second container under a name in use, and that container is ours
                        // (`deployer.managed`): replacing it is what a redeploy means. Only the
                        // same deployment's leftovers were cleared before, so a service's second
                        // deploy always failed with a 409 name conflict.
                        const occupied = yield* docker.containers.list({
                            filters: { name: [containerName] },
                        })
                        for (const previous of occupied) {
                            if (
                                previous.Labels?.['deployer.managed'] !== 'true'
                            ) {
                                continue
                            }
                            yield* docker.containers.remove(previous.Id)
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

                        const created = yield* docker.containers.create({
                            Image: containerImage,
                            name: containerName,
                            ...(registryAuth === null ? {} : { registryAuth }),
                            Labels: {
                                ...storageMaterialization.labels,
                                ...sanitizedExecutorLabels,
                                ...managedLabels,
                            },
                            ...(sanitizedStartupCommand
                                ? {
                                      Cmd: [
                                          'sh',
                                          '-lc',
                                          sanitizedStartupCommand,
                                      ],
                                  }
                                : {}),
                            ...(sanitizedEnvironmentVariables.length > 0
                                ? { Env: sanitizedEnvironmentVariables }
                                : {}),
                            ...((deployment.portMappings ?? []).length > 0
                                ? {
                                      ExposedPorts: Object.fromEntries(
                                          (deployment.portMappings ?? []).map(
                                              (mapping) => [
                                                  `${String(mapping.containerPort)}/${mapping.protocol}`,
                                                  {},
                                              ]
                                          )
                                      ),
                                  }
                                : {}),
                            ...(containerHealthcheck
                                ? { Healthcheck: containerHealthcheck }
                                : {}),
                            ...(Object.keys(hostConfig).length > 0
                                ? { HostConfig: hostConfig }
                                : {}),
                            // The service id is the container's name on the platform network, so
                            // a sibling reaches it as `http://<service-id>:<port>` (what
                            // `${deployer.INTERNAL_HOST}` / `${services.<name>.INTERNAL_URL}` promise).
                            ...(networkMode !== 'host' && networkMode !== 'none'
                                ? {
                                      NetworkingConfig: {
                                          EndpointsConfig: {
                                              [networkMode]: {
                                                  Aliases: [
                                                      deployment.serviceId,
                                                  ],
                                              },
                                          },
                                      },
                                  }
                                : {}),
                        })
                        createdContainerId = created.id
                        containerId = created.id
                        yield* docker.containers.start(created.id)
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

                    const routeVerification = yield* this.applyRouteAndVerify(
                        deployment.serviceId,
                        resolvedConvergenceConfig.traefikSyncMaxAttempts,
                        resolvedConvergenceConfig.retryBaseDelayMs
                    )
                    // An HTTP probe only makes sense for a service that SAVED a path.
                    // A TCP service (redis, a database) has no path and does not speak
                    // HTTP; probing it was a guaranteed 67-retry failure.
                    const savedHealthPath = (
                        healthCheck?.path ?? ''
                    ).trim()
                    const healthGate = yield* this.enforceReadinessHealthGate(
                        containerId,
                        savedHealthPath === ''
                            ? null
                            : deployment.healthCheckUrl,
                        healthGateConfig,
                        {
                            awaitHealthcheck: workloadHealthcheck !== null,
                            healthCheckPath,
                        }
                    )

                    // DEPLOY-057: the new container passed the health gate and the route
                    // now points at it, so the containers it replaces can go. Lookup is by
                    // service/environment label (not deployment id) — the old version is a
                    // DIFFERENT deployment and used to run forever. Images are kept for
                    // retention; a container already gone must not fail a healthy deploy.
                    const previousContainers = yield* docker.containers.list(
                        priorServiceContainersFilter({
                            serviceId: deployment.serviceId,
                            environment: deployment.environment,
                        })
                    )
                    for (const previous of previousContainers) {
                        if (previous.Id === containerId) continue
                        yield* docker.containers
                            .remove(previous.Id)
                            .pipe(Effect.ignore)
                    }

                    return {
                        containerId,
                        containerName,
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
                    Effect.onError(() =>
                        removeCreatedContainer.pipe(Effect.ignore)
                    )
                )
            })
        }
    }
}
