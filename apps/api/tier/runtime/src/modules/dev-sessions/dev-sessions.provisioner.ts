import { Effect, Layer } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'


import { DevSessionProvisioningFailed } from './dev-sessions.errors'
import {
    DevSessionsService,
    type DevSessionsServiceRequirements,
} from './dev-sessions.service'

import type {
    DevSessionWorkloadProvisionerShape,
    ProvisionDevWorkloadInput,
} from './dev-sessions.ports'
import type { ServiceEnvironmentCapabilityView } from './dev-sessions.types'
import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
} from '../runners/runtime-runner.interface'

/**
 * Production binding for `DevSessionWorkloadProvisionerPort` (D04, lane 2):
 * drives the SAME runner path deployment uses — `DeploymentRuntimeRunner`'s
 * `executeRuntime` (`runtime-runner.interface.ts`), dispatched in production
 * by `RuntimeRunnerRegistry.execute` — with an isolated dev workload.
 *
 * Isolation is encoded in the `RuntimeExecutionInput`, because the runner
 * interface has no `noProductionTraffic` member:
 * - `artifact.containerImage` / `deployment.deploymentContainerImage` carry
 *   the dev `imageTag` the service derived (`<base>-dev-<suffix>`).
 * - `deployment.environment` is the per-session `environmentSuffix`, so the
 *   Docker runner's prior-container cleanup (scoped by the
 *   `deployer.environment` label, docker-runner.helpers.ts) can only ever
 *   match this session's own containers — never a stable environment's.
 * - `deployment.deploymentId` is the `sessionId`, so deployment-scoped
 *   stop/list operations stay inside this session.
 * - `deployment.network.egress.mode` is `'none'`: the Docker runner then
 *   creates only an internal per-service bridge, attaches no service-alias
 *   networking config, and skips the Traefik route entirely
 *   (`routeVerification.applied=false`, action `skipped_no_ingress`).
 * - No `portMappings`, `servicePort`, `replicas` or `deploymentStrategy`:
 *   the workload publishes no host port and runs no canary/blue-green ramp.
 *
 * The provisioner re-checks the runner's answer: a result reporting
 * `routeVerification.applied=true` routed production traffic despite
 * `noProductionTraffic`, so provisioning fails typed instead of claiming an
 * isolated workload. A runner that ignores `egress='none'` therefore cannot
 * silently steal the production route through this binding.
 *
 * What the runner interface does NOT expose, this binding does not invent:
 * - stop/remove: no `stopWorkload` dependency ⇒ a typed failure naming the
 *   missing binding (the service ledgers `stop_workload_failed`).
 * - logs: no `readLogTail` dependency ⇒ `[]`, never fabricated lines.
 * `dockerEngineStopWorkload` / `dockerEngineLogTail` below bind both to the
 * real Docker engine the Docker runner itself talks through
 * (`containers.remove` stops then removes; `logs.read` reads the container).
 */

const reasonOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

function provisioningFailed(reason: string): DevSessionProvisioningFailed {
    return new DevSessionProvisioningFailed({ reason })
}

/** `[a-z0-9-]`, edge dashes trimmed, length-capped — safe for a container name. */
function namePart(value: string, fallback: string, maxLength: number): string {
    const normalized = value
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase()
        .slice(0, maxLength)
    return normalized.length > 0 ? normalized : fallback
}

/**
 * The isolated container name for a dev workload: carries the service and
 * the per-session suffix, so it can never collide with the deployment
 * container name a production release uses.
 */
export function devSessionContainerName(
    input: ProvisionDevWorkloadInput
): string {
    // Separators stripped (a uuid stays compact), unlike the suffix part.
    const service =
        input.serviceId
            .replace(/[^a-zA-Z0-9]+/g, '')
            .toLowerCase()
            .slice(0, 12) || 'service'
    const suffix = namePart(input.environmentSuffix, 'dev', 24)
    return `deployer-dev-${service}-${suffix}`
}

/**
 * The `RuntimeExecutionInput` a dev workload runs through the deployment
 * runner path. Pure and exported so the wiring (and the specs) can pin
 * exactly what "isolated" means here.
 */
export function buildDevSessionRuntimeExecutionInput(
    input: ProvisionDevWorkloadInput
): RuntimeExecutionInput {
    const containerName = devSessionContainerName(input)
    return {
        deployment: {
            deploymentId: input.sessionId,
            serviceId: input.serviceId,
            projectId: input.projectId,
            environment: input.environmentSuffix,
            deploymentContainerName: containerName,
            deploymentContainerImage: input.imageTag,
            healthCheckUrl: null,
            network: {
                egress: {
                    mode: 'none',
                    interfaceName: 'eth0',
                    subnet: null,
                    staticDestinations: [],
                    dnsResolvers: [],
                },
                range: null,
                dnsSuffix: null,
            },
        },
        artifact: {
            containerImage: input.imageTag,
            containerName,
            artifactDigest: null,
            artifactSizeBytes: null,
            buildLogsUrl: null,
        },
        // The workflow's own defaults for a plain container gate
        // (deployment-execution-workflow.service.ts resolveHealthGateConfig).
        healthGateConfig: { maxRetries: 10, retryIntervalMs: 2_000 },
        healthCheck: null,
        executorOptions: {
            environmentVariables: {
                DEPLOYER_DEV_SESSION: 'true',
                DEPLOYER_DEV_SESSION_SUFFIX: input.environmentSuffix,
            },
        },
    }
}

/**
 * Bind a runner's Effect requirements with a layer, producing the
 * already-bound runner (`R = never`) the provisioner port expects. This is
 * the same "provide the services the runner yields" step the deployment
 * host performs for `RuntimeRunnerRegistry.execute`; the module wiring
 * supplies the layer built from the same providers.
 */
export function bindDeploymentRunner<R>(
    runner: DeploymentRuntimeRunner<R>,
    layer: Layer.Layer<R>
): DeploymentRuntimeRunner {
    return {
        runnerType: runner.runnerType,
        ...(runner.capabilities === undefined
            ? {}
            : { capabilities: runner.capabilities }),
        executeRuntime: (input) =>
            runner.executeRuntime(input).pipe(Effect.provide(layer)),
    }
}

export type DevSessionProvisionerDeps = {
    /** The selected, already-bound runner (see `bindDeploymentRunner`). */
    readonly runner: DeploymentRuntimeRunner
    /**
     * Stops and removes a workload by ref. The runner interface exposes no
     * stop, so without this the provisioner's `stopWorkload` fails typed.
     */
    readonly stopWorkload?: (
        workloadRef: string
    ) => Effect.Effect<void, unknown>
    /**
     * Reads real log lines for a workload. Without this the provisioner's
     * `getLogTail` answers `[]` — never invented lines.
     */
    readonly readLogTail?: (
        workloadRef: string
    ) => Effect.Effect<readonly string[], unknown>
}

/**
 * The production `DevSessionWorkloadProvisionerPort` shape over a selected
 * runner. `provision` starts the isolated workload through
 * `runner.executeRuntime` and maps the result to `workloadRef`; every
 * failure is a typed `DevSessionProvisioningFailed` carrying the reason.
 */
export function createRunnerDevSessionProvisioner(
    deps: DevSessionProvisionerDeps
): DevSessionWorkloadProvisionerShape {
    const { runner } = deps
    return {
        provision: (input) =>
            Effect.gen(function* () {
                const noProductionTraffic: unknown = input.noProductionTraffic
                if (noProductionTraffic !== true) {
                    return yield* Effect.fail(
                        provisioningFailed(
                            `Refusing to provision dev workload for service '${input.serviceId}': noProductionTraffic must be true (got ${String(noProductionTraffic)}).`
                        )
                    )
                }
                if (
                    input.imageTag.trim() === '' ||
                    input.environmentSuffix.trim() === ''
                ) {
                    return yield* Effect.fail(
                        provisioningFailed(
                            `Refusing to provision dev workload for service '${input.serviceId}': imageTag and environmentSuffix are required to isolate the workload (got imageTag='${input.imageTag}', environmentSuffix='${input.environmentSuffix}').`
                        )
                    )
                }

                const result = yield* runner
                    .executeRuntime(buildDevSessionRuntimeExecutionInput(input))
                    .pipe(
                        Effect.mapError((error) =>
                            provisioningFailed(
                                `Dev workload provisioning failed via runner '${runner.runnerType}' for service '${input.serviceId}' (image '${input.imageTag}', suffix '${input.environmentSuffix}'): ${reasonOf(error)}`
                            )
                        )
                    )

                const workloadRef =
                    result.containerId.trim() !== ''
                        ? result.containerId
                        : result.containerName
                if (workloadRef.trim() === '') {
                    return yield* Effect.fail(
                        provisioningFailed(
                            `Dev workload provisioning via runner '${runner.runnerType}' for service '${input.serviceId}' returned no container id or name to reference the workload by.`
                        )
                    )
                }

                if (result.routeVerification.applied) {
                    // Best-effort: do not leave a production-routed dev
                    // workload running behind a refusal.
                    if (deps.stopWorkload !== undefined) {
                        yield* deps
                            .stopWorkload(workloadRef)
                            .pipe(Effect.ignore)
                    }
                    return yield* Effect.fail(
                        provisioningFailed(
                            `Dev workload provisioning via runner '${runner.runnerType}' for service '${input.serviceId}' applied a production route (routeVerification.applied=true) despite egress='none' and noProductionTraffic=true; refusing to claim an isolated dev workload for image '${input.imageTag}'.`
                        )
                    )
                }
                return { workloadRef }
            }),
        stopWorkload: (workloadRef) => {
            if (deps.stopWorkload === undefined) {
                return Effect.fail(
                    provisioningFailed(
                        `Cannot stop dev workload '${workloadRef}': no stop binding was supplied and the runner interface exposes no stop/remove path (only executeRuntime). Bind dockerEngineStopWorkload(engine) (containers.remove) when wiring this provisioner.`
                    )
                )
            }
            const stopWorkload = deps.stopWorkload
            return stopWorkload(workloadRef).pipe(
                Effect.mapError((error) =>
                    provisioningFailed(
                        `Failed to stop dev workload '${workloadRef}': ${reasonOf(error)}`
                    )
                )
            )
        },
        getLogTail: (workloadRef) => {
            if (workloadRef === null || deps.readLogTail === undefined) {
                return Effect.succeed([] as readonly string[])
            }
            const readLogTail = deps.readLogTail
            // Advisory only: an unreadable log answers `[]` (the service
            // guards the same way), never fabricated lines.
            return readLogTail(workloadRef).pipe(
                Effect.catch(() => Effect.succeed([] as readonly string[]))
            )
        },
        probeCapability: () => {
            const supported =
                runner.runnerType === 'docker' || runner.runnerType === 'swarm'
            return Effect.succeed(
                supported
                    ? { isolationSupported: true }
                    : {
                          isolationSupported: false,
                          reason: `runner '${runner.runnerType}' has no isolated dev-session provisioner (egress none/no route is implemented by the Docker/Swarm runners only)`,
                      }
            )
        },
    }
}

/**
 * `stopWorkload` bound to the real Docker engine: `containers.remove` stops
 * a running container and then removes it (and counts a missing container
 * as removed), which is exactly the dev-workload teardown.
 */
export function dockerEngineStopWorkload(
    engine: DockerEngineShape
): (workloadRef: string) => Effect.Effect<void, unknown> {
    return (workloadRef) => engine.containers.remove(workloadRef)
}

/**
 * `readLogTail` bound to the real Docker engine log read
 * (`engine.logs.read`, the same engine the Docker runner runs on). Lines
 * are split from the returned text; a trailing newline does not invent a
 * final empty line.
 */
export function dockerEngineLogTail(
    engine: DockerEngineShape,
    tailLines = 200
): (workloadRef: string) => Effect.Effect<readonly string[], unknown> {
    return (workloadRef) =>
        engine.logs
            .read(workloadRef, {
                stdout: true,
                stderr: true,
                tail: tailLines,
            })
            .pipe(
                Effect.map((text) => {
                    const lines = text.split('\n')
                    if (lines[lines.length - 1] === '') lines.pop()
                    return lines
                })
            )
}

/**
 * The deployment-dispatch guard (D04), as the one Effect the primary wires
 * into the execution workflow immediately before runner dispatch:
 *
 * ```ts
 * await this.host.run(assertCanDeployBeforeDispatch(serviceId, environment))
 * ```
 *
 * following that file's `DatabasePreDeploySnapshotService` pattern
 * (deployment-execution-workflow.service.ts). It is exported here, not
 * wired in this pass — see the D04 lane-2 report for why forcing it into
 * the workflow now would break every existing deployment.
 */
export function assertCanDeployBeforeDispatch(
    serviceId: string,
    environment: string
): Effect.Effect<
    ServiceEnvironmentCapabilityView,
    unknown,
    DevSessionsService | DevSessionsServiceRequirements
> {
    return Effect.gen(function* () {
        const devSessions = yield* DevSessionsService
        return yield* devSessions.assertCanDeploy(serviceId, environment)
    })
}
