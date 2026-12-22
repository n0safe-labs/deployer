/**
 * Local compose execution — the compose model realized as PLAIN containers.
 *
 * The swarm realizer turns the model into services; this one creates a bridge
 * network's containers directly. It exists for engines that cannot run swarm
 * services at all (Docker Desktop's Kiri answers 404 for `/services/create` and
 * `/configs`), where a compose project or a pod must still run.
 *
 * What it guarantees, and what it deliberately refuses:
 *  - every service needs an image; a build-only service is a named failure (the
 *    stack was not built, so starting a guessed image is worse than stopping);
 *  - secrets/configs are not materialized (no swarm store): a service that
 *    references one is refused, never started without it;
 *  - containers join the platform network with the service name and container
 *    name as aliases, so siblings resolve each other and Traefik resolves the
 *    primary by name;
 *  - a failed start removes everything this call created.
 */
import { execFile } from 'node:child_process'

import { Effect } from 'effect'

import type { ComposeModel } from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { mountSourceViolation } from '../base/mount-guard/mount-source.guard'
import {
    buildWorkloadHardening,
    dockerHardeningHostConfig,
} from '../base/workload-hardening'
import {
    isRuntimeDoorMountTarget,
    WORKLOAD_TOKEN_MOUNT_DIR,
    workloadRuntimeEnvEntries,
} from '../base/workload-runtime.guard'
import { NODE_AGENT_RUNTIME_DIR } from '../node-agent-runtime.consts'

import type { WorkloadHardeningSpec } from '../base/workload-hardening'
import type {
    WorkloadMountLike,
    WorkloadRuntimeProvisioning,
} from '../base/workload-runtime.guard'
import type Docker from 'dockerode'

export type LocalComposeInput = {
    readonly projectId: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly environment: string
    /** The network the ingress also joined (a bridge on a compose stack). */
    readonly network: string
    /** The service name that owns the route (the pod's `primary`). */
    readonly primaryName: string | null
    readonly healthGate: {
        readonly maxRetries: number
        readonly retryIntervalMs: number
    }
    /**
     * The same rollout sequence the docker runner honours. `recreate` removes
     * the previous stack before the new one starts; blue-green/canary keep both
     * live for the observation window before the previous set is removed.
     */
    readonly strategy?:
        | {
              readonly mode: 'rolling' | 'recreate' | 'blue-green' | 'canary'
              readonly drainSeconds?: number | undefined
              readonly canaryPauseSeconds?: number | undefined
          }
        | undefined
    /** Workload runtime door provisioning; disabled default mounts nothing, filters env in the runner. */
    readonly runtimeProvisioning?: WorkloadRuntimeProvisioning | undefined
    /** Trusted workflow token-directory mount, mounted read-only beside the socket volume when enabled. */
    readonly tokenFileMount?: WorkloadMountLike | null | undefined
    /** Shared workload hardening; defaults to the hardened non-root spec. */
    readonly hardening?: WorkloadHardeningSpec | undefined
}

export type LocalComposeService = {
    readonly serviceName: string
    readonly containerName: string
    readonly containerId: string
}

export type LocalComposeResult = {
    readonly services: readonly LocalComposeService[]
    readonly primary: LocalComposeService | null
    /** Every container this call created, for rollback. */
    readonly createdContainerIds: readonly string[]
}

const env = (key: string): string => (process.env[key] ?? '').trim()

/** The directory `writePodConfigFiles` writes into; a bind source there is a pod file. */
const POD_CONFIG_MARKER = '.deployer-pod-config'

/** True when a mount source is a pod config file this runner wrote, not a host path. */
export function isPodConfigMount(mount: {
    readonly type: string
    readonly source: string
}): boolean {
    return mount.type === 'bind' && mount.source.includes(POD_CONFIG_MARKER)
}

/**
 * Copy one pod config file into a CREATED (not yet started) container.
 *
 * A bind mount would point at a path on the HOST, but the file was written in
 * this runtime container. `docker cp` streams it through the socket to the
 * daemon, so the container gets the bytes without a shared host path.
 */
function copyPodConfigFile(
    containerId: string,
    source: string,
    target: string
): Effect.Effect<void, RuntimeInvalid> {
    return Effect.tryPromise({
        try: () =>
            new Promise<void>((resolve, reject) => {
                execFile(
                    'docker',
                    ['cp', source, `${containerId}:${target}`],
                    (error, _stdout, stderr) => {
                        if (error === null) {
                            resolve()
                            return
                        }
                        reject(
                            new RuntimeInvalid({
                                reason: `Local compose: could not copy pod config '${target}' into ${containerId}: ${stderr.trim() || error.message}`,
                            })
                        )
                    }
                )
            }),
        catch: (cause) =>
            cause instanceof RuntimeInvalid
                ? cause
                : new RuntimeInvalid({
                      reason: `Local compose: could not copy a pod config file: ${String(cause)}`,
                  }),
    })
}

/** `a-b-C` → `a-b-c`: a Docker container name. */
const containerNameFor = (deploymentId: string, serviceName: string): string =>
    `deployer-${deploymentId.slice(0, 12)}-${serviceName}`
        .toLowerCase()
        .replace(/[^a-z0-9_.-]/g, '-')
        .replace(/^-+|-+$/g, '')

const ns = (ms: number | undefined): number | undefined =>
    ms === undefined ? undefined : Math.trunc(ms * 1_000_000)

/** Start a container and wait for its saved healthcheck (or for it to run). */
function startAndWait(
    docker: DockerEngineShape,
    containerId: string,
    hasHealthcheck: boolean,
    gate: LocalComposeInput['healthGate']
): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
        yield* docker.containers.start(containerId)
        if (!hasHealthcheck) return
        const maxRetries = Math.max(1, gate.maxRetries)
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            if (yield* docker.containers.isHealthy(containerId)) return
            if (attempt < maxRetries)
                yield* Effect.sleep(Math.max(500, gate.retryIntervalMs))
        }
        return yield* Effect.fail(
            new RuntimeInvalid({
                reason: `Local compose: container '${containerId}' failed its healthcheck after ${String(maxRetries)} attempts`,
            })
        )
    })
}

/** Dependency order: dependencies first; a cycle falls back to declaration order. */
function orderedNames(model: ComposeModel): string[] {
    const byName = new Map(
        model.services.map((service) => [service.name, service])
    )
    const order: string[] = []
    const visiting = new Set<string>()
    const done = new Set<string>()
    const visit = (name: string): void => {
        if (done.has(name) || visiting.has(name)) return
        visiting.add(name)
        for (const dependency of byName.get(name)?.dependsOn ?? []) {
            if (byName.has(dependency)) visit(dependency)
        }
        visiting.delete(name)
        done.add(name)
        order.push(name)
    }
    for (const service of model.services) visit(service.name)
    return order
}

/**
 * Realize the model as containers. `DockerEngineShape` is a parameter, like the
 * swarm realizer's `executeComposePlan`: this is a function over the plan, not a
 * service with its own collaborators.
 */
export function executeLocalCompose(
    docker: DockerEngineShape,
    model: ComposeModel,
    input: LocalComposeInput
): Effect.Effect<LocalComposeResult, unknown> {
    return Effect.gen(function* () {
        const services: LocalComposeService[] = []
        const created: string[] = []

        // Secrets/configs have no local equivalent here. Refusing is the honest
        // branch: a container started without its mounted secret is a silent lie.
        for (const service of model.services) {
            if (service.secretRefs.length > 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Local compose: service '${service.name}' references secret '${service.secretRefs[0] ?? ''}', and this engine has no secret store — deploy it on a swarm or mount it as a file`,
                    })
                )
            }
            if (service.configRefs.length > 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Local compose: service '${service.name}' references config '${service.configRefs[0] ?? ''}', and this engine has no config store — deploy it on a swarm or mount it as a file`,
                    })
                )
            }
            if (service.image === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `Local compose: service '${service.name}' has no image — build-only services must be built before the stack is realized`,
                    })
                )
            }
        }

        // The platform network already exists on every stack; creating it here
        // would race the ingress. A missing one surfaces at create with the
        // network name, not as a silent bridge fallback (the route would 502).
        // Stop-first: the previous stack is retired before the new one is
        // created. Every other mode keeps it serving until the new stack is
        // healthy below.
        if (input.strategy?.mode === 'recreate') {
            const previous = yield* docker.containers.list({
                all: true,
                filters: {
                    label: [
                        `deployer.service_id=${input.serviceId}`,
                        `deployer.environment=${input.environment}`,
                    ],
                },
            })
            for (const row of previous) {
                yield* docker.containers.remove(row.Id).pipe(Effect.ignore)
            }
        }

        const byName = new Map(
            model.services.map((service) => [service.name, service])
        )
        const createdNames: string[] = []
        try {
            for (const name of orderedNames(model)) {
                const service = byName.get(name)
                if (service === undefined) continue
                const image = service.image
                if (image === null) continue
                const containerName = containerNameFor(
                    input.deploymentId,
                    service.name
                )
                // A previous attempt of THIS deployment may have left a container
                // under that name; the name is stable so remove it first.
                const existing = yield* docker.containers.list({
                    all: true,
                    filters: { name: [containerName] },
                })
                for (const row of existing) {
                    yield* docker.containers.remove(row.Id).pipe(Effect.ignore)
                }

                const healthcheck =
                    service.healthcheck?.test !== undefined &&
                    service.healthcheck.test.length > 0
                        ? {
                              Test: service.healthcheck.test,
                              ...(service.healthcheck.intervalMs === undefined
                                  ? {}
                                  : {
                                        Interval: ns(
                                            service.healthcheck.intervalMs
                                        ),
                                    }),
                              ...(service.healthcheck.timeoutMs === undefined
                                  ? {}
                                  : {
                                        Timeout: ns(
                                            service.healthcheck.timeoutMs
                                        ),
                                    }),
                              ...(service.healthcheck.retries === undefined
                                  ? {}
                                  : { Retries: service.healthcheck.retries }),
                              ...(service.healthcheck.startPeriodMs ===
                              undefined
                                  ? {}
                                  : {
                                        StartPeriod: ns(
                                            service.healthcheck.startPeriodMs
                                        ),
                                    }),
                          }
                        : undefined

                const portBindings: Record<string, { HostPort: string }[]> = {}
                const exposedPorts: Record<string, Record<string, never>> = {}
                for (const port of service.ports) {
                    const key = `${String(port.targetPort)}/${port.protocol}`
                    exposedPorts[key] = {}
                    if (port.publishedPort !== undefined) {
                        portBindings[key] = [
                            { HostPort: String(port.publishedPort) },
                        ]
                    }
                }

                const podConfigMounts = service.mounts.filter(isPodConfigMount)
                const userMounts = service.mounts.filter(
                    (mount) =>
                        !isPodConfigMount(mount) &&
                        !isRuntimeDoorMountTarget(mount.target)
                )
                const mountViolation = mountSourceViolation(userMounts)
                if (mountViolation !== null) {
                    return yield* Effect.fail(mountViolation)
                }
                const binds = userMounts
                    .filter((mount) => mount.type !== 'volume')
                    .map((mount) =>
                        mount.type === 'tmpfs'
                            ? `${mount.target}:${mount.target}:ro`
                            : `${mount.source}:${mount.target}${mount.readOnly ? ':ro' : ''}`
                    )
                const hardening = input.hardening ?? buildWorkloadHardening()
                const runtimeProvisioning = input.runtimeProvisioning
                const serviceEnv = workloadRuntimeEnvEntries(
                    runtimeProvisioning ?? { enabled: false },
                    service.env
                )
                const tokenFileMount =
                    runtimeProvisioning?.enabled === true
                        ? (input.tokenFileMount ?? null)
                        : null
                const runtimeMounts: Docker.MountSettings[] =
                    runtimeProvisioning?.enabled === true
                        ? [
                              ...(tokenFileMount === null
                                  ? []
                                  : [
                                        {
                                            Type: 'bind' as const,
                                            Source: tokenFileMount.source,
                                            Target: WORKLOAD_TOKEN_MOUNT_DIR,
                                            ReadOnly: true,
                                        },
                                    ]),
                              {
                                  Type: 'volume' as const,
                                  Source: runtimeProvisioning.volumeName,
                                  Target: NODE_AGENT_RUNTIME_DIR,
                                  ReadOnly: false,
                              },
                          ]
                        : []

                const createdContainer = yield* docker.containers.create({
                    Image: image,
                    name: containerName,
                    Labels: {
                        ...service.labels,
                        'deployer.managed': 'true',
                        'deployer.managed_by': 'deployment_service',
                        'deployer.managed_reason': 'deployment_execution',
                        'deployer.deployment_id': input.deploymentId,
                        'deployer.service_id': input.serviceId,
                        'deployer.project_id': input.projectId,
                        'deployer.environment': input.environment,
                        'deployer.runtime_runner': 'docker_compose',
                        'deployer.compose.project': input.projectId,
                        'deployer.image_ref': image,
                    },
                    ...(service.command.length > 0
                        ? { Cmd: [...service.command] }
                        : {}),
                    ...(service.args.length > 0 && service.command.length === 0
                        ? { Cmd: [...service.args] }
                        : {}),
                    ...(serviceEnv.length > 0 ? { Env: serviceEnv } : {}),
                    ...(Object.keys(exposedPorts).length > 0
                        ? { ExposedPorts: exposedPorts }
                        : {}),
                    ...(healthcheck === undefined
                        ? {}
                        : { Healthcheck: healthcheck }),
                    HostConfig: {
                        ...dockerHardeningHostConfig(hardening),
                        ...(runtimeProvisioning?.enabled === true
                            ? {
                                  GroupAdd: [
                                      String(runtimeProvisioning.socketGid),
                                  ],
                              }
                            : {}),
                        NetworkMode: input.network,
                        RestartPolicy: {
                            Name:
                                service.deploy.restartCondition === 'none'
                                    ? 'no'
                                    : service.deploy.restartCondition ===
                                        'on-failure'
                                      ? 'on-failure'
                                      : 'unless-stopped',
                            MaximumRetryCount: 0,
                        },
                        ...(Object.keys(portBindings).length > 0
                            ? { PortBindings: portBindings }
                            : {}),
                        ...(binds.length > 0 ? { Binds: binds } : {}),
                        ...(runtimeMounts.length > 0
                            ? { Mounts: runtimeMounts }
                            : {}),
                    },
                    // Aliases must be set when the container joins the network:
                    // connecting an already-attached container later is a no-op,
                    // which left compose siblings unable to resolve each other.
                    ...(input.network !== ''
                        ? {
                              NetworkingConfig: {
                                  EndpointsConfig: {
                                      [input.network]: {
                                          Aliases: [
                                              service.name,
                                              containerName,
                                          ],
                                      },
                                  },
                              },
                          }
                        : {}),
                })
                created.push(createdContainer.id)
                createdNames.push(service.name)
                for (const mount of podConfigMounts) {
                    yield* copyPodConfigFile(
                        createdContainer.id,
                        mount.source,
                        mount.target
                    ).pipe(
                        // A pod config target is usually image-specific (an nginx
                        // conf, a redis conf). A sidecar whose image has no such
                        // parent directory is not the file's consumer; skip it
                        // with a warning instead of failing the whole pod.
                        Effect.catch((error) =>
                            error.reason.includes('Could not find the file')
                                ? Effect.logWarning(
                                      `Local compose: skipped pod config '${mount.target}' for ${service.name}; the image has no such directory`
                                  )
                                : Effect.fail(error)
                        )
                    )
                }
                services.push({
                    serviceName: service.name,
                    containerName,
                    containerId: createdContainer.id,
                })

                // Aliases make the service name resolve between siblings and let
                // the ingress target the primary container by name.
                yield* docker.networks
                    .attachContainer(input.network, createdContainer.id, [
                        service.name,
                        containerName,
                    ])
                    .pipe(Effect.ignore)

                yield* startAndWait(
                    docker,
                    createdContainer.id,
                    healthcheck !== undefined,
                    input.healthGate
                )
            }

            const primary =
                services.find(
                    (service) =>
                        service.serviceName === (input.primaryName ?? 'primary')
                ) ??
                services.find((service) => service.serviceName === 'web') ??
                services[0] ??
                null

            // Blue-green/canary: both stacks serve for the observation window
            // after every new container is healthy. The route already targets the
            // new primary; the old stack drains instead of being cut at once.
            const observationMs =
                input.strategy?.mode === 'blue-green'
                    ? Math.max(0, input.strategy.drainSeconds ?? 10) * 1000
                    : input.strategy?.mode === 'canary'
                      ? Math.max(
                            0,
                            input.strategy.canaryPauseSeconds ??
                                input.strategy.drainSeconds ??
                                15
                        ) * 1000
                      : 0
            if (observationMs > 0) {
                yield* Effect.logInfo(
                    `Local compose strategy '${input.strategy?.mode ?? 'rolling'}': holding the previous stack for ${String(Math.trunc(observationMs / 1000))}s`
                )
                yield* Effect.sleep(observationMs)
            }

            // Replace the previous deployment's containers only once the new stack
            // is healthy. A container already gone counts as replaced.
            const previous = yield* docker.containers.list({
                all: true,
                filters: {
                    label: [
                        `deployer.service_id=${input.serviceId}`,
                        `deployer.environment=${input.environment}`,
                    ],
                },
            })
            for (const row of previous) {
                if (created.includes(row.Id)) continue
                yield* docker.containers.remove(row.Id).pipe(Effect.ignore)
            }

            return { services, primary, createdContainerIds: created }
        } catch (error) {
            for (const id of created) {
                yield* docker.containers.remove(id).pipe(Effect.ignore)
            }
            return yield* Effect.fail(error)
        }
    })
}

export const COMPOSE_MODES = ['auto', 'local', 'swarm'] as const
export type ComposeMode = (typeof COMPOSE_MODES)[number]

/**
 * Whether the compose runner should execute on plain containers. A swarm engine
 * keeps the swarm realizer; anything else (Kiri, a laptop engine) gets this one.
 * `DEPLOYER_COMPOSE_MODE=auto|local|swarm` overrides the detection for tests;
 * an unknown value is a typed refusal naming the allowed values, never a
 * silent fall-through to auto-detection.
 */
export function resolveLocalComposeMode(
    info: Readonly<Record<string, unknown>> | null
): Effect.Effect<boolean, RuntimeInvalid> {
    return Effect.suspend(() => {
        const configured = env('DEPLOYER_COMPOSE_MODE').toLowerCase()
        const mode: ComposeMode =
            configured === 'local' || configured === 'swarm'
                ? configured
                : 'auto'
        if (configured !== '' && configured !== mode) {
            return Effect.fail(
                new RuntimeInvalid({
                    reason: `DEPLOYER_COMPOSE_MODE=${JSON.stringify(configured)} is not a supported compose mode; allowed values are auto, local, swarm`,
                })
            )
        }
        if (mode === 'local') return Effect.succeed(true)
        if (mode === 'swarm') return Effect.succeed(false)
        const swarm = info?.Swarm
        const state =
            typeof swarm === 'object' && swarm !== null
                ? (swarm as { LocalNodeState?: unknown }).LocalNodeState
                : undefined
        return Effect.succeed(state !== 'active')
    })
}

/**
 * Synchronous compatibility wrapper: same validation, throws RuntimeInvalid
 * for unsupported mode values.
 */
export function localComposeMode(
    info: Readonly<Record<string, unknown>> | null
): boolean {
    try {
        return Effect.runSync(resolveLocalComposeMode(info))
    } catch (cause) {
        if (cause instanceof RuntimeInvalid) throw cause
        throw new RuntimeInvalid({
            reason: cause instanceof Error ? cause.message : String(cause),
        })
    }
}
