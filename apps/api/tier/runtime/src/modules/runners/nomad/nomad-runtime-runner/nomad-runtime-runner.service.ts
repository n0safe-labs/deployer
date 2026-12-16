/**
 * Nomad runtime runner.
 *
 * Submits one service job built by the pure builder, watches its deployment (or
 * allocations) until healthy, then returns the address Traefik can dial. Nomad
 * replaces a job in place, so there is no previous-release resource to delete.
 */
import { Context, Duration, Effect } from 'effect'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { resolveContainerImage } from '../../base/container-image.guard'
import { assertSingleContainerRunnerSupportsPod } from '../../base/pod-guard/pod-guard'
import {
    isTrustedWorkloadTokenFileMount,
    resolveWorkloadRuntimeProvisioning,
    selectWorkloadTokenFileMount,
    WORKLOAD_TOKEN_MOUNT_DIR,
    workloadRuntimeEnvironment,
    workloadTokenFileDeliveryViolation,
} from '../../base/workload-runtime.guard'
import {
    buildWorkloadHardening,
    failedPrecondition,
} from '../../base/workload-hardening'
import { NODE_AGENT_RUNTIME_DIR } from '../../node-agent-runtime.consts'
import {
    healthCheckPathOf,
    resolveWorkloadHealthcheck,
} from '../../base/service-healthcheck/service-healthcheck'
import { resolveServicePort } from '../../base/service-port/service-port'
import {
    sanitizeEnvironmentVariables,
    sanitizeExecutorLabels,
    sanitizeStartupCommand,
} from '../../docker/docker-runner.helpers'
import { RunnerEnvPort } from '../../runners.ports'

import { NomadApiClient } from '../nomad-api-client/nomad-api-client'
import { resolveNomadClusterConfig } from '../nomad-cluster-config'
import {
    buildNomadJob,
    nomadJobName,
    nomadRouteUrl,
    type NomadHealthCheck,
} from '../nomad-job/nomad-job'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../../runtime-runner.interface'
import type { ServiceHealthCheckConfig } from '../../runtime-runner.interface'

const RUNNER_TYPE = 'nomad' as const

export type NomadRuntimeRunnerRequirements = RunnerEnvPort

type NomadDeploymentOptions = {
    readonly jobName?: string | undefined
    readonly datacenter?: string | undefined
    readonly nomadNamespace?: string | undefined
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

function countOf(value: unknown): number {
    if (Array.isArray(value)) return value.length
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

type NomadDeploymentProgress = {
    readonly status: string
    readonly healthy: number
    readonly desired: number
    readonly description: string
}

function deploymentProgress(
    deployment: Record<string, unknown>
): NomadDeploymentProgress {
    const taskGroups = asRecord(deployment.TaskGroups) ?? {}
    let desired = 0
    let healthy = 0
    for (const group of Object.values(taskGroups)) {
        const record = asRecord(group)
        desired += numberField(record, 'DesiredTotal')
        healthy += countOf(record?.HealthyAllocations)
    }
    return {
        status: typeof deployment.Status === 'string' ? deployment.Status : '',
        healthy,
        desired,
        description:
            typeof deployment.StatusDescription === 'string'
                ? deployment.StatusDescription
                : '',
    }
}

function isRunningAllocation(allocation: Record<string, unknown>): boolean {
    return allocation.ClientStatus === 'running'
}

function portFromEntries(entries: unknown): number | null {
    if (!Array.isArray(entries)) return null
    for (const entry of entries) {
        const record = asRecord(entry)
        const label = record?.Label ?? record?.Name
        if (label !== 'http') continue
        const value = record?.Value
        if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
            return value
        }
    }
    return null
}

function networksPort(networks: unknown): number | null {
    if (!Array.isArray(networks)) return null
    for (const network of networks) {
        const record = asRecord(network)
        const port =
            portFromEntries(record?.DynamicPorts) ??
            portFromEntries(record?.ReservedPorts)
        if (port !== null) return port
    }
    return null
}

/** The host port Nomad mapped the `http` container port to. */
function allocationHostPort(
    allocation: Record<string, unknown>
): number | null {
    const shared = asRecord(asRecord(allocation.AllocatedResources)?.Shared)
    const fromShared =
        portFromEntries(shared?.Ports) ?? networksPort(shared?.Networks)
    if (fromShared !== null) return fromShared
    const resources = asRecord(allocation.Resources)
    return networksPort(resources?.Networks)
}

function nodeAddress(node: Record<string, unknown> | null): string | null {
    if (node === null) return null
    if (typeof node.Address === 'string' && node.Address.trim() !== '') {
        return node.Address.trim()
    }
    const attributes = asRecord(node.Attributes)
    for (const key of [
        'unique.network.ip-address',
        'unique.advertise.ip',
        'unique.default.ip',
    ]) {
        const value = attributes?.[key]
        if (typeof value === 'string' && value.trim() !== '') {
            return value.trim()
        }
    }
    return null
}

/**
 * Translate the saved health check into a Nomad check. A plain GET maps to a
 * native HTTP check; method/status/body expectations reuse the Docker workload
 * probe's shell command as a script check.
 */
function nomadHealthCheck(
    healthCheck: ServiceHealthCheckConfig | null | undefined,
    port: number
): NomadHealthCheck | null {
    if (healthCheck === null || healthCheck === undefined) return null
    const command = healthCheck.command?.trim() ?? ''
    const path = healthCheck.path.trim()
    if (command === '' && path === '') return null
    const expectationsNeedShell =
        command === '' &&
        (healthCheck.method !== 'GET' ||
            healthCheck.expectedStatus !== null ||
            healthCheck.expectedText !== null)
    const shell = expectationsNeedShell
        ? (resolveWorkloadHealthcheck(healthCheck)?.test[1] ?? null)
        : null
    return {
        path: path === '' ? '/' : path,
        port,
        scheme: healthCheck.scheme,
        intervalSeconds: healthCheck.intervalSeconds,
        timeoutSeconds: healthCheck.timeoutSeconds,
        retries: healthCheck.retries,
        startPeriodSeconds: healthCheck.startPeriodSeconds,
        command: command !== '' ? command : shell,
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

export class NomadRuntimeRunner extends Context.Service<
    NomadRuntimeRunner,
    DeploymentRuntimeRunner<NomadRuntimeRunnerRequirements>
>()('runtime/NomadRuntimeRunner') {
    static readonly live = class NomadRuntimeRunnerImpl implements DeploymentRuntimeRunner<NomadRuntimeRunnerRequirements> {
        readonly runnerType = RUNNER_TYPE

        /**
         * Wait for the job's deployment to report healthy; when Nomad exposes no
         * deployment (older versions, task-state updates), count running
         * allocations instead.
         */
        private waitForHealth(
            client: NomadApiClient,
            jobId: string,
            replicas: number,
            progressDeadlineSeconds: number,
            retryIntervalMs: number
        ): Effect.Effect<Record<string, unknown>, RuntimeInvalid> {
            return Effect.gen(function* () {
                const deadline = Date.now() + progressDeadlineSeconds * 1000
                const interval = Math.max(50, retryIntervalMs)
                let lastDetail = 'no deployment yet'
                for (;;) {
                    const deployment = yield* client.getJobDeployment(jobId)
                    if (deployment !== null) {
                        const progress = deploymentProgress(deployment)
                        lastDetail = `status=${progress.status} healthy=${String(progress.healthy)}/${String(progress.desired)}${progress.description === '' ? '' : ` (${progress.description})`}`
                        if (
                            progress.status === 'failed' ||
                            progress.status === 'cancelled'
                        ) {
                            return yield* Effect.fail(
                                new RuntimeInvalid({
                                    reason: `Nomad deployment for job '${jobId}' ${progress.status}: ${progress.description || 'no description'}`,
                                })
                            )
                        }
                        if (
                            progress.status === 'successful' ||
                            (progress.desired > 0 &&
                                progress.healthy >= progress.desired)
                        ) {
                            return deployment
                        }
                    }

                    const allocations = yield* client.listJobAllocations(jobId)
                    const running = allocations.filter(isRunningAllocation)
                    if (
                        deployment === null &&
                        replicas > 0 &&
                        running.length >= replicas
                    ) {
                        return { Status: 'running', Allocations: running }
                    }
                    if (replicas === 0) {
                        return { Status: 'running', Allocations: [] }
                    }

                    if (Date.now() >= deadline) {
                        const job = yield* client.getJob(jobId)
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: `Nomad job '${jobId}' did not become healthy within ${String(progressDeadlineSeconds)}s (${lastDetail}; running allocations=${String(running.length)}; job status=${typeof job?.Status === 'string' ? job.Status : 'unknown'})`,
                            })
                        )
                    }
                    yield* Effect.sleep(Duration.millis(interval))
                }
            })
        }

        private resolveRouteUrl(
            client: NomadApiClient,
            jobId: string,
            routeBaseUrl: string | null
        ): Effect.Effect<string, RuntimeInvalid> {
            return Effect.gen(function* () {
                if (routeBaseUrl !== null) return routeBaseUrl
                const allocations = yield* client.listJobAllocations(jobId)
                const allocation = allocations.find(isRunningAllocation)
                if (allocation === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Nomad job '${jobId}' has no running allocation to derive a route URL from; set NOMAD_ROUTE_BASE_URL to an ingress URL`,
                        })
                    )
                }
                const port = allocationHostPort(allocation)
                const allocationId =
                    typeof allocation.ID === 'string'
                        ? allocation.ID
                        : 'unknown'
                if (port === null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Nomad allocation '${allocationId}' has no mapped 'http' host port; set NOMAD_ROUTE_BASE_URL to an ingress URL`,
                        })
                    )
                }
                let host =
                    typeof allocation.NodeName === 'string' &&
                    allocation.NodeName.trim() !== ''
                        ? allocation.NodeName.trim()
                        : null
                const nodeId =
                    typeof allocation.NodeID === 'string'
                        ? allocation.NodeID
                        : ''
                if (nodeId !== '') {
                    const node = yield* client.getNode(nodeId)
                    host = nodeAddress(node) ?? host
                }
                if (host === null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Nomad allocation '${allocationId}' has no node address; set NOMAD_ROUTE_BASE_URL to an ingress URL`,
                        })
                    )
                }
                return nomadRouteUrl({ routeBaseUrl: null, host, port })
            })
        }

        executeRuntime(
            input: RuntimeExecutionInput
        ): ReturnType<
            DeploymentRuntimeRunner<NomadRuntimeRunnerRequirements>['executeRuntime']
        > {
            return Effect.gen({ self: this }, function* () {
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
                const envReader = env as {
                    get(key: string): string | undefined
                }
                const configuredRuntimeHostVolume = runtimeProvisioning.enabled
                    ? (
                          envReader.get('NOMAD_RUNTIME_HOST_VOLUME') ??
                          envReader.get('NOMAD_HOST_VOLUME') ??
                          ''
                      ).trim()
                    : ''
                if (runtimeProvisioning.enabled) {
                    if (
                        configuredRuntimeHostVolume === '' ||
                        !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(
                            configuredRuntimeHostVolume
                        )
                    ) {
                        return yield* Effect.fail(
                            failedPrecondition(
                                `nomad host volume for the workload runtime socket door is not configured: register a host_volume (for example host_volume "deployer-runtime" { path = "/var/lib/deployer/node-agent/runtime" }) on every Nomad client and set NOMAD_RUNTIME_HOST_VOLUME=deployer-runtime, or disable NODE_AGENT_RUNTIME_ENABLED or deploy with docker_compose`
                            )
                        )
                    }
                }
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
                            reason: 'The nomad runner does not implement storage bindings yet; remove the volume or deploy this service with docker_compose',
                        })
                    )
                }
                const tokenMountContext = {
                    deploymentId: input.deployment.deploymentId,
                    serviceId: input.deployment.serviceId,
                    env,
                }
                const trustedTokenMount = selectWorkloadTokenFileMount(
                    input.deployment.mounts,
                    tokenMountContext
                )
                const userMounts = [
                    ...(input.deployment.mounts ?? []).filter(
                        (mount) =>
                            !isTrustedWorkloadTokenFileMount(
                                mount,
                                tokenMountContext
                            )
                    ),
                    ...(input.runtimeRunnerOptions?.mounts ?? []),
                ]
                if (userMounts.length > 0) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'The nomad runner does not implement user-declared mounts yet; remove the mounts or deploy this service with docker_compose',
                        })
                    )
                }
                const tokenFileMount = runtimeProvisioning.enabled
                    ? trustedTokenMount
                    : null
                const tokenDeliveryViolation =
                    workloadTokenFileDeliveryViolation({
                        provisioning: runtimeProvisioning,
                        environmentVariables:
                            input.executorOptions?.environmentVariables,
                        tokenMount: tokenFileMount,
                        deploymentId: input.deployment.deploymentId,
                        serviceId: input.deployment.serviceId,
                    })
                if (tokenDeliveryViolation !== null) {
                    return yield* Effect.fail(tokenDeliveryViolation)
                }

                const options: NomadDeploymentOptions =
                    input.runtimeRunnerOptions?.runner === 'nomad'
                        ? (input.runtimeRunnerOptions.nomad ?? {})
                        : {}
                const config = yield* resolveNomadClusterConfig({
                    env,
                    namespace: options.nomadNamespace ?? null,
                    datacenter: options.datacenter ?? null,
                })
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
                            reason: 'The nomad runner has no service port: save the service port (or a health-check port) so the service registration and route target have a port',
                        })
                    )
                }
                const serviceId = input.deployment.serviceId
                const jobId = nomadJobName(
                    options.jobName ??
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
                        yield* Effect.try({
                            try: () =>
                                workloadRuntimeEnvironment(
                                    runtimeProvisioning,
                                    input.executorOptions?.environmentVariables
                                ),
                            catch: (cause) => cause,
                        })
                    )
                )
                const labels = {
                    ...sanitizeExecutorLabels(input.executorOptions?.labels),
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'deployment_service',
                    'deployer.managed_reason': 'deployment_execution',
                    'deployer.deployment_id': input.deployment.deploymentId,
                    'deployer.service_id': serviceId,
                    ...(input.deployment.projectId
                        ? { 'deployer.project_id': input.deployment.projectId }
                        : {}),
                    ...(input.deployment.environment
                        ? {
                              'deployer.environment':
                                  input.deployment.environment,
                          }
                        : {}),
                    'deployer.runtime_runner': RUNNER_TYPE,
                    'deployer.image_ref': image,
                }
                const progressDeadlineSeconds = Math.max(
                    1,
                    input.deployment.deploymentStrategy
                        ?.progressDeadlineSeconds ?? 900
                )
                const hardening = buildWorkloadHardening({
                    ...(runtimeProvisioning.enabled
                        ? {
                              uid: runtimeProvisioning.socketUid,
                              gid: runtimeProvisioning.socketGid,
                          }
                        : {}),
                    ...(typeof input.deployment.memoryLimitBytes === 'number' &&
                    input.deployment.memoryLimitBytes > 0
                        ? {
                              memoryLimitBytes:
                                  input.deployment.memoryLimitBytes,
                          }
                        : {}),
                    ...(typeof input.deployment.cpuShares === 'number' &&
                    input.deployment.cpuShares > 0
                        ? {
                              nanoCpus: Math.trunc(
                                  input.deployment.cpuShares * 1_000_000_000
                              ),
                          }
                        : {}),
                    tmpfs: false,
                })
                const spec = buildNomadJob({
                    jobName: jobId,
                    hardening,
                    runtimeVolume: runtimeProvisioning.enabled
                        ? {
                              name: configuredRuntimeHostVolume,
                              mountPath: NODE_AGENT_RUNTIME_DIR,
                          }
                        : null,
                    runtimeTokenMount:
                        tokenFileMount === null
                            ? null
                            : {
                                  source: tokenFileMount.source,
                                  target: WORKLOAD_TOKEN_MOUNT_DIR,
                              },
                    namespace: config.namespace,
                    datacenters: [config.datacenter],
                    image,
                    replicas,
                    port,
                    labels,
                    env: environment,
                    command:
                        startupCommand === null
                            ? null
                            : ['/bin/sh', '-c', startupCommand],
                    healthCheck: nomadHealthCheck(input.healthCheck, port),
                    resources: {
                        cpuShares: input.deployment.cpuShares,
                        memoryLimitBytes: input.deployment.memoryLimitBytes,
                        cpuReservationShares:
                            input.deployment.cpuReservationShares,
                        memoryReservationBytes:
                            input.deployment.memoryReservationBytes,
                    },
                    restartPolicy: input.deployment.restartPolicy,
                    restartMaxAttempts:
                        input.deployment.restartMaxAttempts ?? null,
                    restartDelaySeconds:
                        input.deployment.restartDelaySeconds ?? null,
                    stopGraceSeconds: input.deployment.stopGraceSeconds ?? null,
                    updateParallelism:
                        input.deployment.updateParallelism ?? null,
                    updateFailureAction: input.deployment.updateFailureAction,
                    progressDeadlineSeconds,
                })

                const client = new NomadApiClient(config)
                yield* client.submitJob(spec.job)
                const deployment = yield* this.waitForHealth(
                    client,
                    spec.jobId,
                    replicas,
                    progressDeadlineSeconds,
                    input.healthGateConfig.retryIntervalMs
                )
                const routeUrl = yield* this.resolveRouteUrl(
                    client,
                    spec.jobId,
                    config.routeBaseUrl
                )
                const allocations = yield* client.listJobAllocations(spec.jobId)
                const allocation = allocations.find(isRunningAllocation)
                const allocationId =
                    typeof allocation?.ID === 'string' ? allocation.ID : null
                const verifiedAt = new Date().toISOString()
                const healthCheckPath = healthCheckPathOf(
                    input.healthCheck,
                    input.deployment.healthCheckUrl
                )
                const result: RuntimeExecutionResult = {
                    containerId: allocationId ?? spec.jobId,
                    containerName: spec.serviceName,
                    containerImage: image,
                    routeTarget: { kind: 'url', url: routeUrl },
                    routeVerification: {
                        applied: true,
                        syncResult: {
                            configId: spec.jobId,
                            configName: spec.serviceName,
                            action: 'external-url',
                            message: `Route target ${routeUrl} is published through the platform ingress`,
                            syncedAt: verifiedAt,
                        },
                        healthSummary: deploymentProgress(deployment),
                        attempts: 1,
                        verifiedAt,
                    },
                    healthGate: {
                        passed: true,
                        mode: 'nomad_allocation',
                        containerId: allocationId ?? spec.jobId,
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
                        labels,
                    },
                }
                return result
            })
        }
    }
}
