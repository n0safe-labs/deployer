/**
 * Deployment lifecycle bridge to the runtime-door provisioning service.
 *
 * The Kubernetes/Nomad runners already apply the primary workload with their
 * own manifests and labels. This bridge therefore deploys the provisioning
 * service in policy mode (`includeWorkload: false`): NetworkPolicy and
 * PodDisruptionBudget are applied and tracked, their pod selectors match the
 * runner's workload selector, and the runtime-door DaemonSet/ConfigMap (or the
 * persisted Nomad host-volume refusal) is provisioned separately. No duplicate
 * Deployment/Service/Job is ever created.
 */
import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    runtimeRunnerOptionsSchema,
    type RuntimeRunnerOptions,
} from '@deployer/contracts-entities'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { resolveWorkloadRuntimeProvisioning } from '../../../runners/base/workload-runtime.guard'
import { kubernetesName } from '../../../runners/kubernetes/kubernetes-manifests/kubernetes-manifests'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    RuntimeDoorProvisioningService,
    type DeploymentProvisioningResult,
    type RuntimeDoorProvisioningResult,
    type RuntimeDoorProvisioningServiceRequirements,
} from './runtime-door-provisioning.service'

import type {
    RuntimeDeploymentSpec,
    RuntimeDoorScope,
} from './runtime-door.rules'
import type { RuntimeWorkloadNetworkSettings } from '../../../runners/runtime-runner.interface'

export type DeploymentRuntimeDoorProvider = 'kubernetes' | 'nomad'

export type DeploymentRuntimeDoorTarget = {
    readonly provider: DeploymentRuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
}

export type DeploymentRuntimeDoorApplyOutcome = {
    readonly target: DeploymentRuntimeDoorTarget
    readonly runtimeTransportEnabled: boolean
    readonly apply: DeploymentProvisioningResult
    readonly reconcile: DeploymentProvisioningResult
    readonly runtimeDoorProvision: RuntimeDoorProvisioningResult | null
    readonly runtimeDoorReconcile: RuntimeDoorProvisioningResult | null
}

function trimmed(value: string | null | undefined): string | undefined {
    const normalized = value?.trim() ?? ''
    return normalized === '' ? undefined : normalized
}

function asRuntimeInvalid(error: unknown, fallback: string): RuntimeInvalid {
    if (error instanceof RuntimeInvalid) return error
    return new RuntimeInvalid({
        reason:
            error instanceof Error && error.message !== ''
                ? error.message
                : fallback,
    })
}

/**
 * Resolve the provisioning target from the runner kind/options, or from a
 * persisted release manifest for reconcile/delete paths. Every other runner
 * (docker, swarm, compose, buildpacks, static) returns null and is untouched.
 */
export function resolveDeploymentRuntimeDoorTarget(input: {
    readonly runnerKind?: string | null
    readonly runtimeRunnerOptions?: RuntimeRunnerOptions | null
    readonly releaseManifest?: Record<string, unknown> | null
}): DeploymentRuntimeDoorTarget | null {
    let runnerKind = trimmed(input.runnerKind) ?? ''
    let options = input.runtimeRunnerOptions ?? null
    const manifest = input.releaseManifest
    if (manifest !== null && manifest !== undefined && isRecord(manifest)) {
        const plan = isRecord(manifest.plan) ? manifest.plan : null
        if (runnerKind === '' && typeof plan?.runner === 'string') {
            runnerKind = plan.runner.trim()
        }
        if (options === null && plan !== null) {
            const parsed = runtimeRunnerOptionsSchema.safeParse(
                plan.runtimeRunnerOptions
            )
            if (parsed.success) options = parsed.data
        }
    }
    if (runnerKind === '' && options !== null) runnerKind = options.runner
    if (runnerKind === 'kubernetes') {
        const kubernetes =
            options?.runner === 'kubernetes' ? options.kubernetes : undefined
        return {
            provider: 'kubernetes',
            clusterId: trimmed(kubernetes?.clusterId),
            namespace: trimmed(kubernetes?.namespace),
        }
    }
    if (runnerKind === 'nomad') {
        const nomad = options?.runner === 'nomad' ? options.nomad : undefined
        return {
            provider: 'nomad',
            namespace: trimmed(nomad?.nomadNamespace),
            datacenter: trimmed(nomad?.datacenter),
        }
    }
    return null
}

/** Pod selector the Kubernetes runner writes on its Deployment pods. */
export function buildDeploymentRuntimeDoorSelector(input: {
    readonly serviceId: string
    readonly environment?: string | null
    readonly deploymentName?: string | null
}): Record<string, string> {
    const fallback = `deployer-${input.serviceId.slice(0, 12)}`
    const name = kubernetesName(
        trimmed(input.deploymentName) ??
            `${fallback}-${trimmed(input.environment) ?? 'default'}`,
        fallback
    )
    return {
        'app.kubernetes.io/name': name,
        'app.kubernetes.io/instance': name,
    }
}

export function buildDeploymentRuntimeDoorSpec(input: {
    readonly image: string
    readonly replicas: number
    readonly servicePort?: number | null
    readonly network?: RuntimeWorkloadNetworkSettings | null
}): RuntimeDeploymentSpec {
    const image = input.image.trim()
    if (image === '') {
        throw new RuntimeInvalid({
            reason: 'Runtime-door provisioning requires the deployment image',
        })
    }
    const replicas =
        Number.isFinite(input.replicas) && input.replicas >= 0
            ? Math.trunc(input.replicas)
            : 1
    const port =
        typeof input.servicePort === 'number' &&
        Number.isInteger(input.servicePort) &&
        input.servicePort >= 1 &&
        input.servicePort <= 65535
            ? input.servicePort
            : 80
    const egress = input.network?.egress
    return {
        image,
        replicas,
        ports: [{ containerPort: port, protocol: 'TCP' }],
        service: false,
        placementJob: false,
        podDisruptionBudget: true,
        networkPolicy: egress
            ? {
                  egress: {
                      mode: egress.mode,
                      staticDestinations: [...egress.staticDestinations],
                      dnsResolvers: [...egress.dnsResolvers],
                  },
              }
            : { egress: { mode: 'platform' } },
    }
}

function buildScope(input: {
    readonly organizationId?: string | null
    readonly projectId?: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
}): RuntimeDoorScope {
    const organizationId = trimmed(input.organizationId)
    if (organizationId === undefined) {
        throw new RuntimeInvalid({
            reason: `Deployment '${input.deploymentId}' has no organizationId; refusing runtime-door provisioning without tenant scope`,
        })
    }
    const serviceId = trimmed(input.serviceId)
    const deploymentId = trimmed(input.deploymentId)
    const environment = trimmed(input.environment)
    if (
        serviceId === undefined ||
        deploymentId === undefined ||
        environment === undefined
    ) {
        throw new RuntimeInvalid({
            reason: 'Runtime-door provisioning requires serviceId, deploymentId and environment',
        })
    }
    return {
        organizationId,
        projectId: trimmed(input.projectId) ?? null,
        serviceId,
        deploymentId,
        environment,
        workloadId: `${serviceId}:${environment}`,
    }
}

function placementOf(target: DeploymentRuntimeDoorTarget): {
    readonly clusterId?: string
    readonly namespace?: string
    readonly datacenter?: string
} {
    return {
        ...(target.clusterId === undefined
            ? {}
            : { clusterId: target.clusterId }),
        ...(target.namespace === undefined
            ? {}
            : { namespace: target.namespace }),
        ...(target.datacenter === undefined
            ? {}
            : { datacenter: target.datacenter }),
    }
}

function runtimeDoorPlacementOf(target: DeploymentRuntimeDoorTarget): {
    readonly clusterId?: string
    readonly namespace?: string
} {
    return {
        ...(target.clusterId === undefined
            ? {}
            : { clusterId: target.clusterId }),
        ...(target.namespace === undefined
            ? {}
            : { namespace: target.namespace }),
    }
}

function expectedNomadHostVolumeRefusal(
    provider: DeploymentRuntimeDoorProvider,
    result: RuntimeDoorProvisioningResult
): boolean {
    return (
        provider === 'nomad' &&
        !result.ok &&
        result.refusalCode === 'nomad_host_volume_unavailable'
    )
}

function refusalError(
    operation: string,
    provider: DeploymentRuntimeDoorProvider,
    result: {
        readonly refusalCode: string | null
        readonly dependency: string | null
        readonly manualPath: string | null
        readonly reason: string | null
    }
): RuntimeInvalid {
    const fields = [
        `code=${result.refusalCode ?? 'refused'}`,
        result.dependency === null ? null : `dependency=${result.dependency}`,
        result.manualPath === null ? null : `manualPath=${result.manualPath}`,
        result.reason === null ? null : `reason=${result.reason}`,
    ].filter((entry): entry is string => entry !== null)
    return new RuntimeInvalid({
        reason: `Runtime-door ${operation} for ${provider} did not succeed (${fields.join('; ')})`,
    })
}

/**
 * Provision/reconcile deployment runtime-door resources. Fails the Effect when
 * the persisted provisioning result is not ok; the Nomad host-volume refusal
 * is an API limitation persisted for the operator (the runner separately
 * enforces NOMAD_RUNTIME_HOST_VOLUME when transport is enabled).
 */
export function applyDeploymentRuntimeDoor(input: {
    readonly target: DeploymentRuntimeDoorTarget
    readonly organizationId?: string | null
    readonly projectId?: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly actorId?: string | null
    readonly image: string
    readonly replicas: number
    readonly servicePort?: number | null
    readonly network?: RuntimeWorkloadNetworkSettings | null
    readonly deploymentName?: string | null
}): Effect.Effect<
    DeploymentRuntimeDoorApplyOutcome,
    RuntimeInvalid,
    RuntimeDoorProvisioningService | RuntimeDoorProvisioningServiceRequirements
> {
    return Effect.gen(function* () {
        const service = yield* RuntimeDoorProvisioningService
        const env = yield* RunnerEnvPort
        const runtimeTransportEnabled = yield* Effect.try({
            try: () => resolveWorkloadRuntimeProvisioning(env).enabled,
            catch: (cause) =>
                asRuntimeInvalid(
                    cause,
                    'Invalid workload runtime-door configuration'
                ),
        })
        const scope = yield* Effect.try({
            try: () =>
                buildScope({
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment: input.environment,
                }),
            catch: (cause) =>
                asRuntimeInvalid(cause, 'Invalid runtime-door scope'),
        })
        const deployment = yield* Effect.try({
            try: () =>
                buildDeploymentRuntimeDoorSpec({
                    image: input.image,
                    replicas: input.replicas,
                    servicePort: input.servicePort,
                    network: input.network,
                }),
            catch: (cause) =>
                asRuntimeInvalid(cause, 'Invalid runtime-door deployment spec'),
        })
        const principal = {
            actorId: trimmed(input.actorId) ?? 'system:deployment-workflow',
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            serviceId: scope.serviceId,
            deploymentId: scope.deploymentId,
        }
        const selectorLabels = buildDeploymentRuntimeDoorSelector({
            serviceId: scope.serviceId,
            environment: scope.environment,
            deploymentName: input.deploymentName,
        })
        const placement = placementOf(input.target)
        const doorPlacement = runtimeDoorPlacementOf(input.target)

        let runtimeDoorProvision: RuntimeDoorProvisioningResult | null = null
        if (runtimeTransportEnabled) {
            const provision = yield* service.provisionRuntimeDoor({
                provider: input.target.provider,
                ...doorPlacement,
            })
            if (
                !provision.ok &&
                !expectedNomadHostVolumeRefusal(
                    input.target.provider,
                    provision
                )
            ) {
                return yield* Effect.fail(
                    refusalError(
                        'provisionRuntimeDoor',
                        input.target.provider,
                        provision
                    )
                )
            }
            runtimeDoorProvision = provision
        }

        const apply = yield* service.applyDeployment({
            principal,
            scope,
            provider: input.target.provider,
            ...placement,
            idempotencyKey: `deployment-runtime-door:${scope.deploymentId}:apply`,
            deployment,
            includeWorkload: false,
            selectorLabels,
        })
        if (!apply.ok) {
            return yield* Effect.fail(
                refusalError('applyDeployment', input.target.provider, apply)
            )
        }

        const reconcile = yield* service.reconcileDeployment({
            principal,
            scope,
            provider: input.target.provider,
            ...placement,
            idempotencyKey: `deployment-runtime-door:${scope.deploymentId}:reconcile`,
        })
        if (!reconcile.ok) {
            return yield* Effect.fail(
                refusalError(
                    'reconcileDeployment',
                    input.target.provider,
                    reconcile
                )
            )
        }

        let runtimeDoorReconcile: RuntimeDoorProvisioningResult | null = null
        if (runtimeTransportEnabled) {
            const doorReconcile = yield* service.reconcileRuntimeDoor({
                provider: input.target.provider,
                ...doorPlacement,
            })
            if (
                !doorReconcile.ok &&
                !expectedNomadHostVolumeRefusal(
                    input.target.provider,
                    doorReconcile
                )
            ) {
                return yield* Effect.fail(
                    refusalError(
                        'reconcileRuntimeDoor',
                        input.target.provider,
                        doorReconcile
                    )
                )
            }
            runtimeDoorReconcile = doorReconcile
        }

        return {
            target: input.target,
            runtimeTransportEnabled,
            apply,
            reconcile,
            runtimeDoorProvision,
            runtimeDoorReconcile,
        }
    })
}

export function deleteDeploymentRuntimeDoor(input: {
    readonly target: DeploymentRuntimeDoorTarget
    readonly organizationId?: string | null
    readonly projectId?: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly actorId?: string | null
}): Effect.Effect<
    DeploymentProvisioningResult,
    RuntimeInvalid,
    RuntimeDoorProvisioningService | RuntimeDoorProvisioningServiceRequirements
> {
    return Effect.gen(function* () {
        const service = yield* RuntimeDoorProvisioningService
        const scope = yield* Effect.try({
            try: () =>
                buildScope({
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment: input.environment,
                }),
            catch: (cause) =>
                asRuntimeInvalid(cause, 'Invalid runtime-door scope'),
        })
        const result = yield* service.deleteDeployment({
            principal: {
                actorId: trimmed(input.actorId) ?? 'system:deployment-delete',
                organizationId: scope.organizationId,
                projectId: scope.projectId,
                serviceId: scope.serviceId,
                deploymentId: scope.deploymentId,
            },
            scope,
            provider: input.target.provider,
            ...placementOf(input.target),
        })
        if (!result.ok) {
            return yield* Effect.fail(
                refusalError('deleteDeployment', input.target.provider, result)
            )
        }
        return result
    })
}

/** What gets persisted on the deployment row/log for audit (no secrets/env). */
export function summarizeDeploymentRuntimeDoorOutcome(
    outcome: DeploymentRuntimeDoorApplyOutcome
): Record<string, unknown> {
    const summarizeProvisioning = (
        result: DeploymentProvisioningResult
    ): Record<string, unknown> => ({
        status: result.status,
        ok: result.ok,
        refusalCode: result.refusalCode,
        dependency: result.dependency,
        manualPath: result.manualPath,
        reason: result.reason,
        resourceCount: result.resources.length,
        idempotentReplay: result.idempotentReplay,
    })
    const summarizeDoor = (
        result: RuntimeDoorProvisioningResult | null
    ): Record<string, unknown> | null =>
        result === null
            ? null
            : {
                  status: result.status,
                  ok: result.ok,
                  refusalCode: result.refusalCode,
                  dependency: result.dependency,
                  manualPath: result.manualPath,
                  reason: result.reason,
                  resourceCount: result.resources.length,
              }
    return {
        provider: outcome.target.provider,
        runtimeTransportEnabled: outcome.runtimeTransportEnabled,
        apply: summarizeProvisioning(outcome.apply),
        reconcile: summarizeProvisioning(outcome.reconcile),
        runtimeDoorProvision: summarizeDoor(outcome.runtimeDoorProvision),
        runtimeDoorReconcile: summarizeDoor(outcome.runtimeDoorReconcile),
    }
}
