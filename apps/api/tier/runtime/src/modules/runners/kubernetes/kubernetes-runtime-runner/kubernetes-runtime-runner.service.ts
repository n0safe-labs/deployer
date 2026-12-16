/**
 * Kubernetes runtime runner.
 *
 * The runner builds a Deployment + Service (plus the optional Ingress/HTTPRoute,
 * PVCs and HPA the configuration asks for) with a pure builder, applies them
 * with server-side apply, waits for the rollout's available replicas, and only
 * then deletes the previous release's labeled objects. It does not create a
 * Docker container, so it publishes a URL route target instead of a container
 * name. PersistentVolumeClaims are NEVER deleted: they are the service's data.
 */
import { createHash } from 'node:crypto'

import { Context, Duration, Effect } from 'effect'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    requireObjectStoreBindingMetadata,
    storageBindingEnvironment,
    storageBindingLabels,
} from '../../../deployment/storage/buckets/storage-binding-env/storage-binding-env'
import { resolveContainerImage } from '../../base/container-image.guard'
import { mountSourceViolation } from '../../base/mount-guard/mount-source.guard'
import { assertSingleContainerRunnerSupportsPod } from '../../base/pod-guard/pod-guard'
import {
    isRuntimeDoorMountTarget,
    isTrustedWorkloadTokenFileMount,
    resolveWorkloadRuntimeProvisioning,
    selectWorkloadTokenFileMount,
    workloadRuntimeEnvironment,
    workloadTokenFileDeliveryViolation,
    type WorkloadRuntimeProvisioning,
} from '../../base/workload-runtime.guard'
import {
    buildWorkloadHardening,
    failedPrecondition,
} from '../../base/workload-hardening'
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

import { KubernetesApiClient } from '../kubernetes-api-client/kubernetes-api-client'
import {
    resolveKubernetesClusterConfig,
    type KubernetesClusterConfig,
    type KubernetesEnvReader,
} from '../kubernetes-cluster-config'
import {
    buildKubernetesManifests,
    kubernetesName,
    kubernetesRouteUrl,
    kubernetesSafeLabels,
    type KubernetesAutoscalingConfig,
    type KubernetesEmptyDirConfig,
    type KubernetesGatewayConfig,
    type KubernetesIngressConfig,
    type KubernetesProbe,
    type KubernetesStorageConfig,
} from '../kubernetes-manifests/kubernetes-manifests'
import {
    KubernetesClusterRegistry,
    type KubernetesClusterRegistryRequirements,
} from '../registry/kubernetes-cluster-registry.service'

import type { DeploymentStorageBinding } from '../../../deployment/storage/base/storage-provider.interface'
import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../../runtime-runner.interface'
import type { ServiceHealthCheckConfig } from '../../runtime-runner.interface'
import type { EnvService } from '@deployer/shared/config/env/env.module'

const RUNNER_TYPE = 'kubernetes' as const
const GIB = 1_073_741_824
const QUANTITY = /^[0-9]+(\.[0-9]+)?(Ki|Mi|Gi|Ti|Pi|Ei|k|M|G|T|P|E)?$/
const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
const DNS_SUBDOMAIN = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/

/** An empty or whitespace-only string means "absent", not an override. */
function trimmedOrUndefined(
    value: string | null | undefined
): string | undefined {
    const next = value?.trim()
    return next === undefined || next === '' ? undefined : next
}

export type KubernetesRuntimeRunnerRequirements =
    | RunnerEnvPort
    | KubernetesClusterRegistry
    | KubernetesClusterRegistryRequirements

/**
 * The runner's view of `runtimeRunnerOptions.kubernetes`. The contract adds
 * `clusterId`/`autoscaling` in a shared schema (see the B05 notes); keeping the
 * extended local type here lets the runner land first without touching the
 * contracts package.
 */
type KubernetesIngressOptions = {
    readonly host?: string | undefined
    readonly className?: string | undefined
    readonly tlsSecretName?: string | undefined
    readonly scheme?: 'http' | 'https' | undefined
}

type KubernetesGatewayOptions = {
    readonly name?: string | undefined
    readonly namespace?: string | undefined
    readonly host?: string | undefined
}

type KubernetesStorageOptions = {
    readonly name: string
    readonly size: string
    readonly storageClassName?: string | undefined
    readonly mountPath: string
}

type KubernetesAutoscalingOptions = {
    readonly minReplicas?: number | undefined
    readonly maxReplicas?: number | undefined
    readonly targetCpuUtilization?: number | undefined
}

type KubernetesDeploymentOptions = {
    readonly namespace?: string | undefined
    readonly deploymentName?: string | undefined
    readonly serviceAccountName?: string | undefined
    readonly clusterId?: string | undefined
    readonly ingress?: KubernetesIngressOptions | undefined
    readonly gateway?: KubernetesGatewayOptions | undefined
    readonly storage?: readonly KubernetesStorageOptions[] | undefined
    readonly storageClass?: string | undefined
    readonly secretRefs?: readonly string[] | undefined
    readonly autoscaling?: KubernetesAutoscalingOptions | undefined
    readonly runtimeDoor?:
        { readonly hostPath?: string | undefined } | undefined
}

type KubernetesVolumePlan = {
    readonly storage: KubernetesStorageConfig[]
    readonly emptyDirs: KubernetesEmptyDirConfig[]
    readonly environment: Record<string, string>
    readonly labels: Record<string, string>
    readonly runtimeTokenHostPath: string | null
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

function urlSurface(
    value: string | null | undefined
): { readonly host: string; readonly scheme: 'http' | 'https' } | null {
    const trimmed = value?.trim() ?? ''
    if (trimmed === '') return null
    try {
        const parsed = new URL(trimmed)
        if (
            parsed.hostname === '' ||
            (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
        ) {
            return null
        }
        return {
            host: parsed.hostname,
            scheme: parsed.protocol === 'https:' ? 'https' : 'http',
        }
    } catch {
        return null
    }
}

function requireIngressHost(value: string, field: string): string {
    const host = value.trim().toLowerCase()
    if (
        host === '' ||
        host.length > 253 ||
        !DNS_SUBDOMAIN.test(host) ||
        host.includes('/') ||
        host.includes(':')
    ) {
        throw new RuntimeInvalid({
            reason: `${field} must be a DNS hostname without a scheme, port or path (got '${value}')`,
        })
    }
    return host
}

function requireVolumeName(value: string): string {
    const name = value.trim()
    if (name === '' || name.length > 63 || !DNS_LABEL.test(name)) {
        throw new RuntimeInvalid({
            reason: `Storage entry '${value}' needs a DNS-1123 volume name (lowercase letters, digits and '-', at most 63 characters)`,
        })
    }
    return name
}

function requireSecretRefs(refs: readonly string[] | undefined): string[] {
    const seen = new Set<string>()
    const names: string[] = []
    for (const raw of refs ?? []) {
        const name = raw.trim()
        if (name === '' || seen.has(name)) continue
        if (name.length > 253 || !DNS_SUBDOMAIN.test(name)) {
            throw new RuntimeInvalid({
                reason: `Secret reference '${name}' is not a valid Kubernetes Secret name; use lowercase letters, digits, '.' and '-'`,
            })
        }
        seen.add(name)
        names.push(name)
    }
    return names
}

function storageSizeOf(binding: DeploymentStorageBinding): string {
    const metadata = binding.metadata
    const declared =
        typeof metadata.size === 'string' ? metadata.size.trim() : ''
    if (declared !== '' && QUANTITY.test(declared)) return declared
    const rawBytes =
        typeof metadata.sizeBytes === 'number'
            ? metadata.sizeBytes
            : typeof metadata.sizeBytes === 'string'
              ? Number(metadata.sizeBytes)
              : Number.NaN
    if (Number.isFinite(rawBytes) && rawBytes > 0) {
        return `${String(Math.max(1, Math.ceil(rawBytes / GIB)))}Gi`
    }
    return '1Gi'
}

function tmpfsVolumeName(source: string, target: string): string {
    const digest = createHash('sha1')
        .update(`${source}:${target}`)
        .digest('hex')
        .slice(0, 10)
    return kubernetesName(`deployer-tmp-${digest}`, 'deployer-tmp')
}

/**
 * Turn the storage binding and the user-declared mounts into PVC-backed
 * storage and memory-backed emptyDirs. A host path cannot be carried by a pod,
 * so a `bind` mount is a named refusal rather than a silent omission.
 */
function planVolumes(
    input: RuntimeExecutionInput,
    config: KubernetesClusterConfig,
    options: KubernetesDeploymentOptions,
    env: EnvService,
    runtimeProvisioning: WorkloadRuntimeProvisioning
): KubernetesVolumePlan {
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
                !isTrustedWorkloadTokenFileMount(mount, tokenMountContext)
        ),
        ...(input.runtimeRunnerOptions?.mounts ?? []),
    ]
    const mountViolation = mountSourceViolation(userMounts)
    if (mountViolation !== null) throw mountViolation
    const storage: KubernetesStorageConfig[] = []
    const emptyDirs: KubernetesEmptyDirConfig[] = []
    const environment: Record<string, string> = {}
    const labels: Record<string, string> = {}
    const storageClass =
        trimmedOrUndefined(options.storageClass) ??
        trimmedOrUndefined(config.storageClass)
    const environmentName = input.deployment.environment ?? 'default'

    const binding = input.storageBinding
    if (binding !== null && binding !== undefined) {
        if (binding.storageType === 's3') {
            // Object storage is delivered as environment/labels, never a mount.
            requireObjectStoreBindingMetadata(binding)
            Object.assign(environment, storageBindingEnvironment(binding))
            Object.assign(labels, storageBindingLabels(binding))
        } else {
            if (!binding.mountPath.startsWith('/')) {
                throw new RuntimeInvalid({
                    reason: `The storage binding must mount at an absolute path (got '${binding.mountPath}')`,
                })
            }
            storage.push({
                name: kubernetesName(
                    `deployer-${input.deployment.serviceId.slice(0, 12)}-${environmentName}`,
                    `deployer-${input.deployment.serviceId.slice(0, 12)}`
                ),
                size: storageSizeOf(binding),
                ...(storageClass === undefined
                    ? {}
                    : { storageClassName: storageClass }),
                mountPath: binding.mountPath,
            })
        }
    }

    const mounts = new Map<
        string,
        NonNullable<RuntimeExecutionInput['deployment']['mounts']>[number]
    >()
    for (const mount of userMounts) {
        mounts.set(`${mount.type}:${mount.source}:${mount.target}`, mount)
    }
    for (const mount of mounts.values()) {
        if (!mount.target.startsWith('/')) {
            throw new RuntimeInvalid({
                reason: `Mount '${mount.source}' targets '${mount.target}', but a Kubernetes volumeMount path must be absolute`,
            })
        }
        if (isRuntimeDoorMountTarget(mount.target)) continue
        if (mount.type === 'bind') {
            throw new RuntimeInvalid({
                reason: `The kubernetes runner cannot bind the host path '${mount.source}' at '${mount.target}': a pod cannot mount a host path declared by the service. Use a 'volume' or 'tmpfs' mount, or deploy with docker_compose.`,
            })
        }
        if (mount.type === 'tmpfs') {
            emptyDirs.push({
                name: tmpfsVolumeName(mount.source, mount.target),
                mountPath: mount.target,
                ...(mount.readOnly === true ? { readOnly: true } : {}),
            })
            continue
        }
        storage.push({
            name: kubernetesName(`deployer-${mount.source}`, 'deployer-volume'),
            size: '1Gi',
            ...(storageClass === undefined
                ? {}
                : { storageClassName: storageClass }),
            mountPath: mount.target,
            ...(mount.readOnly === true ? { readOnly: true } : {}),
        })
    }

    for (const entry of options.storage ?? []) {
        const name = requireVolumeName(entry.name)
        if (!entry.mountPath.startsWith('/')) {
            throw new RuntimeInvalid({
                reason: `Storage entry '${name}' must mount at an absolute path (got '${entry.mountPath}')`,
            })
        }
        if (entry.size.trim() === '' || !QUANTITY.test(entry.size.trim())) {
            throw new RuntimeInvalid({
                reason: `Storage entry '${name}' has an invalid size '${entry.size}'; use a Kubernetes quantity such as 10Gi`,
            })
        }
        const entryClass =
            trimmedOrUndefined(entry.storageClassName) ?? storageClass
        storage.push({
            name,
            size: entry.size.trim(),
            ...(entryClass === undefined
                ? {}
                : { storageClassName: entryClass }),
            mountPath: entry.mountPath,
        })
    }

    const names = new Set<string>()
    for (const entry of [...storage, ...emptyDirs]) {
        if (names.has(entry.name)) {
            throw new RuntimeInvalid({
                reason: `Two Kubernetes volumes are named '${entry.name}'; volume names must be unique inside the pod`,
            })
        }
        names.add(entry.name)
    }
    return {
        storage,
        emptyDirs,
        environment,
        labels,
        runtimeTokenHostPath:
            runtimeProvisioning.enabled && trustedTokenMount !== null
                ? trustedTokenMount.source
                : null,
    }
}

function normalizeAutoscaling(
    options: KubernetesAutoscalingOptions | undefined,
    replicas: number
): KubernetesAutoscalingConfig | null {
    if (options === undefined) return null
    const minReplicas = Math.trunc(options.minReplicas ?? replicas)
    const maxReplicas = Math.trunc(options.maxReplicas ?? replicas)
    if (minReplicas < 0 || maxReplicas < 1 || minReplicas > maxReplicas) {
        throw new RuntimeInvalid({
            reason: `Kubernetes autoscaling bounds ${String(minReplicas)}–${String(maxReplicas)} are invalid; minReplicas must be >= 0, maxReplicas >= 1, and min <= max`,
        })
    }
    const target = options.targetCpuUtilization
    if (
        target !== undefined &&
        (!Number.isFinite(target) || target <= 0 || target > 100)
    ) {
        throw new RuntimeInvalid({
            reason: `The Kubernetes autoscaling CPU target must be between 1 and 100 (got ${String(target)})`,
        })
    }
    if (maxReplicas <= minReplicas) return null
    return {
        minReplicas,
        maxReplicas,
        ...(target === undefined ? {} : { targetCpuUtilization: target }),
    }
}

function ingressFromOptions(
    options: KubernetesDeploymentOptions,
    config: KubernetesClusterConfig
): KubernetesIngressConfig | null {
    const explicitHost = options.ingress?.host?.trim() ?? ''
    const routeSurface = urlSurface(config.routeBaseUrl)
    const derivedHost =
        explicitHost === '' && config.ingressClass
            ? (routeSurface?.host ?? '')
            : explicitHost
    if (derivedHost === '') return null
    const host = requireIngressHost(derivedHost, 'The ingress host')
    const className =
        trimmedOrUndefined(options.ingress?.className) ??
        trimmedOrUndefined(config.ingressClass)
    const tlsSecretName = trimmedOrUndefined(options.ingress?.tlsSecretName)
    return {
        host,
        ...(className === undefined ? {} : { className }),
        ...(tlsSecretName === undefined ? {} : { tlsSecretName }),
        scheme:
            options.ingress?.scheme ??
            (tlsSecretName !== undefined
                ? 'https'
                : (routeSurface?.scheme ?? 'https')),
    }
}

function gatewayFromOptions(
    options: KubernetesDeploymentOptions,
    config: KubernetesClusterConfig
): KubernetesGatewayConfig | null {
    const optionGateway = options.gateway
    const name =
        trimmedOrUndefined(optionGateway?.name) ??
        trimmedOrUndefined(config.gatewayName) ??
        ''
    const namespace =
        trimmedOrUndefined(optionGateway?.namespace) ??
        trimmedOrUndefined(config.gatewayNamespace) ??
        ''
    if (name === '' && namespace === '') return null
    if (name === '' || namespace === '') {
        throw new RuntimeInvalid({
            reason: 'A Gateway parent needs both a name and a namespace',
        })
    }
    const routeSurface = urlSurface(config.routeBaseUrl)
    const host = requireIngressHost(
        optionGateway?.host ?? routeSurface?.host ?? '',
        'The Gateway route host'
    )
    return { name, namespace, host }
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

        /**
         * Remove the previous release's labeled objects after the new one is
         * healthy. PVCs are deliberately absent: deleting one would delete the
         * service's data with it.
         */
        private deletePreviousRelease(
            client: KubernetesApiClient,
            namespace: string,
            currentName: string,
            labelSelector: string
        ): Effect.Effect<void, RuntimeInvalid> {
            return Effect.gen(function* () {
                for (const kind of [
                    'deployments',
                    'services',
                    'ingresses',
                    'httproutes',
                    'horizontalpodautoscalers',
                ] as const) {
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

                const options: KubernetesDeploymentOptions =
                    input.runtimeRunnerOptions?.runner === 'kubernetes'
                        ? (input.runtimeRunnerOptions.kubernetes ?? {})
                        : {}
                const configuredRuntimeHostPath = (
                    options.runtimeDoor?.hostPath ??
                    (env as { get(key: string): string | undefined }).get(
                        'KUBERNETES_RUNTIME_DOOR_HOST_PATH'
                    ) ??
                    ''
                ).trim()
                if (runtimeProvisioning.enabled) {
                    if (
                        configuredRuntimeHostPath === '' ||
                        !configuredRuntimeHostPath.startsWith('/') ||
                        configuredRuntimeHostPath.includes('..') ||
                        /\s/.test(configuredRuntimeHostPath)
                    ) {
                        return yield* Effect.fail(
                            failedPrecondition(
                                `kubernetes runtime socket door is not configured: the kubernetes runner requires an explicit hostPath mounted from the node-local runtime socket volume; apply the deployer-runtime runtime door manifests (DaemonSet/ConfigMap) or Helm chart and set KUBERNETES_RUNTIME_DOOR_HOST_PATH (an absolute host path such as /var/lib/deployer/node-agent/runtime), or disable NODE_AGENT_RUNTIME_ENABLED or deploy with docker_compose`
                            )
                        )
                    }
                }
                const runtimeDoorHostPath =
                    runtimeProvisioning.enabled &&
                    configuredRuntimeHostPath !== ''
                        ? configuredRuntimeHostPath
                        : null
                const trustedTokenMount = selectWorkloadTokenFileMount(
                    input.deployment.mounts,
                    {
                        deploymentId: input.deployment.deploymentId,
                        serviceId: input.deployment.serviceId,
                        env,
                    }
                )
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
                const clusterId = options.clusterId?.trim() ?? ''
                // The shared ApiEnv schema does not declare the Kubernetes routing
                // keys yet; the integration snippet adds them (B05 notes). Until
                // then the cast is the seam: the keys are read at runtime from the
                // same env.
                const envReader = env as unknown as KubernetesEnvReader
                const config = yield* this.resolveClusterConfig(
                    clusterId,
                    options,
                    envReader
                )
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
                const volumePlan = yield* Effect.try({
                    try: () =>
                        planVolumes(
                            input,
                            config,
                            options,
                            env,
                            runtimeProvisioning
                        ),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({
                                  reason: `The Kubernetes storage plan is invalid: ${
                                      cause instanceof Error
                                          ? cause.message
                                          : String(cause)
                                  }`,
                              }),
                })
                const environment = {
                    ...envRecord(
                        sanitizeEnvironmentVariables(
                            yield* Effect.try({
                                try: () =>
                                    workloadRuntimeEnvironment(
                                        runtimeProvisioning,
                                        input.executorOptions
                                            ?.environmentVariables
                                    ),
                                catch: (cause) => cause,
                            })
                        )
                    ),
                    ...volumePlan.environment,
                }
                const managedLabels = kubernetesSafeLabels({
                    ...sanitizeExecutorLabels(input.executorOptions?.labels),
                    ...volumePlan.labels,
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
                const ingress = yield* Effect.try({
                    try: () => ingressFromOptions(options, config),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({ reason: String(cause) }),
                })
                const gateway = yield* Effect.try({
                    try: () => gatewayFromOptions(options, config),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({ reason: String(cause) }),
                })
                const secretRefs = yield* Effect.try({
                    try: () => requireSecretRefs(options.secretRefs),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({ reason: String(cause) }),
                })
                const autoscaling = yield* Effect.try({
                    try: () =>
                        normalizeAutoscaling(options.autoscaling, replicas),
                    catch: (cause) =>
                        cause instanceof RuntimeInvalid
                            ? cause
                            : new RuntimeInvalid({ reason: String(cause) }),
                })
                const probe = probeFromHealthCheck(input.healthCheck, port)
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
                    // K8s hardening still drops caps/root/escalation/read-only
                    // rootfs; tmpfs volumes are opt-in via the builder/chart so
                    // workloads with explicit storage keep their exact mounts.
                    tmpfs: false,
                })
                const manifests = buildKubernetesManifests({
                    name,
                    namespace: config.namespace,
                    image,
                    replicas:
                        autoscaling === null
                            ? replicas
                            : autoscaling.minReplicas,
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
                    ingress,
                    gateway,
                    storage: volumePlan.storage,
                    emptyDirs: volumePlan.emptyDirs,
                    secretRefs,
                    autoscaling,
                    hardening,
                    runtimeTokenHostPath: volumePlan.runtimeTokenHostPath,
                    runtimeDoor:
                        runtimeDoorHostPath === null
                            ? null
                            : {
                                  hostPath: runtimeDoorHostPath,
                                  ...(runtimeProvisioning.enabled
                                      ? {
                                            socketPath:
                                                runtimeProvisioning.socketPath,
                                            tokenPath:
                                                runtimeProvisioning.tokenPath,
                                            uid: runtimeProvisioning.socketUid,
                                            gid: runtimeProvisioning.socketGid,
                                        }
                                      : {}),
                              },
                })

                const client = new KubernetesApiClient(config)
                for (const pvc of manifests.persistentVolumeClaims ?? []) {
                    yield* client.applyResource(
                        'persistentvolumeclaims',
                        config.namespace,
                        pvc
                    )
                }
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
                if (manifests.ingress !== undefined) {
                    yield* client.applyResource(
                        'ingresses',
                        config.namespace,
                        manifests.ingress
                    )
                }
                if (manifests.httpRoute !== undefined) {
                    yield* client.applyResource(
                        'httproutes',
                        config.namespace,
                        manifests.httpRoute
                    )
                }
                if (manifests.horizontalPodAutoscaler !== undefined) {
                    yield* client.applyResource(
                        'horizontalpodautoscalers',
                        config.namespace,
                        manifests.horizontalPodAutoscaler
                    )
                }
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

                const routeSurface =
                    gateway !== null
                        ? {
                              host: gateway.host,
                              scheme: urlSurface(config.routeBaseUrl)?.scheme,
                          }
                        : ingress
                const route = kubernetesRouteUrl({
                    serviceName: name,
                    namespace: config.namespace,
                    port,
                    ingress:
                        routeSurface === null
                            ? null
                            : {
                                  host: routeSurface.host,
                                  ...(routeSurface.scheme === undefined
                                      ? {}
                                      : { scheme: routeSurface.scheme }),
                              },
                    routeBaseUrl: config.routeBaseUrl,
                })
                const routeMessage =
                    route.reachability === 'public'
                        ? `Route target ${route.url} is published through ${gateway !== null ? 'the configured Gateway' : ingress !== null ? 'the configured Ingress' : 'KUBERNETES_ROUTE_BASE_URL'}`
                        : `Route target ${route.url} is cluster-local: it is not reachable from the platform ingress until an ingress host or KUBERNETES_ROUTE_BASE_URL is configured`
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
                    routeTarget: { kind: 'url', url: route.url },
                    routeVerification: {
                        applied: true,
                        syncResult: {
                            configId: `${config.namespace}/${name}`,
                            configName: name,
                            action: 'external-url',
                            message: routeMessage,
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

        /**
         * A registry row (when `clusterId` is set) is the connection; the env is
         * the degraded single-cluster BYO path when it is absent. A per-run
         * namespace still wins over the cluster's default namespace.
         */
        private resolveClusterConfig(
            clusterId: string,
            options: KubernetesDeploymentOptions,
            env: KubernetesEnvReader
        ): Effect.Effect<
            KubernetesClusterConfig,
            RuntimeInvalid | RuntimeNotFound,
            KubernetesRuntimeRunnerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                if (clusterId === '') {
                    return yield* resolveKubernetesClusterConfig({
                        env,
                        namespace: options.namespace ?? null,
                    })
                }
                const registry = yield* KubernetesClusterRegistry
                const resolved = yield* registry.resolve(clusterId)
                const namespace = options.namespace?.trim()
                return namespace === undefined || namespace === ''
                    ? resolved
                    : { ...resolved, namespace }
            })
        }
    }
}
