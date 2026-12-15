import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { Context, Effect } from 'effect'

import type {
    ComposeModel,
    ComposeRealizationPlan,
} from '@deployer/contracts-entities'
import {
    DockerEngine,
    imageDigestFromReference,
    platformOverlayForPrefix,
    type DockerEngineShape,
} from '@deployer/docker'

import { attempt } from '@deployer/shared/core/utils/effects'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import { resolveContainerImage } from '../base/container-image.guard'
import { mountSourceViolation } from '../base/mount-guard/mount-source.guard'
import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../registry-credentials.service'
import { SwarmComposeRealizer } from '../swarm/swarm-compose-realizer.service'

import {
    buildPodComposeModel,
    podConfigDirectory,
    writePodConfigFiles,
} from './compose-pod'
import {
    executeLocalCompose,
    isPodConfigMount,
    localComposeMode,
} from './local-compose-realizer'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../runtime-runner.interface'

const RUNNER_TYPE = 'docker_compose' as const

/** Compose files Docker itself accepts, in Docker's own precedence order. */
const COMPOSE_CANDIDATES = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
] as const

/** What the compose runner reads from the Effect context while it runs. */
export type ComposeRunnerServices =
    | DockerEngine
    | SwarmComposeRealizer
    | RegistryCredentials
    | RegistryCredentialsRequirements

/**
 * ComposeRuntimeRunner — a compose project becomes a real swarm stack.
 *
 * ── WHY THIS EXISTS (DEPLOY-047) ──────────────────────────────────────────
 * `SwarmComposeRealizer` implemented the whole compose→swarm transform and was
 * called by nothing: the compose runner delegated to the single-container
 * docker runner, which either had no image (failed) or started one container
 * for a multi-service project. Both are wrong; this runner calls the realizer
 * and the stack is what runs.
 *
 * ── WHERE THE COMPOSE FILE COMES FROM ─────────────────────────────────────
 * The builder built this project from the SAME checkout the git service created
 * (`WORKSPACE_DIR/deployment-<id>`, see `GitModule`). The checkout is still
 * there while the deployment runs; a missing one is a named failure, not a
 * silent empty stack.
 *
 * ── IMAGES ────────────────────────────────────────────────────────────────
 * A service with `image:` uses it. A build-only service uses the tag compose
 * itself produced during `docker compose build` (`<project>-<service>`); that
 * image must exist locally, otherwise the deploy fails naming it rather than
 * starting a placeholder.
 */
export class ComposeRuntimeRunner extends Context.Service<
    ComposeRuntimeRunner,
    DeploymentRuntimeRunner<ComposeRunnerServices>
>()('runtime/ComposeRuntimeRunner') {
    static readonly live = class ComposeRuntimeRunnerImpl implements DeploymentRuntimeRunner<ComposeRunnerServices> {
        runnerType = RUNNER_TYPE

        executeRuntime(
            input: RuntimeExecutionInput
        ): ReturnType<
            DeploymentRuntimeRunner<ComposeRunnerServices>['executeRuntime']
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const realizer = yield* SwarmComposeRealizer
                // Kiri (Docker Desktop) has no swarm service/config API; a swarm
                // engine keeps the realizer, anything else runs plain containers.
                const info = yield* docker
                    .info()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                return yield* this.execute(
                    docker,
                    realizer,
                    input,
                    localComposeMode(info)
                )
            })
        }

        private execute(
            docker: DockerEngineShape,
            realizer: Context.Service.Shape<typeof SwarmComposeRealizer>,
            input: RuntimeExecutionInput,
            localMode: boolean
        ): Effect.Effect<
            RuntimeExecutionResult,
            unknown,
            ComposeRunnerServices
        > {
            return Effect.gen(function* () {
                const { deployment, healthGateConfig, convergenceConfig } =
                    input
                const projectId = deployment.projectId
                if (!projectId) {
                    return yield* new RuntimeInvalid({
                        reason: "The 'docker_compose' runner needs a project: a compose stack is scoped to one project overlay",
                    })
                }
                // The compose input needs a concrete environment name. A deployment
                // row always carries one; a runner context that lost it is refused
                // instead of being labelled `production`.
                const environmentName = deployment.environment
                if (
                    environmentName === null ||
                    environmentName === undefined ||
                    environmentName.trim() === ''
                ) {
                    return yield* new RuntimeInvalid({
                        reason: 'Choose an environment for this deployment; an environment is never assumed.',
                    })
                }

                const buildContextPath = buildContextPathFor(
                    deployment.deploymentId
                )
                const sidecars = input.runtimeRunnerOptions?.sidecars ?? []
                const configFiles =
                    input.runtimeRunnerOptions?.configFiles ?? []
                const podMode = sidecars.length > 0 || configFiles.length > 0

                let parsed: ComposeModel
                if (podMode) {
                    // A declared pod is rendered, not read: there is no compose
                    // file to parse for a service that is only an image + sidecars.
                    const image = yield* Effect.try({
                        try: () =>
                            resolveContainerImage(
                                input.artifact,
                                deployment,
                                RUNNER_TYPE
                            ),
                        catch: (cause) => cause,
                    })
                    const configSources = yield* attempt(() =>
                        writePodConfigFiles(
                            podConfigDirectory(
                                process.env.WORKSPACE_DIR ??
                                    '/tmp/deployer-workspace',
                                deployment.deploymentId
                            ),
                            configFiles
                        )
                    )
                    const startupCommand = input.executorOptions?.startupCommand
                    parsed = yield* Effect.try({
                        try: () =>
                            buildPodComposeModel({
                                image,
                                sidecars,
                                configSources,
                                primaryEnvironment: Object.entries(
                                    input.executorOptions
                                        ?.environmentVariables ?? {}
                                ).map(([key, value]) => `${key}=${value}`),
                                primaryCommand: startupCommand
                                    ? ['sh', '-lc', startupCommand]
                                    : [],
                            }),
                        catch: (cause) => cause,
                    })
                } else {
                    const composeOptions =
                        input.runtimeRunnerOptions?.runner === 'docker_compose'
                            ? input.runtimeRunnerOptions.dockerCompose
                            : undefined
                    const configured = (
                        composeOptions?.composeFile ?? ''
                    ).trim()
                    if (configured !== '') {
                        const normalized = path.posix.normalize(
                            configured.replace(/\\/g, '/')
                        )
                        if (
                            normalized.startsWith('/') ||
                            normalized === '..' ||
                            normalized.startsWith('../')
                        ) {
                            return yield* new RuntimeInvalid({
                                reason: `Compose file '${configured}' must be a relative path inside the repository`,
                            })
                        }
                    }
                    const composeFile =
                        configured !== ''
                            ? configured
                            : COMPOSE_CANDIDATES.find((candidate) =>
                                  existsSync(
                                      path.join(buildContextPath, candidate)
                                  )
                              )
                    if (composeFile === undefined) {
                        return yield* new RuntimeInvalid({
                            reason: `Compose file not found in ${buildContextPath}: the 'docker_compose' runner realizes the project the builder built, and no docker-compose.yml/compose.yaml is there`,
                        })
                    }
                    const yamlText = yield* attempt(() =>
                        readFile(
                            path.join(buildContextPath, composeFile),
                            'utf8'
                        )
                    )
                    parsed = yield* realizer.parseComposeYaml(yamlText)
                }

                // A build-only service's image is the one compose build produced.
                const projectName = `deployer-${deployment.deploymentId.slice(0, 12)}`
                const activeProfiles = new Set(
                    input.runtimeRunnerOptions?.runner === 'docker_compose'
                        ? (input.runtimeRunnerOptions.dockerCompose?.profiles ??
                              [])
                        : []
                )
                // Compose profiles select services: no profile = always on, a
                // profile = only when activated. Docker Compose itself would
                // otherwise start every service and ignore the selection.
                const selectedServices = parsed.services.filter(
                    (service) =>
                        service.profiles.length === 0 ||
                        service.profiles.some((profile) =>
                            activeProfiles.has(profile)
                        )
                )
                if (selectedServices.length === 0) {
                    return yield* new RuntimeInvalid({
                        reason: `Compose profiles '${[...activeProfiles].join(', ')}' select no service in the compose file`,
                    })
                }
                const resolved = {
                    ...parsed,
                    services: selectedServices.map((service) => ({
                        ...service,
                        image:
                            service.image ?? `${projectName}-${service.name}`,
                    })),
                }
                // A compose service or a pod sidecar may name a registry image
                // the host has never pulled. Pull it before the existence check
                // instead of failing the deploy for an image the runner was
                // about to fetch. A build-only service is not pulled: the
                // builder is responsible for producing its tag.
                yield* Effect.forEach(
                    resolved.services,
                    (service) =>
                        (service as { build?: unknown }).build !== undefined
                            ? Effect.void
                            : docker.images
                                  .exists(service.image)
                                  .pipe(
                                      Effect.flatMap((present) =>
                                          present
                                              ? Effect.void
                                              : docker.images
                                                    .pull(service.image)
                                                    .pipe(
                                                        Effect.catch((error) =>
                                                            Effect.logWarning(
                                                                `Could not pull ${service.image}: ${String(error)}`
                                                            )
                                                        )
                                                    )
                                      )
                                  ),
                    { concurrency: 'unbounded', discard: true }
                )
                yield* Effect.forEach(
                    resolved.services,
                    (service) =>
                        docker.images.exists(service.image).pipe(
                            Effect.flatMap((present) =>
                                present
                                    ? Effect.void
                                    : Effect.fail(
                                          new RuntimeInvalid({
                                              reason: `Compose service '${service.name}' has no image: expected '${service.image}' from the build. Build-only services must be built before the stack is realized`,
                                          })
                                      )
                            )
                        ),
                    { concurrency: 'unbounded', discard: true }
                )

                // P0-4: user/compose mounts pass the same strict allowlist +
                // deny guard as the Docker/Swarm runners before any engine
                // mapping. The pod's platform-written config bind mounts are
                // generated by `writePodConfigFiles`, not declared by a user,
                // and are copied with `docker cp` rather than host-bound.
                const userMountViolation = mountSourceViolation(
                    resolved.services.flatMap((service) =>
                        service.mounts.filter(
                            (mount) => !isPodConfigMount(mount)
                        )
                    )
                )
                if (userMountViolation !== null) {
                    return yield* Effect.fail(userMountViolation)
                }

                // A rendered pod is fully controlled by the platform (images,
                // no published ports, no build), so the compatibility scan is
                // only meaningful for a compose file written by an operator.
                const compatibility = podMode
                    ? { issues: [] }
                    : yield* realizer.validateCompatibility(resolved)
                const blocking = compatibility.issues.filter(
                    (issue) => issue.severity === 'error'
                )
                if (blocking.length > 0) {
                    return yield* new RuntimeInvalid({
                        reason: `Compose project is not swarm-compatible: ${blocking
                            .map((issue) => `${issue.path}: ${issue.message}`)
                            .join('; ')}`,
                    })
                }

                const maxRetries = Math.max(1, healthGateConfig.maxRetries)
                const retryIntervalMs = Math.max(
                    500,
                    healthGateConfig.retryIntervalMs
                )
                type Converged = {
                    serviceName: string
                    serviceId: string | null
                    taskIds: string[]
                }
                let serviceNames: string[]
                let converged: Converged[]
                let primaryImage: string
                let primaryContainerName: string
                let primaryContainerId: string

                if (localMode) {
                    const network =
                        (process.env.DEPLOYER_RUNTIME_NETWORK ?? '').trim() !==
                        ''
                            ? (
                                  process.env.DEPLOYER_RUNTIME_NETWORK ?? ''
                              ).trim()
                            : platformOverlayForPrefix(
                                  process.env.DEPLOYER_PREFIX
                              )
                    const local = yield* executeLocalCompose(docker, resolved, {
                        projectId,
                        deploymentId: deployment.deploymentId,
                        serviceId: deployment.serviceId,
                        environment: environmentName,
                        network,
                        primaryName: podMode
                            ? 'primary'
                            : (resolved.services[0]?.name ?? null),
                        healthGate: { maxRetries, retryIntervalMs },
                        ...(input.runtimeRunnerOptions?.deploymentStrategy ===
                        undefined
                            ? {}
                            : {
                                  strategy:
                                      input.runtimeRunnerOptions
                                          .deploymentStrategy,
                              }),
                    })
                    serviceNames = local.services.map(
                        (service) => service.serviceName
                    )
                    converged = local.services.map((service) => ({
                        serviceName: service.serviceName,
                        serviceId: service.containerId,
                        taskIds: [],
                    }))
                    primaryImage =
                        resolved.services.find(
                            (service) =>
                                service.name === local.services[0]?.serviceName
                        )?.image ?? ''
                    primaryContainerName = local.primary?.containerName ?? ''
                    primaryContainerId = local.primary?.containerId ?? ''
                } else {
                    const plan = yield* realizer.realizeCompose(resolved, {
                        projectId,
                        deploymentId: deployment.deploymentId,
                    })
                    const reachable = yield* attachPlatformOverlay(docker, plan)
                    const applied =
                        yield* realizer.executeComposePlan(reachable)
                    serviceNames = [
                        ...applied.createdServices,
                        ...applied.updatedServices,
                    ]
                    // Independent services converge independently: probe them in
                    // parallel instead of paying the retry interval once per service.
                    converged = yield* Effect.forEach(
                        serviceNames,
                        (serviceName) =>
                            waitForService(
                                docker,
                                serviceName,
                                maxRetries,
                                retryIntervalMs
                            ),
                        { concurrency: 'unbounded' }
                    )
                    primaryImage = reachable.services[0]?.spec.image ?? ''
                    primaryContainerName = serviceNames[0] ?? ''
                    primaryContainerId = converged[0]?.serviceId ?? ''
                }

                const verifiedAt = new Date().toISOString()
                const image = primaryImage
                // DEPLOY-005: a digest-pinned compose image records its digest; a mutable tag has none.
                const composeImageDigest = imageDigestFromReference(image)
                yield* Effect.logInfo(
                    `Compose stack for project ${projectId} converged: ${String(serviceNames.length)} service(s)`
                )

                // Same label-based statement the swarm runner makes: the Traefik
                // swarm provider converges from service labels, not from a write.
                const routeVerification = {
                    applied: true,
                    syncResult: {
                        configId: `compose-${projectId}`,
                        configName: `compose-${projectId}`,
                        action: 'labels_applied',
                        message: `Compose stack services carry deployer labels (${String(serviceNames.length)})`,
                        syncedAt: verifiedAt as string | null,
                    },
                    healthSummary: converged.map((service) => ({
                        service: service.serviceName,
                        tasks: service.taskIds.length,
                    })) as unknown,
                    attempts: Math.max(
                        1,
                        convergenceConfig?.traefikSyncMaxAttempts ?? 1
                    ),
                    verifiedAt,
                }

                return {
                    containerId: primaryContainerId,
                    containerName: primaryContainerName,
                    containerImage: image,
                    ...(composeImageDigest === null
                        ? {}
                        : { imageDigest: composeImageDigest }),
                    routeVerification,
                    healthGate: {
                        passed: true as const,
                        // The compose realizer converges swarm services but runs no
                        // endpoint probe itself, so the gate never claims one.
                        mode: 'container_running' as const,
                        containerId: primaryContainerId,
                        healthCheckUrl: deployment.healthCheckUrl ?? null,
                        healthCheckPath: null,
                        maxRetries,
                        retryIntervalMs,
                        verifiedAt,
                    },
                    serviceId:
                        primaryContainerId === '' ? null : primaryContainerId,
                    serviceName:
                        primaryContainerName === ''
                            ? null
                            : primaryContainerName,
                    taskIds: converged.flatMap((service) => service.taskIds),
                    managedRuntime: {
                        managedBy: 'deployment_service' as const,
                        managedReason: 'deployment_execution',
                        deploymentId: deployment.deploymentId,
                        serviceId: deployment.serviceId,
                        projectId,
                        imageRef: image,
                        networkMode: deployment.networkMode ?? null,
                        labels: {
                            'deployer.managed': 'true',
                            'deployer.managed_by': 'compose_realizer',
                            'deployer.project_id': projectId,
                            'deployer.deployment_id': deployment.deploymentId,
                        },
                    },
                }
            })
        }
    }
}

/** Where the git service cloned/extracted this deployment's context. */
function buildContextPathFor(deploymentId: string): string {
    const workspaceDir = process.env.WORKSPACE_DIR ?? '/tmp/deployer-workspace'
    return path.join(workspaceDir, `deployment-${deploymentId}`)
}

/**
 * Every stack service must also join the platform overlay, or the ingress
 * cannot resolve it: Traefik routes to the service NAME, and that name only
 * resolves on a network Traefik is attached to.
 *
 * `default` is dropped: a swarm task cannot join it (it is node-local), which
 * is exactly the difference between compose-on-a-host and compose-on-swarm.
 * Each attachment gets the short compose name as an alias so sibling services
 * keep resolving each other by the name they use in the compose file.
 */
function attachPlatformOverlay(
    docker: DockerEngineShape,
    plan: ComposeRealizationPlan
): Effect.Effect<ComposeRealizationPlan, unknown> {
    return Effect.gen(function* () {
        if (plan.services.length === 0) {
            return plan
        }
        // A compose stack names the network its ingress joined (`DEPLOYER_RUNTIME_NETWORK`),
        // which is a bridge here; creating an overlay would fail on an engine that only
        // supports bridge networks (Docker Desktop's Kiri), and even a swarm overlay is not
        // the network the compose Traefik sits on.
        const configuredNetwork = (
            process.env.DEPLOYER_RUNTIME_NETWORK ?? ''
        ).trim()
        const platformOverlay =
            configuredNetwork !== ''
                ? configuredNetwork
                : platformOverlayForPrefix(process.env.DEPLOYER_PREFIX)
        if (configuredNetwork === '') {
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
        }
        return {
            ...plan,
            services: plan.services.map(({ serviceName, spec }) => ({
                serviceName,
                spec: {
                    ...spec,
                    networks: [
                        ...spec.networks
                            .filter((network) => network.target !== 'default')
                            .map((network) => ({
                                ...network,
                                aliases:
                                    network.aliases.length > 0
                                        ? network.aliases
                                        : [serviceName],
                            })),
                        { target: platformOverlay, aliases: [serviceName] },
                    ],
                },
            })),
        }
    })
}

/** Waits for one stack service's tasks to run; the same rule as the single-service runner. */
function waitForService(
    docker: DockerEngineShape,
    serviceName: string,
    maxRetries: number,
    retryIntervalMs: number
): Effect.Effect<
    { serviceId: string; serviceName: string; taskIds: string[] },
    unknown
> {
    return Effect.gen(function* () {
        const summary = yield* docker.swarmServices.inspect(serviceName)
        const serviceId = summary.ID
        if (serviceId === undefined) {
            return yield* Effect.fail(
                new RuntimeInvalid({
                    reason: `Compose service ${serviceName} was inspected without an ID`,
                })
            )
        }
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            const tasks = yield* docker.swarmServices.listTasks(serviceId)
            const running = tasks.filter(
                (task) => task.Status.State === 'running'
            ).length
            const failed = tasks.filter(
                (task) =>
                    task.Status.State === 'failed' ||
                    task.Status.State === 'rejected'
            ).length
            if (running >= 1 && failed === 0) {
                return {
                    serviceId,
                    serviceName,
                    taskIds: tasks.map((task) => task.ID),
                }
            }
            if (failed > 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Compose service ${serviceName} tasks failed to converge (${String(failed)} failed)`,
                    })
                )
            }
            if (attempt < maxRetries) {
                yield* Effect.sleep(retryIntervalMs)
            }
        }
        return yield* Effect.fail(
            new RuntimeInvalid({
                reason: `Compose service ${serviceName} did not reach running state within ${String(maxRetries * retryIntervalMs)}ms`,
            })
        )
    })
}
