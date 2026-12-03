/**
 * Kubernetes runtime runner.
 *
 * The runner builds a Deployment + Service with a pure builder, applies both with
 * server-side apply, waits for the rollout's available replicas, and only then
 * deletes the previous release's labeled objects. It does not create a Docker
 * container, so it publishes a URL route target instead of a container name.
 */
import { Context, Duration, Effect } from 'effect'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { resolveContainerImage } from '../base/container-image.guard'
import { assertSingleContainerRunnerSupportsPod } from '../base/pod-guard'
import {
    healthCheckPathOf,
    resolveWorkloadHealthcheck,
} from '../base/service-healthcheck'
import { resolveServicePort } from '../base/service-port'
import {
    sanitizeEnvironmentVariables,
    sanitizeExecutorLabels,
    sanitizeStartupCommand,
} from '../docker/docker-runner.helpers'
import { RunnerEnvPort } from '../runners.ports'

import { KubernetesApiClient } from './kubernetes-api-client'
import { resolveKubernetesClusterConfig } from './kubernetes-cluster-config'
import {
    buildKubernetesManifests,
    kubernetesName,
    kubernetesSafeLabels,
    kubernetesServiceUrl,
    type KubernetesProbe,
} from './kubernetes-manifests'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../runtime-runner.interface'
import type { ServiceHealthCheckConfig } from '../runtime-runner.interface'

const RUNNER_TYPE = 'kubernetes' as const

export type KubernetesRuntimeRunnerRequirements = RunnerEnvPort

type KubernetesDeploymentOptions = {
    readonly namespace?: string | undefined
    readonly deploymentName?: string | undefined
    readonly serviceAccountName?: string | undefined
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

type RolloutSnapshot = {
    readonly desired: number
    readonly updated: number
    readonly available: number
    readonly observedGeneration: number
    readonly generation: number
    readonly progressDeadlineExceeded: boolean
    readonly detail: string
}

function rolloutSnapshot(
    deployment: Record<string, unknown> | null
): RolloutSnapshot {
    const metadata = asRecord(deployment?.metadata)
    const spec = asRecord(deployment?.spec)
    const status = asRecord(deployment?.status)
    const conditions = Array.isArray(status?.conditions)
        ? status.conditions.filter(
              (condition): condition is Record<string, unknown> =>
                  typeof condition === 'object' && condition !== null
          )
        : []
    const progressDeadlineExceeded = conditions.some(
        (condition) =>
            condition.type === 'Progressing' &&
            condition.reason === 'ProgressDeadlineExceeded'
    )
    const desired = numberField(spec, 'replicas')
    const updated = numberField(status, 'updatedReplicas')
    const available = numberField(status, 'availableReplicas')
    const observedGeneration = numberField(status, 'observedGeneration')
    const generation = numberField(metadata, 'generation')
    return {
        desired,
        updated,
        available,
        observedGeneration,
        generation,
        progressDeadlineExceeded,
        detail: `desired=${String(desired)} updated=${String(updated)} available=${String(available)} observedGeneration=${String(observedGeneration)}/${String(generation)}`,
    }
}

function rolloutIsHealthy(snapshot: RolloutSnapshot): boolean {
    return (
        snapshot.observedGeneration >= snapshot.generation &&
        snapshot.updated >= snapshot.desired &&
        snapshot.available >= snapshot.desired
    )
}

/**
 * Translate the saved service health check into a Kubernetes probe.
 *
 * A plain GET maps to `httpGet`. A method/status/body expectation cannot be
 * expressed by `httpGet`, so it reuses the Docker workload probe's shell command
 * as an `exec` probe; a configured `healthCheckCommand` is used verbatim.
 */
function probeFromHealthCheck(
    healthCheck: ServiceHealthCheckConfig | null | undefined,
    port: number
): KubernetesProbe | null {
    if (healthCheck === null || healthCheck === undefined) return null
    const command = healthCheck.command?.trim() ?? ''
    const path = healthCheck.path.trim()
    if (command === '' && path === '') return null
    const timing = {
        periodSeconds: healthCheck.intervalSeconds,
        timeoutSeconds: healthCheck.timeoutSeconds,
        failureThreshold: healthCheck.retries,
    }
    if (command !== '') {
        return {
            port,
            command,
            initialDelaySeconds: healthCheck.startPeriodSeconds,
            ...timing,
        }
    }
    if (
        healthCheck.method !== 'GET' ||
        healthCheck.expectedStatus !== null ||
        healthCheck.expectedText !== null
    ) {
        const workload = resolveWorkloadHealthcheck(healthCheck)
        const shell = workload?.test[1]
        if (shell === undefined) return null
        return {
            port,
            command: shell,
            initialDelaySeconds: healthCheck.startPeriodSeconds,
            ...timing,
        }
    }
    return {
        path,
        port,
        scheme: healthCheck.scheme,
        initialDelaySeconds: healthCheck.startPeriodSeconds,
        ...timing,
    }
}

function envRecord(list: readonly string[]): Record<string, string> {
    const record: Record<string, string> = {}
    for (const entry of list) {
        const separator = entry.indexOf('=')
        if (separator <= 0) continue
        record[entry.slice(0, separator)] = entry.slice(separator + 1)
    }
    return record
}

function deploymentNameOf(item: Record<string, unknown>): string | null {
    const metadata = asRecord(item.metadata)
    return typeof metadata?.name === 'string' ? metadata.name : null
}

export class KubernetesRuntimeRunner extends Context.Service<
    KubernetesRuntimeRunner,
    DeploymentRuntimeRunner<KubernetesRuntimeRunnerRequirements>
>()('runtime/KubernetesRuntimeRunner') {
    static readonly live = class KubernetesRuntimeRunnerImpl implements DeploymentRuntimeRunner<KubernetesRuntimeRunnerRequirements> {
        readonly runnerType = RUNNER_TYPE

        /** Poll the rollout until available replicas reach the desired count or the deadline passes. */
        private waitForRollout(
            client: KubernetesApiClient,
            namespace: string,
            name: string,
            progressDeadlineSeconds: number,
            retryIntervalMs: number
        ): Effect.Effect<Record<string, unknown>, RuntimeInvalid> {
            return Effect.gen(function* () {
                const deadline = Date.now() + progressDeadlineSeconds * 1000
                const interval = Math.max(50, retryIntervalMs)
                for (;;) {
                    const deployment = yield* client.getResource(
                        'deployments',
                        namespace,
                        name
                    )
                    if (deployment === null) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: `Kubernetes Deployment '${namespace}/${name}' disappeared while waiting for its rollout`,
                            })
                        )
                    }
                    const snapshot = rolloutSnapshot(deployment)
                    if (snapshot.progressDeadlineExceeded) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: `Kubernetes Deployment '${namespace}/${name}' exceeded its progress deadline (${snapshot.detail})`,
                            })
                        )
                    }
                    if (rolloutIsHealthy(snapshot)) return deployment
                    if (Date.now() >= deadline) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: `Kubernetes Deployment '${namespace}/${name}' did not become available within ${String(progressDeadlineSeconds)}s (${snapshot.detail})`,
                            })
                        )
                    }
                    yield* Effect.sleep(Duration.millis(interval))
                }
            })
        }

        /** Remove the previous release's labeled objects after the new one is healthy. */
        private deletePreviousRelease(
            client: KubernetesApiClient,
            namespace: string,
            currentName: string,
            labelSelector: string
        ): Effect.Effect<void, RuntimeInvalid> {
            return Effect.gen(function* () {
                for (const kind of ['deployments', 'services'] as const) {
                    const items = yield* client.listResources(
                        kind,
                        namespace,
                        labelSelector
                    )
                    for (const item of items) {
                        const name = deploymentNameOf(item)
                        if (name === null || name === currentName) continue
                        yield* client.deleteResource(kind, namespace, name)
                    }
                }
            })
        }

        executeRuntime(
            input: RuntimeExecutionInput
        ): ReturnType<
            DeploymentRuntimeRunner<KubernetesRuntimeRunnerRequirements>['executeRuntime']
        > {
            return Effect.gen({ self: this }, function* () {
                const env = yield* RunnerEnvPort
                yield* Effect.try({
                    try: () => {
                        assertSingleContainerRunnerSupportsPod(
                            input,
                            RUNNER_TYPE
                        )
                    },
                    catch: (cause) => cause,
                })
                if (
                    input.storageBinding !== null &&
                    input.storageBinding !== undefined
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The kubernetes runner does not implement storage bindings yet; remove the volume or deploy this service with docker_compose',
                        })
                    )
                }
                if (
                    (input.deployment.mounts?.length ?? 0) > 0 ||
                    (input.runtimeRunnerOptions?.mounts?.length ?? 0) > 0
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The kubernetes runner does not implement user-declared mounts yet; remove the mounts or deploy this service with docker_compose',
                        })
                    )
                }

                const options: KubernetesDeploymentOptions =
                    input.runtimeRunnerOptions?.runner === 'kubernetes'
                        ? (input.runtimeRunnerOptions.kubernetes ?? {})
                        : {}
                const image = yield* Effect.try({
                    try: () =>
                        resolveContainerImage(
                            input.artifact,
                            input.deployment,
                            RUNNER_TYPE
                        ),
                    catch: (cause) => cause,
                })
                const port = resolveServicePort(input)
                if (port === null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The kubernetes runner has no service port: save the service port (or a health-check port) so the Service and route target have a target port',
                        })
                    )
                }
                const config = yield* resolveKubernetesClusterConfig({
                    env,
                    namespace: options.namespace ?? null,
                })
                const serviceId = input.deployment.serviceId
                const name = kubernetesName(
                    options.deploymentName ??
                        `deployer-${serviceId.slice(0, 12)}-${input.deployment.environment ?? 'default'}`,
                    `deployer-${serviceId.slice(0, 12)}`
                )
                const replicas = Math.max(
                    0,
                    Math.trunc(
                        input.deployment.replicas ??
                            input.runtimeRunnerOptions?.replicas ??
                            1
                    )
                )
                const startupCommand = yield* Effect.try({
                    try: () =>
                        sanitizeStartupCommand(
                            input.executorOptions?.startupCommand
                        ),
                    catch: (cause) => cause,
                })
                const environment = envRecord(
                    sanitizeEnvironmentVariables(
                        input.executorOptions?.environmentVariables
                    )
                )
                const managedLabels = kubernetesSafeLabels({
                    ...sanitizeExecutorLabels(input.executorOptions?.labels),
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'deployment_service',
                    'deployer.managed_reason': 'deployment_execution',
                    'deployer.deployment_id': input.deployment.deploymentId,
                    'deployer.service_id': serviceId,
                    ...(input.deployment.projectId
                        ? { 'deployer.project_id': input.deployment.projectId }
                        : {}),
                    'deployer.environment':
                        input.deployment.environment ?? 'default',
                    'deployer.runtime_runner': RUNNER_TYPE,
                    'deployer.image_ref': image,
                })
                const probe = probeFromHealthCheck(input.healthCheck, port)
                const progressDeadlineSeconds = Math.max(
                    1,
                    input.deployment.deploymentStrategy
                        ?.progressDeadlineSeconds ?? 900
                )
                const manifests = buildKubernetesManifests({
                    name,
                    namespace: config.namespace,
                    image,
                    replicas,
                    port,
                    labels: managedLabels,
                    env: environment,
                    command: startupCommand === null ? null : ['/bin/sh', '-c'],
                    args: startupCommand === null ? null : [startupCommand],
                    serviceAccountName: options.serviceAccountName ?? null,
                    resources: {
                        cpuShares: input.deployment.cpuShares,
                        memoryLimitBytes: input.deployment.memoryLimitBytes,
                        cpuReservationShares:
                            input.deployment.cpuReservationShares,
                        memoryReservationBytes:
                            input.deployment.memoryReservationBytes,
                    },
                    readinessProbe: probe,
                    livenessProbe:
                        probe === null
                            ? null
                            : {
                                  ...probe,
                                  initialDelaySeconds:
                                      (probe.initialDelaySeconds ?? 0) +
                                      (probe.periodSeconds ?? 10),
                                  failureThreshold: Math.max(
                                      3,
                                      probe.failureThreshold ?? 3
                                  ),
                              },
                    progressDeadlineSeconds,
                })

                const client = new KubernetesApiClient(config)
                yield* client.applyResource(
                    'deployments',
                    config.namespace,
                    manifests.deployment
                )
                yield* client.applyResource(
                    'services',
                    config.namespace,
                    manifests.service
                )
                const rollout = yield* this.waitForRollout(
                    client,
                    config.namespace,
                    name,
                    progressDeadlineSeconds,
                    input.healthGateConfig.retryIntervalMs
                )

                const selectorParts = [
                    'deployer.managed=true',
                    `deployer.service_id=${serviceId}`,
                    `deployer.runtime_runner=${RUNNER_TYPE}`,
                ]
                const environmentLabel = managedLabels['deployer.environment']
                if (environmentLabel !== undefined) {
                    selectorParts.push(
                        `deployer.environment=${environmentLabel}`
                    )
                }
                yield* this.deletePreviousRelease(
                    client,
                    config.namespace,
                    name,
                    selectorParts.join(',')
                )

                const routeUrl = kubernetesServiceUrl({
                    serviceName: name,
                    namespace: config.namespace,
                    port,
                    routeBaseUrl: config.routeBaseUrl,
                })
                const verifiedAt = new Date().toISOString()
                const healthCheckPath = healthCheckPathOf(
                    input.healthCheck,
                    input.deployment.healthCheckUrl
                )
                const uid = asRecord(rollout.metadata)?.uid
                const result: RuntimeExecutionResult = {
                    containerId:
                        typeof uid === 'string' && uid !== ''
                            ? uid
                            : `${config.namespace}/${name}`,
                    containerName: name,
                    containerImage: image,
                    routeTarget: { kind: 'url', url: routeUrl },
                    routeVerification: {
                        applied: true,
                        syncResult: {
                            configId: `${config.namespace}/${name}`,
                            configName: name,
                            action: 'external-url',
                            message: `Route target ${routeUrl} is published through the platform ingress`,
                            syncedAt: verifiedAt,
                        },
                        healthSummary: rolloutSnapshot(rollout),
                        attempts: 1,
                        verifiedAt,
                    },
                    healthGate: {
                        passed: true,
                        mode: 'kubernetes_rollout',
                        containerId:
                            typeof uid === 'string' && uid !== ''
                                ? uid
                                : `${config.namespace}/${name}`,
                        healthCheckUrl: null,
                        healthCheckPath,
                        maxRetries: input.healthGateConfig.maxRetries,
                        retryIntervalMs: input.healthGateConfig.retryIntervalMs,
                        verifiedAt,
                    },
                    managedRuntime: {
                        managedBy: 'deployment_service',
                        managedReason: 'deployment_execution',
                        deploymentId: input.deployment.deploymentId,
                        serviceId,
                        projectId: input.deployment.projectId ?? null,
                        imageRef: image,
                        networkMode: null,
                        labels: managedLabels,
                    },
                }
                return result
            })
        }
    }
}
