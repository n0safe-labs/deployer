import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    KUBERNETES_RUNTIME_DOOR_NAME,
    buildKubernetesRuntimeDoorManifests,
} from '../../../runners/kubernetes/runtime-door/kubernetes-runtime-door'
import { KubernetesClusterRegistry } from '../../../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    KubernetesRuntimeDoorAdapter,
    kubernetesResourceKindOf,
    type KubernetesAppliedResource,
    type KubernetesRuntimeDoorAdapterShape,
} from './kubernetes-runtime-door.adapter'
import {
    NomadRuntimeDoorAdapter,
    type NomadRuntimeConfig,
    type NomadRuntimeDoorAdapterShape,
} from './nomad-runtime-door.adapter'
import {
    dependencyMissing,
    idempotencyConflict,
    KUBERNETES_MANUAL_PATH,
    KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
    NOMAD_MANUAL_PATH,
    NOMAD_RUNTIME_DOOR_MANUAL_PATH,
    provisioningRefused,
    upstreamFailed,
    type RuntimeDoorDependencyMissing,
    type RuntimeDoorProvisioningRefused,
    type RuntimeDoorProvider,
} from './runtime-door-provisioning.errors'
import {
    RuntimeDoorProvisioningRepository,
    type DeploymentRuntimeOperationAction,
    type DeploymentRuntimeResourceKind as SchemaResourceKind,
    type DeploymentRuntimeOperationPatch,
    type DeploymentRuntimeOperationRecord,
    type DeploymentRuntimeResourcePatch,
    type DeploymentRuntimeResourceRecord,
    type RuntimeDoorProvisioningPatch,
    type RuntimeDoorProvisioningRecord,
    type RuntimeDoorRepositoryRequirements,
} from './runtime-door-provisioning.repository'
import {
    assertOwnershipLabels,
    assertRuntimeDoorOwnership,
    boundKubernetesNamespace,
    boundNomadNamespace,
    decorateRuntimeDoorManifests,
    nomadHostVolumeRefusal,
    nomadJobMeta,
    normalizeIdempotencyKey,
    parseKubernetesResourceStatus,
    parseNomadRuntimeStatus,
    planKubernetesRuntimeDeployment,
    planNomadRuntimeDeployment,
    redactDetail,
    requestHashOf,
    specHashOf,
    validatePlacementId,
    validateRuntimeDoorHostPath,
    type NomadConstraint,
    type PlannedRuntimeResource,
    type RuntimeDeploymentSpec,
    type RuntimeDoorResourceKind,
    type RuntimeDoorScope,
    type RuntimeResourceObservation,
} from './runtime-door.rules'

import type { KubernetesClusterConfig } from '../../../runners/kubernetes/kubernetes-cluster-config'

export type RuntimeDoorPrincipal = {
    readonly actorId: string
    readonly organizationId: string
    readonly projectId?: string | null | undefined
    readonly serviceId?: string | undefined
    readonly deploymentId?: string | undefined
}

export type DeploymentScopeInput = {
    readonly organizationId: string
    readonly projectId?: string | null | undefined
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly workloadId?: string | undefined
}

export type DeploymentPlacementInput = {
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
}

export type ApplyDeploymentInput = {
    readonly principal?: RuntimeDoorPrincipal | null | undefined
    readonly actorId?: string | undefined
    readonly scope: DeploymentScopeInput
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
    readonly idempotencyKey: string
    readonly deployment: RuntimeDeploymentSpec
    readonly constraints?: readonly NomadConstraint[] | undefined
    /**
     * When false, only the deployment-owned policy resources (NetworkPolicy and
     * PodDisruptionBudget) are planned and applied. Lifecycle callers use this
     * when the runtime runner already owns the Deployment/Service/Job, so no
     * duplicate workload is created.
     */
    readonly includeWorkload?: boolean | undefined
    /** Pod selector labels used by policy resources when the workload is runner-owned. */
    readonly selectorLabels?: Readonly<Record<string, string>> | undefined
}

export type ReconcileDeploymentInput = {
    readonly principal?: RuntimeDoorPrincipal | null | undefined
    readonly actorId?: string | undefined
    readonly scope: DeploymentScopeInput
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
    readonly idempotencyKey?: string | undefined
}

export type DeleteDeploymentInput = {
    readonly principal?: RuntimeDoorPrincipal | null | undefined
    readonly actorId?: string | undefined
    readonly scope: DeploymentScopeInput
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
    readonly datacenter?: string | undefined
    readonly idempotencyKey?: string | undefined
}

export type GetDeploymentResourcesInput = {
    readonly principal?: RuntimeDoorPrincipal | null | undefined
    readonly scope: DeploymentScopeInput
    readonly provider?: RuntimeDoorProvider | undefined
}

export type ProvisionRuntimeDoorInput = {
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
}

export type ReconcileRuntimeDoorInput = {
    readonly provider: RuntimeDoorProvider
    readonly clusterId?: string | undefined
    readonly namespace?: string | undefined
}

export type DeploymentProvisioningResult = {
    readonly ok: boolean
    readonly status: 'running' | 'succeeded' | 'failed' | 'refused'
    readonly operation: DeploymentRuntimeOperationRecord | null
    readonly resources: readonly DeploymentRuntimeResourceRecord[]
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly reason: string | null
    readonly idempotentReplay: boolean
    readonly persisted: boolean
}

export type RuntimeDoorProvisioningResult = {
    readonly ok: boolean
    readonly status: 'running' | 'succeeded' | 'failed' | 'refused'
    readonly resources: readonly RuntimeDoorProvisioningRecord[]
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly reason: string | null
}

export type RuntimeDoorProvisioningServiceShape = {
    readonly applyDeployment: (
        input: ApplyDeploymentInput
    ) => Effect.Effect<
        DeploymentProvisioningResult,
        never,
        RuntimeDoorProvisioningServiceRequirements
    >
    readonly reconcileDeployment: (
        input: ReconcileDeploymentInput
    ) => Effect.Effect<
        DeploymentProvisioningResult,
        never,
        RuntimeDoorProvisioningServiceRequirements
    >
    readonly deleteDeployment: (
        input: DeleteDeploymentInput
    ) => Effect.Effect<
        DeploymentProvisioningResult,
        never,
        RuntimeDoorProvisioningServiceRequirements
    >
    readonly provisionRuntimeDoor: (
        input: ProvisionRuntimeDoorInput
    ) => Effect.Effect<
        RuntimeDoorProvisioningResult,
        never,
        RuntimeDoorProvisioningServiceRequirements
    >
    readonly reconcileRuntimeDoor: (
        input: ReconcileRuntimeDoorInput
    ) => Effect.Effect<
        RuntimeDoorProvisioningResult,
        never,
        RuntimeDoorProvisioningServiceRequirements
    >
    readonly getDeploymentResources: (
        input: GetDeploymentResourcesInput
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord[],
        RuntimeDoorProvisioningRefused,
        RuntimeDoorProvisioningServiceRequirements
    >
}

type RepoReq =
    RuntimeDoorProvisioningRepository | RuntimeDoorRepositoryRequirements

export type RuntimeDoorProvisioningServiceRequirements =
    | RuntimeDoorProvisioningRepository
    | RuntimeDoorRepositoryRequirements
    | KubernetesRuntimeDoorAdapter
    | NomadRuntimeDoorAdapter
    | KubernetesClusterRegistry
    | RunnerEnvPort

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'object' && error !== null) {
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string') return message
        const reason = (error as { readonly reason?: unknown }).reason
        if (typeof reason === 'string') return reason
    }
    return String(error)
}

function tagOf(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null
    const tag = (error as { readonly _tag?: unknown })._tag
    return typeof tag === 'string' ? tag : null
}

type FailureFields = {
    readonly status: 'failed' | 'refused'
    readonly refusalCode: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly reason: string
    readonly detail: Record<string, unknown> | null
}

function failureFieldsOf(error: unknown): FailureFields {
    if (tagOf(error) === 'RuntimeDoorDependencyMissing') {
        const typed = error as RuntimeDoorDependencyMissing
        return {
            status: 'refused',
            refusalCode: 'dependency_missing',
            dependency: typed.dependency,
            manualPath: typed.manualPath,
            reason: typed.reason,
            detail: {
                dependency: typed.dependency,
                manualPath: typed.manualPath,
            },
        }
    }
    if (tagOf(error) === 'RuntimeDoorProvisioningRefused') {
        const typed = error as RuntimeDoorProvisioningRefused
        return {
            status: 'refused',
            refusalCode: typed.code,
            dependency: typed.dependency,
            manualPath: typed.manualPath,
            reason: typed.reason,
            detail: {
                refusalCode: typed.code,
                dependency: typed.dependency,
                manualPath: typed.manualPath,
                ...(typed.details === null ? {} : { refusal: typed.details }),
            },
        }
    }
    if (tagOf(error) === 'RuntimeDoorUpstreamFailed') {
        const typed = error as {
            readonly provider: RuntimeDoorProvider
            readonly status: number | null
            readonly reason: string
        }
        return {
            status: 'failed',
            refusalCode: 'upstream_failed',
            dependency: null,
            manualPath:
                typed.provider === 'kubernetes'
                    ? KUBERNETES_MANUAL_PATH
                    : NOMAD_MANUAL_PATH,
            reason: typed.reason,
            detail: {
                provider: typed.provider,
                upstreamStatus: typed.status,
            },
        }
    }
    if (tagOf(error) === 'RuntimeDoorIdempotencyConflict') {
        const typed = error as { readonly reason: string }
        return {
            status: 'refused',
            refusalCode: 'idempotency_conflict',
            dependency: null,
            manualPath: null,
            reason: typed.reason,
            detail: null,
        }
    }
    if (tagOf(error) === 'RuntimeConflict') {
        return {
            status: 'refused',
            refusalCode: 'revision_conflict',
            dependency: null,
            manualPath: null,
            reason: messageOf(error),
            detail: null,
        }
    }
    return {
        status: 'failed',
        refusalCode: 'internal_error',
        dependency: null,
        manualPath: null,
        reason: messageOf(error),
        detail: null,
    }
}

function pureRule<A>(
    run: () => A
): Effect.Effect<
    A,
    RuntimeDoorProvisioningRefused | RuntimeDoorDependencyMissing
> {
    return Effect.try({
        try: run,
        catch: (error) => {
            if (
                tagOf(error) === 'RuntimeDoorProvisioningRefused' ||
                tagOf(error) === 'RuntimeDoorDependencyMissing'
            ) {
                return error as
                    | RuntimeDoorProvisioningRefused
                    | RuntimeDoorDependencyMissing
            }
            return provisioningRefused(
                'invalid_config',
                error instanceof Error ? error.message : String(error)
            )
        },
    })
}

function normalizeScopeAndActor(input: {
    readonly principal?: RuntimeDoorPrincipal | null | undefined
    readonly actorId?: string | undefined
    readonly scope: DeploymentScopeInput
}): { readonly scope: RuntimeDoorScope; readonly actorId: string } {
    const raw = input.scope
    const organizationId = raw.organizationId.trim()
    const serviceId = raw.serviceId.trim()
    const deploymentId = raw.deploymentId.trim()
    const environment = raw.environment.trim()
    const projectId =
        raw.projectId === undefined || raw.projectId === null
            ? null
            : raw.projectId.trim() || null
    if (
        organizationId === '' ||
        serviceId === '' ||
        deploymentId === '' ||
        environment === ''
    ) {
        throw provisioningRefused(
            'invalid_config',
            'organizationId, serviceId, deploymentId and environment are required for deployment runtime provisioning'
        )
    }
    const workloadId = raw.workloadId?.trim() || `${serviceId}:${environment}`
    const principal = input.principal ?? null
    let actorId = input.actorId?.trim() ?? ''
    const principalManualPath =
        'Authenticate with a verified session or API key scoped to the organization, service and deployment before provisioning runtime resources.'
    if (principal !== null) {
        const principalField = (value: unknown): string =>
            typeof value === 'string' ? value.trim() : ''
        const principalActorId = principalField(principal.actorId)
        if (principalActorId === '') {
            throw provisioningRefused(
                'invalid_principal',
                'principal.actorId is required',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: { field: 'actorId' },
                }
            )
        }
        if (actorId === '') actorId = principalActorId
        const principalOrganizationId = principalField(principal.organizationId)
        if (principalOrganizationId === '') {
            throw provisioningRefused(
                'invalid_principal',
                'principal.organizationId is required',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: { field: 'organizationId' },
                }
            )
        }
        const mismatches: Record<string, unknown> = {}
        if (principalOrganizationId !== organizationId) {
            mismatches.organizationId = {
                claimed: organizationId,
                principal: principalOrganizationId,
            }
        }
        if (
            principal.projectId !== undefined &&
            principal.projectId !== null &&
            principal.projectId.trim() !== '' &&
            (projectId ?? '') !== principal.projectId.trim()
        ) {
            mismatches.projectId = {
                claimed: projectId,
                principal: principal.projectId,
            }
        }
        if (Object.keys(mismatches).length > 0) {
            throw provisioningRefused(
                'tenant_scope_mismatch',
                'The requested deployment runtime scope does not match the verified principal claims',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: mismatches,
                }
            )
        }
        const principalServiceId = principalField(principal.serviceId)
        if (principalServiceId === '') {
            throw provisioningRefused(
                'invalid_principal',
                'principal.serviceId is required',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: { field: 'serviceId' },
                }
            )
        }
        if (principalServiceId !== serviceId) {
            mismatches.serviceId = {
                claimed: serviceId,
                principal: principalServiceId,
            }
        }
        const principalDeploymentId = principalField(principal.deploymentId)
        if (principalDeploymentId === '') {
            throw provisioningRefused(
                'invalid_principal',
                'principal.deploymentId is required',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: { field: 'deploymentId' },
                }
            )
        }
        if (principalDeploymentId !== deploymentId) {
            mismatches.deploymentId = {
                claimed: deploymentId,
                principal: principalDeploymentId,
            }
        }
        if (Object.keys(mismatches).length > 0) {
            throw provisioningRefused(
                'tenant_scope_mismatch',
                'The requested deployment runtime scope does not match the verified principal claims',
                {
                    dependency: 'principal',
                    manualPath: principalManualPath,
                    details: mismatches,
                }
            )
        }
    }
    if (actorId === '') actorId = 'system:internal'
    return {
        scope: {
            organizationId,
            projectId,
            serviceId,
            deploymentId,
            environment,
            workloadId,
        },
        actorId,
    }
}

function resultFromOperation(input: {
    readonly operation: DeploymentRuntimeOperationRecord | null
    readonly resources: readonly DeploymentRuntimeResourceRecord[]
    readonly idempotentReplay: boolean
    readonly persisted: boolean
    readonly override?: {
        readonly status?: 'running' | 'succeeded' | 'failed' | 'refused'
        readonly refusalCode?: string | null
        readonly dependency?: string | null
        readonly manualPath?: string | null
        readonly reason?: string | null
    }
}): DeploymentProvisioningResult {
    const op = input.operation
    const status =
        input.override?.status ??
        (op?.status === 'running'
            ? 'running'
            : op?.status === 'succeeded'
              ? 'succeeded'
              : op?.status === 'failed'
                ? 'failed'
                : 'refused')
    return {
        ok: status === 'succeeded',
        status,
        operation: op,
        resources: input.resources,
        refusalCode: input.override?.refusalCode ?? op?.refusalCode ?? null,
        dependency: input.override?.dependency ?? op?.dependency ?? null,
        manualPath: input.override?.manualPath ?? op?.manualPath ?? null,
        reason: input.override?.reason ?? op?.error ?? null,
        idempotentReplay: input.idempotentReplay,
        persisted: input.persisted,
    }
}

function syntheticRefusal(error: unknown): DeploymentProvisioningResult {
    const fields = failureFieldsOf(error)
    return resultFromOperation({
        operation: null,
        resources: [],
        idempotentReplay: false,
        persisted: false,
        override: {
            status: fields.status,
            refusalCode: fields.refusalCode,
            dependency: fields.dependency,
            manualPath: fields.manualPath,
            reason: fields.reason,
        },
    })
}

function runtimeDoorResult(input: {
    readonly status: 'succeeded' | 'failed' | 'refused'
    readonly resources: readonly RuntimeDoorProvisioningRecord[]
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly reason?: string | null
}): RuntimeDoorProvisioningResult {
    return {
        ok: input.status === 'succeeded',
        status: input.status,
        resources: input.resources,
        refusalCode: input.refusalCode ?? null,
        dependency: input.dependency ?? null,
        manualPath: input.manualPath ?? null,
        reason: input.reason ?? null,
    }
}

function runtimeDoorFailureResult(
    error: unknown,
    resources: readonly RuntimeDoorProvisioningRecord[]
): RuntimeDoorProvisioningResult {
    const fields = failureFieldsOf(error)
    return runtimeDoorResult({
        status: fields.status,
        resources,
        refusalCode: fields.refusalCode,
        dependency: fields.dependency,
        manualPath: fields.manualPath,
        reason: fields.reason,
    })
}

function noRuntimeDoorResourcesResult(
    provider: RuntimeDoorProvider,
    resources: readonly RuntimeDoorProvisioningRecord[]
): RuntimeDoorProvisioningResult {
    return runtimeDoorResult({
        status: 'refused',
        resources,
        refusalCode: 'no_runtime_door_resources',
        dependency: provider,
        manualPath:
            provider === 'kubernetes'
                ? KUBERNETES_RUNTIME_DOOR_MANUAL_PATH
                : NOMAD_RUNTIME_DOOR_MANUAL_PATH,
        reason: `No runtime door provisionings are recorded for provider '${provider}'; provision the runtime door first or apply the runtime door resources manually.`,
    })
}

function rowScopeMatches(
    row: DeploymentRuntimeResourceRecord,
    scope: RuntimeDoorScope
): boolean {
    return (
        row.organizationId === scope.organizationId &&
        row.deploymentId === scope.deploymentId &&
        row.serviceId === scope.serviceId &&
        (row.projectId ?? null) === (scope.projectId ?? null)
    )
}

function labelsOfKubernetesBody(
    body: Record<string, unknown> | null
): Record<string, string> | null {
    if (body === null) return null
    const metadata = body.metadata
    if (typeof metadata !== 'object' || metadata === null) return null
    const labels = (metadata as Record<string, unknown>).labels
    if (
        typeof labels !== 'object' ||
        labels === null ||
        Array.isArray(labels)
    ) {
        return {}
    }
    const output: Record<string, string> = {}
    for (const [key, value] of Object.entries(
        labels as Record<string, unknown>
    )) {
        if (typeof value === 'string') output[key] = value
    }
    return output
}

function uidOfKubernetesBody(
    body: Record<string, unknown> | null
): string | null {
    if (body === null) return null
    const metadata = body.metadata
    if (typeof metadata !== 'object' || metadata === null) return null
    const uid = (metadata as Record<string, unknown>).uid
    return typeof uid === 'string' && uid.trim() !== '' ? uid : null
}

function numberField(
    record: Record<string, unknown> | null,
    key: string
): number | null {
    const value = record?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function syntheticAppliedBody(
    applied: KubernetesAppliedResource
): Record<string, unknown> {
    return {
        metadata: {
            name: applied.name,
            ...(applied.uid === null ? {} : { uid: applied.uid }),
            ...(applied.generation === null
                ? {}
                : { generation: applied.generation }),
            ...(applied.resourceVersion === null
                ? {}
                : { resourceVersion: applied.resourceVersion }),
        },
    }
}

const RUNTIME_DOOR_REQUEST_SPEC_HASH = specHashOf({
    runtimeDoor: true,
    hostVolume: 'deployer-runtime',
})

export class RuntimeDoorProvisioningService extends Context.Service<
    RuntimeDoorProvisioningService,
    RuntimeDoorProvisioningServiceShape
>()('runtime/RuntimeDoorProvisioningService') {
    static readonly live = class RuntimeDoorProvisioningServiceImpl implements RuntimeDoorProvisioningServiceShape {
        private startOperation(input: {
            readonly scope: RuntimeDoorScope
            readonly actorId: string
            readonly provider: RuntimeDoorProvider
            readonly operation: DeploymentRuntimeOperationAction
            readonly idempotencyKey: string
            readonly requestHash: string
        }): Effect.Effect<
            | {
                  readonly kind: 'started'
                  readonly operation: DeploymentRuntimeOperationRecord
              }
            | {
                  readonly kind: 'replay'
                  readonly operation: DeploymentRuntimeOperationRecord
              }
            | {
                  readonly kind: 'conflict'
                  readonly operation: DeploymentRuntimeOperationRecord
              },
            RuntimeInvalid,
            RepoReq
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const existing = yield* repository.findOperation(
                    input.scope.organizationId,
                    input.scope.deploymentId,
                    input.operation,
                    input.idempotencyKey
                )
                if (existing !== null) {
                    return existing.requestHash === input.requestHash
                        ? { kind: 'replay' as const, operation: existing }
                        : { kind: 'conflict' as const, operation: existing }
                }
                return yield* repository
                    .insertOperation({
                        id: randomUUID(),
                        deploymentId: input.scope.deploymentId,
                        organizationId: input.scope.organizationId,
                        projectId: input.scope.projectId,
                        serviceId: input.scope.serviceId,
                        provider: input.provider,
                        operation: input.operation,
                        idempotencyKey: input.idempotencyKey,
                        requestHash: input.requestHash,
                        status: 'running',
                        externalUid: null,
                        externalName: null,
                        error: null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        detail: null,
                        actorId: input.actorId,
                    })
                    .pipe(
                        Effect.map((operation) => ({
                            kind: 'started' as const,
                            operation,
                        })),
                        Effect.catch((error) =>
                            Effect.gen(function* () {
                                if (tagOf(error) !== 'RuntimeConflict') {
                                    return yield* Effect.fail(error as never)
                                }
                                const after = yield* repository.findOperation(
                                    input.scope.organizationId,
                                    input.scope.deploymentId,
                                    input.operation,
                                    input.idempotencyKey
                                )
                                if (after === null) {
                                    return yield* Effect.fail(error as never)
                                }
                                return after.requestHash === input.requestHash
                                    ? {
                                          kind: 'replay' as const,
                                          operation: after,
                                      }
                                    : {
                                          kind: 'conflict' as const,
                                          operation: after,
                                      }
                            })
                        )
                    )
            })
        }

        private completeOperation(input: {
            readonly scope: RuntimeDoorScope
            readonly operation: DeploymentRuntimeOperationRecord
            readonly detail: Record<string, unknown>
            readonly externalUid: string | null
            readonly externalName: string | null
        }): Effect.Effect<DeploymentRuntimeOperationRecord, never, RepoReq> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const now = new Date().toISOString()
                const patch: DeploymentRuntimeOperationPatch = {
                    status: 'succeeded',
                    externalUid: input.externalUid,
                    externalName: input.externalName,
                    error: null,
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    detail: redactDetail(input.detail),
                    finishedAt: now,
                }
                const updated = yield* repository
                    .updateOperation(
                        input.scope.organizationId,
                        input.operation.id,
                        patch
                    )
                    .pipe(Effect.orElseSucceed(() => null))
                return (
                    updated ?? {
                        ...input.operation,
                        ...patch,
                        status: 'succeeded' as const,
                        updatedAt: now,
                    }
                )
            })
        }

        private failOperation(input: {
            readonly scope: RuntimeDoorScope
            readonly operation: DeploymentRuntimeOperationRecord
            readonly error: unknown
            readonly extraDetail?: Record<string, unknown>
        }): Effect.Effect<DeploymentRuntimeOperationRecord, never, RepoReq> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const fields = failureFieldsOf(input.error)
                const now = new Date().toISOString()
                const detail = redactDetail({
                    refusalCode: fields.refusalCode,
                    dependency: fields.dependency,
                    manualPath: fields.manualPath,
                    ...(fields.detail ?? {}),
                    ...(input.extraDetail ?? {}),
                })
                const patch: DeploymentRuntimeOperationPatch = {
                    status: fields.status,
                    error: fields.reason.slice(0, 2000),
                    refusalCode: fields.refusalCode,
                    dependency: fields.dependency,
                    manualPath: fields.manualPath,
                    detail,
                    finishedAt: now,
                }
                const updated = yield* repository
                    .updateOperation(
                        input.scope.organizationId,
                        input.operation.id,
                        patch
                    )
                    .pipe(Effect.orElseSucceed(() => null))
                return (
                    updated ?? {
                        ...input.operation,
                        ...patch,
                        status: fields.status,
                        updatedAt: now,
                    }
                )
            })
        }

        private replayOrConflict(input: {
            readonly scope: RuntimeDoorScope
            readonly provider: RuntimeDoorProvider | undefined
            readonly operation: DeploymentRuntimeOperationRecord
            readonly kind: 'replay' | 'conflict'
            readonly idempotencyKey: string
            readonly action: DeploymentRuntimeOperationAction
        }): Effect.Effect<DeploymentProvisioningResult, never, RepoReq> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const resources = yield* repository
                    .listResources(
                        input.scope.organizationId,
                        input.scope.deploymentId,
                        input.provider
                    )
                    .pipe(Effect.orElseSucceed(() => []))
                if (input.kind === 'conflict') {
                    return resultFromOperation({
                        operation: input.operation,
                        resources,
                        idempotentReplay: false,
                        persisted: false,
                        override: {
                            status: 'refused',
                            refusalCode: 'idempotency_conflict',
                            reason: idempotencyConflict({
                                operation: input.action,
                                idempotencyKey: input.idempotencyKey,
                            }).reason,
                        },
                    })
                }
                return resultFromOperation({
                    operation: input.operation,
                    resources,
                    idempotentReplay: true,
                    persisted: true,
                })
            })
        }

        private resolveKubernetesPlacement(
            input: {
                readonly clusterId?: string | undefined
                readonly namespace?: string | undefined
            },
            adapter: KubernetesRuntimeDoorAdapterShape
        ): Effect.Effect<
            {
                readonly config: KubernetesClusterConfig
                readonly clusterId: string
                readonly namespace: string
            },
            | RuntimeDoorDependencyMissing
            | RuntimeDoorProvisioningRefused
            | RuntimeInvalid,
            KubernetesClusterRegistry | RunnerEnvPort
        > {
            return Effect.gen(function* () {
                const rawClusterId = input.clusterId?.trim() ?? ''
                if (rawClusterId === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'kubernetes-cluster-id',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: 'Kubernetes placement requires clusterId before runtime resources can be provisioned',
                        })
                    )
                }
                const clusterId = yield* pureRule(() =>
                    validatePlacementId(rawClusterId, 'clusterId')
                )
                const config = yield* adapter.resolveConfig(clusterId)
                const namespace = yield* pureRule(() =>
                    boundKubernetesNamespace({
                        boundNamespace: config.namespace,
                        requestedNamespace: input.namespace,
                    })
                )
                return { config, clusterId, namespace }
            })
        }

        private resolveNomadPlacement(
            input: {
                readonly namespace?: string | undefined
                readonly datacenter?: string | undefined
            },
            adapter: NomadRuntimeDoorAdapterShape
        ): Effect.Effect<
            {
                readonly config: NomadRuntimeConfig
                readonly namespace: string
                readonly datacenter: string
            },
            RuntimeDoorDependencyMissing | RuntimeDoorProvisioningRefused,
            RunnerEnvPort
        > {
            return Effect.gen(function* () {
                const config = yield* adapter.resolveConfig({
                    requestedNamespace: input.namespace,
                    requestedDatacenter: input.datacenter,
                })
                const namespace = config.namespace ?? 'default'
                return {
                    config: { ...config, namespace },
                    namespace,
                    datacenter: config.datacenter,
                }
            })
        }

        private fillResourceRow(input: {
            readonly scope: RuntimeDoorScope
            readonly provider: RuntimeDoorProvider
            readonly clusterId: string
            readonly namespace: string
            readonly planned: {
                readonly resourceKind: RuntimeDoorResourceKind
                readonly resourceName: string
                readonly specHash: string
            }
            readonly idempotencyKey: string
        }): Effect.Effect<
            {
                readonly row: DeploymentRuntimeResourceRecord
                readonly skipUpstream: boolean
            },
            unknown,
            RepoReq
        > {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const identity = {
                    provider: input.provider,
                    clusterId: input.clusterId,
                    namespace: input.namespace,
                    resourceKind: input.planned
                        .resourceKind as SchemaResourceKind,
                    resourceName: input.planned.resourceName,
                }
                const existing =
                    yield* repository.findResourceByExternalIdentity(identity)
                if (existing !== null) {
                    return {
                        row: existing,
                        skipUpstream:
                            existing.specHash === input.planned.specHash &&
                            existing.status === 'active',
                    }
                }
                const attempt = yield* repository
                    .insertResource({
                        id: randomUUID(),
                        organizationId: input.scope.organizationId,
                        projectId: input.scope.projectId,
                        deploymentId: input.scope.deploymentId,
                        serviceId: input.scope.serviceId,
                        workloadId: input.scope.workloadId,
                        provider: input.provider,
                        clusterId: input.clusterId,
                        namespace: input.namespace,
                        resourceKind: identity.resourceKind,
                        resourceName: input.planned.resourceName,
                        externalUid: null,
                        externalGeneration: null,
                        externalVersion: null,
                        specHash: input.planned.specHash,
                        status: 'pending',
                        lastError: null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                        lastSyncedAt: null,
                        idempotencyKey: input.idempotencyKey,
                    })
                    .pipe(
                        Effect.matchEffect({
                            onSuccess: (row) =>
                                Effect.succeed({ ok: true as const, row }),
                            onFailure: (error) =>
                                Effect.succeed({ ok: false as const, error }),
                        })
                    )
                if (attempt.ok) {
                    return {
                        row: attempt.row,
                        skipUpstream: false,
                    }
                }
                if (tagOf(attempt.error) !== 'RuntimeConflict') {
                    return yield* Effect.fail(attempt.error)
                }
                const after =
                    yield* repository.findResourceByExternalIdentity(identity)
                if (after === null) {
                    return yield* Effect.fail(attempt.error)
                }
                return {
                    row: after,
                    skipUpstream:
                        after.specHash === input.planned.specHash &&
                        after.status === 'active',
                }
            })
        }

        private applyResourceRow(input: {
            readonly scope: RuntimeDoorScope
            readonly provider: RuntimeDoorProvider
            readonly clusterId: string
            readonly namespace: string
            readonly planned:
                | PlannedRuntimeResource
                | ReturnType<typeof planNomadRuntimeDeployment>
            readonly idempotencyKey: string
            readonly k8s: KubernetesRuntimeDoorAdapterShape
            readonly nomad: NomadRuntimeDoorAdapterShape
            readonly k8sConfig: KubernetesClusterConfig | null
            readonly nomadConfig: NomadRuntimeConfig | null
        }): Effect.Effect<DeploymentRuntimeResourceRecord, unknown, RepoReq> {
            let trackedRow: DeploymentRuntimeResourceRecord | null = null
            const workflow = Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const ensured = yield* this.fillResourceRow({
                    scope: input.scope,
                    provider: input.provider,
                    clusterId: input.clusterId,
                    namespace: input.namespace,
                    planned: input.planned,
                    idempotencyKey: input.idempotencyKey,
                })
                let row = ensured.row
                trackedRow = row
                if (!rowScopeMatches(row, input.scope)) {
                    return yield* Effect.fail(
                        provisioningRefused(
                            'ownership_conflict',
                            `Runtime resource '${input.planned.resourceName}' is already mapped to a different tenant/deployment scope`,
                            {
                                manualPath:
                                    input.provider === 'kubernetes'
                                        ? KUBERNETES_MANUAL_PATH
                                        : NOMAD_MANUAL_PATH,
                                details: {
                                    existingOrganizationId: row.organizationId,
                                    existingDeploymentId: row.deploymentId,
                                },
                            }
                        )
                    )
                }
                if (ensured.skipUpstream) return row
                if (input.provider === 'kubernetes') {
                    const apiKind = kubernetesResourceKindOf(
                        input.planned.resourceKind
                    )
                    if (apiKind === null || input.k8sConfig === null) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'unsupported',
                                `Kubernetes runtime provisioning cannot apply resource kind '${input.planned.resourceKind}'`
                            )
                        )
                    }
                    const existingBody = yield* input.k8s.getResource({
                        config: input.k8sConfig,
                        namespace: input.namespace,
                        kind: apiKind,
                        name: input.planned.resourceName,
                    })
                    if (existingBody !== null) {
                        yield* pureRule(() =>
                            assertOwnershipLabels({
                                existingLabels:
                                    labelsOfKubernetesBody(existingBody),
                                scope: input.scope,
                                provider: 'kubernetes',
                                resourceKind: input.planned.resourceKind,
                                resourceName: input.planned.resourceName,
                            })
                        )
                    }
                    // Kubernetes batch/v1 Job specs are immutable. Server-side
                    // apply over a changed Job fails upstream, so delete the old
                    // Job (UID precondition) and recreate it on spec/UID change.
                    if (
                        input.planned.resourceKind === 'job' &&
                        existingBody !== null &&
                        (row.specHash !== input.planned.specHash ||
                            row.externalUid !==
                                uidOfKubernetesBody(existingBody))
                    ) {
                        yield* input.k8s.deleteResource({
                            config: input.k8sConfig,
                            namespace: input.namespace,
                            kind: apiKind,
                            name: input.planned.resourceName,
                            uid: uidOfKubernetesBody(existingBody),
                        })
                    }
                    const applied = yield* input.k8s.applyResource({
                        config: input.k8sConfig,
                        namespace: input.namespace,
                        kind: apiKind,
                        manifest: input.planned.manifest,
                    })
                    const observation = parseKubernetesResourceStatus(
                        input.planned.resourceKind,
                        applied.body ?? syntheticAppliedBody(applied)
                    )
                    const failedObserved = observation.status === 'failed'
                    const patch: DeploymentRuntimeResourcePatch = {
                        externalUid: observation.externalUid ?? applied.uid,
                        externalGeneration:
                            observation.externalGeneration ??
                            applied.generation,
                        externalVersion:
                            observation.externalVersion ??
                            applied.resourceVersion,
                        specHash: input.planned.specHash,
                        status: observation.status,
                        lastError: observation.lastError,
                        refusalCode: failedObserved ? 'upstream_failed' : null,
                        dependency: null,
                        manualPath: failedObserved
                            ? KUBERNETES_MANUAL_PATH
                            : null,
                        lastSyncedAt: new Date().toISOString(),
                        idempotencyKey: input.idempotencyKey,
                    }
                    const updated = yield* repository.updateResource(
                        input.scope.organizationId,
                        row.id,
                        row.revision,
                        patch
                    )
                    if (updated === null) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'revision_conflict',
                                'The runtime resource mapping changed while it was being updated'
                            )
                        )
                    }
                    trackedRow = updated
                    if (!failedObserved) return updated
                    return yield* Effect.fail(
                        upstreamFailed({
                            provider: 'kubernetes',
                            operation: `apply ${input.planned.resourceKind}`,
                            status: null,
                            reason:
                                observation.lastError ??
                                `Kubernetes ${input.planned.resourceKind} '${input.planned.resourceName}' reported a failed status`,
                        })
                    )
                }
                if (input.nomadConfig === null) {
                    return yield* Effect.fail(
                        provisioningRefused(
                            'invalid_config',
                            'Nomad placement requires a resolved Nomad configuration'
                        )
                    )
                }
                const existingJob = yield* input.nomad.getJob({
                    config: input.nomadConfig,
                    jobId: input.planned.resourceName,
                })
                let enforceIndex: number | null = null
                if (existingJob !== null) {
                    yield* pureRule(() =>
                        assertOwnershipLabels({
                            existingLabels: nomadJobMeta(existingJob),
                            scope: input.scope,
                            provider: 'nomad',
                            resourceKind: 'nomad_job',
                            resourceName: input.planned.resourceName,
                        })
                    )
                    enforceIndex =
                        numberField(existingJob, 'JobModifyIndex') ??
                        numberField(existingJob, 'ModifyIndex')
                }
                const submitted = yield* input.nomad.submitJob({
                    config: input.nomadConfig,
                    job: input.planned.manifest,
                    enforceIndex,
                })
                const submittedJob = yield* input.nomad.getJob({
                    config: input.nomadConfig,
                    jobId: input.planned.resourceName,
                })
                let observation: RuntimeResourceObservation
                if (submittedJob === null) {
                    observation = {
                        status: 'provisioned',
                        externalUid: input.planned.resourceName,
                        externalGeneration: submitted.jobModifyIndex,
                        externalVersion:
                            submitted.jobModifyIndex === null
                                ? null
                                : String(submitted.jobModifyIndex),
                        lastError: null,
                        detail: {
                            evalId: submitted.evalId,
                            submitted: true,
                            observed: false,
                        },
                    }
                } else {
                    const deployment = yield* input.nomad.getJobDeployment({
                        config: input.nomadConfig,
                        jobId: input.planned.resourceName,
                    })
                    const allocations = yield* input.nomad.listAllocations({
                        config: input.nomadConfig,
                        jobId: input.planned.resourceName,
                    })
                    observation = parseNomadRuntimeStatus({
                        job: submittedJob,
                        allocations,
                        deployment,
                    })
                }
                const failedObserved = observation.status === 'failed'
                const updated = yield* repository.updateResource(
                    input.scope.organizationId,
                    row.id,
                    row.revision,
                    {
                        externalUid: observation.externalUid,
                        externalGeneration: observation.externalGeneration,
                        externalVersion: observation.externalVersion,
                        specHash: input.planned.specHash,
                        status: observation.status,
                        lastError: observation.lastError,
                        refusalCode: failedObserved ? 'upstream_failed' : null,
                        dependency: null,
                        manualPath: failedObserved ? NOMAD_MANUAL_PATH : null,
                        lastSyncedAt: new Date().toISOString(),
                        idempotencyKey: input.idempotencyKey,
                    }
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        provisioningRefused(
                            'revision_conflict',
                            'The runtime resource mapping changed while it was being updated'
                        )
                    )
                }
                trackedRow = updated
                if (!failedObserved) return updated
                return yield* Effect.fail(
                    upstreamFailed({
                        provider: 'nomad',
                        operation: 'apply job',
                        status: null,
                        reason:
                            observation.lastError ??
                            `Nomad job '${input.planned.resourceName}' reported a failed status`,
                    })
                )
            })
            return workflow.pipe(
                Effect.catch((error) =>
                    Effect.gen(function* () {
                        if (trackedRow === null) {
                            return yield* Effect.fail(error)
                        }
                        const fields = failureFieldsOf(error)
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const failed = yield* repository
                            .updateResource(
                                input.scope.organizationId,
                                trackedRow.id,
                                trackedRow.revision,
                                {
                                    specHash: input.planned.specHash,
                                    status: fields.status,
                                    lastError: fields.reason.slice(0, 2000),
                                    refusalCode: fields.refusalCode,
                                    dependency: fields.dependency,
                                    manualPath: fields.manualPath,
                                    lastSyncedAt: new Date().toISOString(),
                                    idempotencyKey: input.idempotencyKey,
                                }
                            )
                            .pipe(Effect.orElseSucceed(() => null))
                        if (failed !== null) trackedRow = failed
                        return yield* Effect.fail(error)
                    })
                )
            ) as Effect.Effect<
                DeploymentRuntimeResourceRecord,
                unknown,
                RuntimeDoorProvisioningRepository
            >
        }

        applyDeployment(
            input: ApplyDeploymentInput
        ): ReturnType<RuntimeDoorProvisioningServiceShape['applyDeployment']> {
            let scope: RuntimeDoorScope | null = null
            let currentOperation: DeploymentRuntimeOperationRecord | null = null
            let pendingRow: DeploymentRuntimeResourceRecord | null = null
            const run = Effect.gen({ self: this }, function* () {
                const actor = yield* pureRule(() =>
                    normalizeScopeAndActor(input)
                )
                scope = actor.scope
                const normalized = yield* pureRule(() =>
                    normalizeIdempotencyKey(input.idempotencyKey)
                )
                const requestHash = requestHashOf({
                    operation: 'apply',
                    deploymentId: actor.scope.deploymentId,
                    provider: input.provider,
                    payload: {
                        provider: input.provider,
                        clusterId: input.clusterId ?? '',
                        namespace: input.namespace ?? '',
                        datacenter: input.datacenter ?? '',
                        deployment: input.deployment,
                        constraints: input.constraints ?? [],
                        includeWorkload: input.includeWorkload !== false,
                        selectorLabels: input.selectorLabels ?? null,
                    },
                })
                const started = yield* this.startOperation({
                    scope: actor.scope,
                    actorId: actor.actorId,
                    provider: input.provider,
                    operation: 'apply',
                    idempotencyKey: normalized,
                    requestHash,
                })
                if (started.kind !== 'started') {
                    return yield* this.replayOrConflict({
                        scope: actor.scope,
                        provider: input.provider,
                        operation: started.operation,
                        kind: started.kind,
                        idempotencyKey: normalized,
                        action: 'apply',
                    })
                }
                currentOperation = started.operation
                const repository = yield* RuntimeDoorProvisioningRepository
                const k8s = yield* KubernetesRuntimeDoorAdapter
                const nomad = yield* NomadRuntimeDoorAdapter
                let k8sConfig: KubernetesClusterConfig | null = null
                let nomadConfig: NomadRuntimeConfig | null = null
                let clusterId = ''
                let namespace = ''
                let planned: (
                    | PlannedRuntimeResource
                    | ReturnType<typeof planNomadRuntimeDeployment>
                )[]
                if (input.provider === 'kubernetes') {
                    const resolved = yield* this.resolveKubernetesPlacement(
                        {
                            clusterId: input.clusterId,
                            namespace: input.namespace,
                        },
                        k8s
                    )
                    k8sConfig = resolved.config
                    clusterId = resolved.clusterId
                    namespace = resolved.namespace
                    planned = yield* pureRule(() =>
                        planKubernetesRuntimeDeployment({
                            scope: actor.scope,
                            namespace,
                            spec: input.deployment,
                            includeWorkload: input.includeWorkload !== false,
                            selectorLabels: input.selectorLabels,
                        })
                    )
                } else {
                    const resolved = yield* this.resolveNomadPlacement(
                        {
                            namespace: input.namespace,
                            datacenter: input.datacenter,
                        },
                        nomad
                    )
                    nomadConfig = resolved.config
                    clusterId = ''
                    namespace = resolved.namespace
                    const plan =
                        input.includeWorkload === false
                            ? null
                            : yield* pureRule(() =>
                                  planNomadRuntimeDeployment({
                                      scope: actor.scope,
                                      namespace,
                                      datacenter: resolved.datacenter,
                                      spec: input.deployment,
                                      constraints: input.constraints,
                                  })
                              )
                    planned = plan === null ? [] : [plan]
                }
                const rows: DeploymentRuntimeResourceRecord[] = []
                for (const item of planned) {
                    const existingMapping =
                        yield* repository.findResourceByExternalIdentity({
                            provider: input.provider,
                            clusterId,
                            namespace,
                            resourceKind:
                                item.resourceKind as SchemaResourceKind,
                            resourceName: item.resourceName,
                        })
                    if (
                        existingMapping !== null &&
                        !rowScopeMatches(existingMapping, actor.scope)
                    ) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'ownership_conflict',
                                `Existing ${input.provider} ${item.resourceKind} '${item.resourceName}' in namespace '${namespace}' is mapped to organization '${existingMapping.organizationId}' deployment '${existingMapping.deploymentId}'; refusing to overwrite it`,
                                {
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                    details: {
                                        resourceKind: item.resourceKind,
                                        resourceName: item.resourceName,
                                        existingOrganizationId:
                                            existingMapping.organizationId,
                                        existingDeploymentId:
                                            existingMapping.deploymentId,
                                    },
                                }
                            )
                        )
                    }
                    pendingRow =
                        existingMapping !== null &&
                        existingMapping.specHash === item.specHash &&
                        existingMapping.status === 'active'
                            ? null
                            : existingMapping
                    const updated = yield* this.applyResourceRow({
                        scope: actor.scope,
                        provider: input.provider,
                        clusterId,
                        namespace,
                        planned: item,
                        idempotencyKey: normalized,
                        k8s,
                        nomad,
                        k8sConfig,
                        nomadConfig,
                    })
                    pendingRow = null
                    rows.push(updated)
                }
                const plannedKeys = new Set(
                    planned.map(
                        (item) =>
                            `${input.provider}\u0000${clusterId}\u0000${namespace}\u0000${item.resourceKind}\u0000${item.resourceName}`
                    )
                )
                const trackedRows = yield* repository.listResources(
                    actor.scope.organizationId,
                    actor.scope.deploymentId,
                    input.provider
                )
                const staleRows = trackedRows.filter(
                    (row) =>
                        row.status !== 'deleted' &&
                        !plannedKeys.has(
                            `${row.provider}\u0000${row.clusterId}\u0000${row.namespace}\u0000${row.resourceKind}\u0000${row.resourceName}`
                        )
                )
                const removedRows: DeploymentRuntimeResourceRecord[] = []
                for (const stale of staleRows) {
                    if (!rowScopeMatches(stale, actor.scope)) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'mapping_scope_mismatch',
                                `Runtime resource mapping '${stale.id}' does not belong to the verified deployment scope`,
                                {
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    if (
                        stale.namespace !== namespace ||
                        stale.clusterId !== clusterId ||
                        stale.provider !== input.provider
                    ) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'namespace_not_allowed',
                                `Runtime resource mapping '${stale.resourceName}' is bound to ${stale.clusterId === '' ? 'default' : stale.clusterId}/${stale.namespace}, not ${clusterId === '' ? 'default' : clusterId}/${namespace}`,
                                {
                                    dependency:
                                        input.provider === 'kubernetes'
                                            ? 'kubernetes-namespace'
                                            : 'NOMAD_NAMESPACE',
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    pendingRow = stale
                    if (input.provider === 'kubernetes') {
                        if (k8sConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Kubernetes update requires a resolved configuration to prune removed resources'
                                )
                            )
                        }
                        const apiKind = kubernetesResourceKindOf(
                            stale.resourceKind
                        )
                        if (apiKind === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'unsupported',
                                    `Kubernetes update cannot remove resource kind '${stale.resourceKind}'`
                                )
                            )
                        }
                        const existing = yield* k8s.getResource({
                            config: k8sConfig,
                            namespace,
                            kind: apiKind,
                            name: stale.resourceName,
                        })
                        if (existing !== null) {
                            yield* pureRule(() =>
                                assertOwnershipLabels({
                                    existingLabels:
                                        labelsOfKubernetesBody(existing),
                                    scope: actor.scope,
                                    provider: 'kubernetes',
                                    resourceKind: stale.resourceKind,
                                    resourceName: stale.resourceName,
                                })
                            )
                            yield* k8s.deleteResource({
                                config: k8sConfig,
                                namespace,
                                kind: apiKind,
                                name: stale.resourceName,
                                uid: uidOfKubernetesBody(existing),
                            })
                        }
                    } else {
                        if (nomadConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Nomad update requires a resolved configuration to prune removed jobs'
                                )
                            )
                        }
                        const job = yield* nomad.getJob({
                            config: nomadConfig,
                            jobId: stale.resourceName,
                        })
                        if (job !== null) {
                            yield* pureRule(() =>
                                assertOwnershipLabels({
                                    existingLabels: nomadJobMeta(job),
                                    scope: actor.scope,
                                    provider: 'nomad',
                                    resourceKind: 'nomad_job',
                                    resourceName: stale.resourceName,
                                })
                            )
                            yield* nomad.deleteJob({
                                config: nomadConfig,
                                jobId: stale.resourceName,
                                purge: true,
                            })
                        }
                    }
                    const removed = yield* repository.updateResource(
                        actor.scope.organizationId,
                        stale.id,
                        stale.revision,
                        {
                            status: 'deleted',
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                            lastSyncedAt: new Date().toISOString(),
                            idempotencyKey: normalized,
                        }
                    )
                    if (removed === null) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'revision_conflict',
                                `Runtime resource mapping '${stale.resourceName}' changed during update prune`
                            )
                        )
                    }
                    pendingRow = null
                    removedRows.push(removed)
                }
                const resultRows = [...rows, ...removedRows]
                const primary = rows[0] ?? null
                const finished = yield* this.completeOperation({
                    scope: actor.scope,
                    operation: started.operation,
                    externalUid: primary?.externalUid ?? null,
                    externalName: primary?.resourceName ?? null,
                    detail: {
                        provider: input.provider,
                        operation: 'apply',
                        includeWorkload: input.includeWorkload !== false,
                        clusterId,
                        namespace,
                        resources: resultRows.map((row) => ({
                            resourceKind: row.resourceKind,
                            resourceName: row.resourceName,
                            status: row.status,
                            specHash: row.specHash,
                            externalUid: row.externalUid,
                            externalGeneration: row.externalGeneration,
                            externalVersion: row.externalVersion,
                        })),
                        removed: removedRows.map((row) => ({
                            resourceKind: row.resourceKind,
                            resourceName: row.resourceName,
                            status: row.status,
                            externalUid: row.externalUid,
                        })),
                    },
                })
                return resultFromOperation({
                    operation: finished,
                    resources: resultRows,
                    idempotentReplay: false,
                    persisted: true,
                })
            })
            return run.pipe(
                Effect.catch((error) =>
                    Effect.gen({ self: this }, function* () {
                        const activeScope = scope as RuntimeDoorScope | null
                        const operation =
                            currentOperation as DeploymentRuntimeOperationRecord | null
                        if (activeScope === null || operation === null) {
                            return syntheticRefusal(error)
                        }
                        const fields = failureFieldsOf(error)
                        if (pendingRow !== null) {
                            const repository =
                                yield* RuntimeDoorProvisioningRepository
                            yield* repository
                                .updateResource(
                                    activeScope.organizationId,
                                    pendingRow.id,
                                    pendingRow.revision,
                                    {
                                        status: fields.status,
                                        lastError: fields.reason.slice(0, 2000),
                                        refusalCode: fields.refusalCode,
                                        dependency: fields.dependency,
                                        manualPath: fields.manualPath,
                                        lastSyncedAt: new Date().toISOString(),
                                    }
                                )
                                .pipe(Effect.ignore)
                        }
                        const failed = yield* this.failOperation({
                            scope: activeScope,
                            operation,
                            error,
                        })
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const resources = yield* repository
                            .listResources(
                                activeScope.organizationId,
                                activeScope.deploymentId,
                                input.provider
                            )
                            .pipe(Effect.orElseSucceed(() => []))
                        return resultFromOperation({
                            operation: failed,
                            resources,
                            idempotentReplay: false,
                            persisted: true,
                        })
                    })
                )
            ) as Effect.Effect<
                DeploymentProvisioningResult,
                never,
                RuntimeDoorProvisioningServiceRequirements
            >
        }

        reconcileDeployment(
            input: ReconcileDeploymentInput
        ): ReturnType<
            RuntimeDoorProvisioningServiceShape['reconcileDeployment']
        > {
            let scope: RuntimeDoorScope | null = null
            let currentOperation: DeploymentRuntimeOperationRecord | null = null
            let pendingRow: DeploymentRuntimeResourceRecord | null = null
            const run = Effect.gen({ self: this }, function* () {
                const actor = yield* pureRule(() =>
                    normalizeScopeAndActor(input)
                )
                scope = actor.scope
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(
                        input.idempotencyKey ?? randomUUID()
                    )
                )
                const requestHash = requestHashOf({
                    operation: 'reconcile',
                    deploymentId: actor.scope.deploymentId,
                    provider: input.provider,
                    payload: {
                        provider: input.provider,
                        clusterId: input.clusterId ?? '',
                        namespace: input.namespace ?? '',
                        datacenter: input.datacenter ?? '',
                    },
                })
                const started = yield* this.startOperation({
                    scope: actor.scope,
                    actorId: actor.actorId,
                    provider: input.provider,
                    operation: 'reconcile',
                    idempotencyKey,
                    requestHash,
                })
                if (started.kind !== 'started') {
                    return yield* this.replayOrConflict({
                        scope: actor.scope,
                        provider: input.provider,
                        operation: started.operation,
                        kind: started.kind,
                        idempotencyKey,
                        action: 'reconcile',
                    })
                }
                currentOperation = started.operation
                const repository = yield* RuntimeDoorProvisioningRepository
                const k8s = yield* KubernetesRuntimeDoorAdapter
                const nomad = yield* NomadRuntimeDoorAdapter
                const rows = yield* repository.listResources(
                    actor.scope.organizationId,
                    actor.scope.deploymentId,
                    input.provider
                )
                for (const row of rows) {
                    if (!rowScopeMatches(row, actor.scope)) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'mapping_scope_mismatch',
                                `Runtime resource mapping '${row.id}' does not belong to the verified deployment scope`,
                                {
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                }
                let k8sConfig: KubernetesClusterConfig | null = null
                let nomadConfig: NomadRuntimeConfig | null = null
                let namespace = ''
                let clusterId = ''
                if (input.provider === 'kubernetes') {
                    const resolved = yield* this.resolveKubernetesPlacement(
                        {
                            clusterId: input.clusterId,
                            namespace: input.namespace,
                        },
                        k8s
                    )
                    k8sConfig = resolved.config
                    namespace = resolved.namespace
                    clusterId = resolved.clusterId
                } else {
                    const resolved = yield* this.resolveNomadPlacement(
                        {
                            namespace: input.namespace,
                            datacenter: input.datacenter,
                        },
                        nomad
                    )
                    nomadConfig = resolved.config
                    namespace = resolved.namespace
                }
                const updatedRows: DeploymentRuntimeResourceRecord[] = []
                for (const row of rows) {
                    if (
                        row.namespace !== namespace ||
                        row.clusterId !== clusterId ||
                        row.provider !== input.provider
                    ) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'namespace_not_allowed',
                                `Runtime resource mapping '${row.resourceName}' is bound to ${row.clusterId === '' ? 'default' : row.clusterId}/${row.namespace}, not ${clusterId === '' ? 'default' : clusterId}/${namespace}`,
                                {
                                    dependency:
                                        input.provider === 'kubernetes'
                                            ? 'kubernetes-namespace'
                                            : 'NOMAD_NAMESPACE',
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    pendingRow = row
                    let observation: RuntimeResourceObservation
                    if (input.provider === 'kubernetes') {
                        if (k8sConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Kubernetes reconcile requires a resolved configuration'
                                )
                            )
                        }
                        const apiKind = kubernetesResourceKindOf(
                            row.resourceKind
                        )
                        if (apiKind === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'unsupported',
                                    `Kubernetes reconcile cannot read resource kind '${row.resourceKind}'`
                                )
                            )
                        }
                        const body = yield* k8s.getResource({
                            config: k8sConfig,
                            namespace,
                            kind: apiKind,
                            name: row.resourceName,
                        })
                        if (body !== null) {
                            try {
                                assertOwnershipLabels({
                                    existingLabels:
                                        labelsOfKubernetesBody(body),
                                    scope: actor.scope,
                                    provider: 'kubernetes',
                                    resourceKind: row.resourceKind,
                                    resourceName: row.resourceName,
                                })
                            } catch (error) {
                                const fields = failureFieldsOf(error)
                                const refused = yield* repository
                                    .updateResource(
                                        actor.scope.organizationId,
                                        row.id,
                                        row.revision,
                                        {
                                            status: 'refused',
                                            lastError: fields.reason.slice(
                                                0,
                                                2000
                                            ),
                                            refusalCode: fields.refusalCode,
                                            dependency: fields.dependency,
                                            manualPath: fields.manualPath,
                                            lastSyncedAt:
                                                new Date().toISOString(),
                                        }
                                    )
                                    .pipe(Effect.orElseSucceed(() => null))
                                if (refused !== null) {
                                    updatedRows.push(refused)
                                }
                                pendingRow = null
                                return yield* Effect.fail(error)
                            }
                        }
                        observation = parseKubernetesResourceStatus(
                            row.resourceKind,
                            body
                        )
                    } else {
                        if (nomadConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Nomad reconcile requires a resolved configuration'
                                )
                            )
                        }
                        const job = yield* nomad.getJob({
                            config: nomadConfig,
                            jobId: row.resourceName,
                        })
                        if (job === null) {
                            observation = parseNomadRuntimeStatus({
                                job: null,
                                allocations: [],
                                deployment: null,
                            })
                        } else {
                            try {
                                assertOwnershipLabels({
                                    existingLabels: nomadJobMeta(job),
                                    scope: actor.scope,
                                    provider: 'nomad',
                                    resourceKind: 'nomad_job',
                                    resourceName: row.resourceName,
                                })
                            } catch (error) {
                                const fields = failureFieldsOf(error)
                                const refused = yield* repository
                                    .updateResource(
                                        actor.scope.organizationId,
                                        row.id,
                                        row.revision,
                                        {
                                            status: 'refused',
                                            lastError: fields.reason.slice(
                                                0,
                                                2000
                                            ),
                                            refusalCode: fields.refusalCode,
                                            dependency: fields.dependency,
                                            manualPath: fields.manualPath,
                                            lastSyncedAt:
                                                new Date().toISOString(),
                                        }
                                    )
                                    .pipe(Effect.orElseSucceed(() => null))
                                if (refused !== null) {
                                    updatedRows.push(refused)
                                }
                                pendingRow = null
                                return yield* Effect.fail(error)
                            }
                            const deployment = yield* nomad.getJobDeployment({
                                config: nomadConfig,
                                jobId: row.resourceName,
                            })
                            const allocations = yield* nomad.listAllocations({
                                config: nomadConfig,
                                jobId: row.resourceName,
                            })
                            observation = parseNomadRuntimeStatus({
                                job,
                                allocations,
                                deployment,
                            })
                        }
                    }
                    const failedObserved = observation.status === 'failed'
                    const updated = yield* repository
                        .updateResource(
                            actor.scope.organizationId,
                            row.id,
                            row.revision,
                            {
                                externalUid: observation.externalUid,
                                externalGeneration:
                                    observation.externalGeneration,
                                externalVersion: observation.externalVersion,
                                status: observation.status,
                                lastError: observation.lastError,
                                refusalCode: failedObserved
                                    ? 'upstream_failed'
                                    : null,
                                dependency: null,
                                manualPath: failedObserved
                                    ? input.provider === 'kubernetes'
                                        ? KUBERNETES_MANUAL_PATH
                                        : NOMAD_MANUAL_PATH
                                    : null,
                                lastSyncedAt: new Date().toISOString(),
                            }
                        )
                        .pipe(Effect.orElseSucceed(() => null))
                    if (updated === null) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'revision_conflict',
                                `Runtime resource mapping '${row.resourceName}' changed during reconcile`
                            )
                        )
                    }
                    pendingRow = null
                    updatedRows.push(updated)
                }
                const finished = yield* this.completeOperation({
                    scope: actor.scope,
                    operation: started.operation,
                    externalUid: updatedRows[0]?.externalUid ?? null,
                    externalName: updatedRows[0]?.resourceName ?? null,
                    detail: {
                        provider: input.provider,
                        operation: 'reconcile',
                        clusterId,
                        namespace,
                        resources: updatedRows.map((row) => ({
                            resourceKind: row.resourceKind,
                            resourceName: row.resourceName,
                            status: row.status,
                            externalUid: row.externalUid,
                            externalGeneration: row.externalGeneration,
                            externalVersion: row.externalVersion,
                        })),
                    },
                })
                return resultFromOperation({
                    operation: finished,
                    resources: updatedRows,
                    idempotentReplay: false,
                    persisted: true,
                })
            })
            return run.pipe(
                Effect.catch((error) =>
                    Effect.gen({ self: this }, function* () {
                        const activeScope = scope as RuntimeDoorScope | null
                        const operation =
                            currentOperation as DeploymentRuntimeOperationRecord | null
                        if (activeScope === null || operation === null) {
                            return syntheticRefusal(error)
                        }
                        const fields = failureFieldsOf(error)
                        if (pendingRow !== null) {
                            const repository =
                                yield* RuntimeDoorProvisioningRepository
                            yield* repository
                                .updateResource(
                                    activeScope.organizationId,
                                    pendingRow.id,
                                    pendingRow.revision,
                                    {
                                        status: 'unknown',
                                        lastError: fields.reason.slice(0, 2000),
                                        refusalCode: fields.refusalCode,
                                        dependency: fields.dependency,
                                        manualPath: fields.manualPath,
                                        lastSyncedAt: new Date().toISOString(),
                                    }
                                )
                                .pipe(Effect.ignore)
                        }
                        const failed = yield* this.failOperation({
                            scope: activeScope,
                            operation,
                            error,
                        })
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const resources = yield* repository
                            .listResources(
                                activeScope.organizationId,
                                activeScope.deploymentId,
                                input.provider
                            )
                            .pipe(Effect.orElseSucceed(() => []))
                        return resultFromOperation({
                            operation: failed,
                            resources,
                            idempotentReplay: false,
                            persisted: true,
                        })
                    })
                )
            ) as Effect.Effect<
                DeploymentProvisioningResult,
                never,
                RuntimeDoorProvisioningServiceRequirements
            >
        }

        deleteDeployment(
            input: DeleteDeploymentInput
        ): ReturnType<RuntimeDoorProvisioningServiceShape['deleteDeployment']> {
            let scope: RuntimeDoorScope | null = null
            let currentOperation: DeploymentRuntimeOperationRecord | null = null
            let pendingRow: DeploymentRuntimeResourceRecord | null = null
            const run = Effect.gen({ self: this }, function* () {
                const actor = yield* pureRule(() =>
                    normalizeScopeAndActor(input)
                )
                scope = actor.scope
                const idempotencyKey = yield* pureRule(() =>
                    normalizeIdempotencyKey(
                        input.idempotencyKey ?? randomUUID()
                    )
                )
                const requestHash = requestHashOf({
                    operation: 'delete',
                    deploymentId: actor.scope.deploymentId,
                    provider: input.provider,
                    payload: {
                        provider: input.provider,
                        clusterId: input.clusterId ?? '',
                        namespace: input.namespace ?? '',
                        datacenter: input.datacenter ?? '',
                    },
                })
                const started = yield* this.startOperation({
                    scope: actor.scope,
                    actorId: actor.actorId,
                    provider: input.provider,
                    operation: 'delete',
                    idempotencyKey,
                    requestHash,
                })
                if (started.kind !== 'started') {
                    return yield* this.replayOrConflict({
                        scope: actor.scope,
                        provider: input.provider,
                        operation: started.operation,
                        kind: started.kind,
                        idempotencyKey,
                        action: 'delete',
                    })
                }
                currentOperation = started.operation
                const repository = yield* RuntimeDoorProvisioningRepository
                const k8s = yield* KubernetesRuntimeDoorAdapter
                const nomad = yield* NomadRuntimeDoorAdapter
                const rows = yield* repository.listResources(
                    actor.scope.organizationId,
                    actor.scope.deploymentId,
                    input.provider
                )
                for (const row of rows) {
                    if (!rowScopeMatches(row, actor.scope)) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'mapping_scope_mismatch',
                                `Runtime resource mapping '${row.id}' does not belong to the verified deployment scope`,
                                {
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                }
                let k8sConfig: KubernetesClusterConfig | null = null
                let nomadConfig: NomadRuntimeConfig | null = null
                let namespace = ''
                let clusterId = ''
                if (input.provider === 'kubernetes') {
                    const resolved = yield* this.resolveKubernetesPlacement(
                        {
                            clusterId: input.clusterId,
                            namespace: input.namespace,
                        },
                        k8s
                    )
                    k8sConfig = resolved.config
                    namespace = resolved.namespace
                    clusterId = resolved.clusterId
                } else {
                    const resolved = yield* this.resolveNomadPlacement(
                        {
                            namespace: input.namespace,
                            datacenter: input.datacenter,
                        },
                        nomad
                    )
                    nomadConfig = resolved.config
                    namespace = resolved.namespace
                }
                const deleted: DeploymentRuntimeResourceRecord[] = []
                for (const row of [...rows].reverse()) {
                    if (row.status === 'deleted') {
                        deleted.push(row)
                        continue
                    }
                    if (
                        row.namespace !== namespace ||
                        row.clusterId !== clusterId ||
                        row.provider !== input.provider
                    ) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'namespace_not_allowed',
                                `Runtime resource mapping '${row.resourceName}' is bound to namespace '${row.namespace}', not '${namespace}'`,
                                {
                                    dependency:
                                        input.provider === 'kubernetes'
                                            ? 'kubernetes-namespace'
                                            : 'NOMAD_NAMESPACE',
                                    manualPath:
                                        input.provider === 'kubernetes'
                                            ? KUBERNETES_MANUAL_PATH
                                            : NOMAD_MANUAL_PATH,
                                }
                            )
                        )
                    }
                    pendingRow = row
                    if (input.provider === 'kubernetes') {
                        if (k8sConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Kubernetes delete requires a resolved configuration'
                                )
                            )
                        }
                        const apiKind = kubernetesResourceKindOf(
                            row.resourceKind
                        )
                        if (apiKind === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'unsupported',
                                    `Kubernetes delete cannot remove resource kind '${row.resourceKind}'`
                                )
                            )
                        }
                        const existing = yield* k8s.getResource({
                            config: k8sConfig,
                            namespace,
                            kind: apiKind,
                            name: row.resourceName,
                        })
                        if (existing !== null) {
                            try {
                                assertOwnershipLabels({
                                    existingLabels:
                                        labelsOfKubernetesBody(existing),
                                    scope: actor.scope,
                                    provider: 'kubernetes',
                                    resourceKind: row.resourceKind,
                                    resourceName: row.resourceName,
                                })
                            } catch (error) {
                                const fields = failureFieldsOf(error)
                                const refused = yield* repository
                                    .updateResource(
                                        actor.scope.organizationId,
                                        row.id,
                                        row.revision,
                                        {
                                            status: 'refused',
                                            lastError: fields.reason.slice(
                                                0,
                                                2000
                                            ),
                                            refusalCode: fields.refusalCode,
                                            dependency: fields.dependency,
                                            manualPath: fields.manualPath,
                                            lastSyncedAt:
                                                new Date().toISOString(),
                                        }
                                    )
                                    .pipe(Effect.orElseSucceed(() => null))
                                if (refused !== null) deleted.push(refused)
                                pendingRow = null
                                return yield* Effect.fail(error)
                            }
                            yield* k8s.deleteResource({
                                config: k8sConfig,
                                namespace,
                                kind: apiKind,
                                name: row.resourceName,
                                uid: uidOfKubernetesBody(existing),
                            })
                        }
                    } else {
                        if (nomadConfig === null) {
                            return yield* Effect.fail(
                                provisioningRefused(
                                    'invalid_config',
                                    'Nomad delete requires a resolved configuration'
                                )
                            )
                        }
                        const job = yield* nomad.getJob({
                            config: nomadConfig,
                            jobId: row.resourceName,
                        })
                        if (job !== null) {
                            try {
                                assertOwnershipLabels({
                                    existingLabels: nomadJobMeta(job),
                                    scope: actor.scope,
                                    provider: 'nomad',
                                    resourceKind: 'nomad_job',
                                    resourceName: row.resourceName,
                                })
                            } catch (error) {
                                const fields = failureFieldsOf(error)
                                const refused = yield* repository
                                    .updateResource(
                                        actor.scope.organizationId,
                                        row.id,
                                        row.revision,
                                        {
                                            status: 'refused',
                                            lastError: fields.reason.slice(
                                                0,
                                                2000
                                            ),
                                            refusalCode: fields.refusalCode,
                                            dependency: fields.dependency,
                                            manualPath: fields.manualPath,
                                            lastSyncedAt:
                                                new Date().toISOString(),
                                        }
                                    )
                                    .pipe(Effect.orElseSucceed(() => null))
                                if (refused !== null) deleted.push(refused)
                                pendingRow = null
                                return yield* Effect.fail(error)
                            }
                            yield* nomad.deleteJob({
                                config: nomadConfig,
                                jobId: row.resourceName,
                                purge: true,
                            })
                        }
                    }
                    const updated = yield* repository
                        .updateResource(
                            actor.scope.organizationId,
                            row.id,
                            row.revision,
                            {
                                status: 'deleted',
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                manualPath: null,
                                lastSyncedAt: new Date().toISOString(),
                            }
                        )
                        .pipe(Effect.orElseSucceed(() => null))
                    if (updated === null) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'revision_conflict',
                                `Runtime resource mapping '${row.resourceName}' changed during delete`
                            )
                        )
                    }
                    pendingRow = null
                    deleted.push(updated)
                }
                const finished = yield* this.completeOperation({
                    scope: actor.scope,
                    operation: started.operation,
                    externalUid: null,
                    externalName: null,
                    detail: {
                        provider: input.provider,
                        operation: 'delete',
                        clusterId,
                        namespace,
                        resources: deleted.map((row) => ({
                            resourceKind: row.resourceKind,
                            resourceName: row.resourceName,
                            status: row.status,
                        })),
                    },
                })
                return resultFromOperation({
                    operation: finished,
                    resources: deleted,
                    idempotentReplay: false,
                    persisted: true,
                })
            })
            return run.pipe(
                Effect.catch((error) =>
                    Effect.gen({ self: this }, function* () {
                        const activeScope = scope as RuntimeDoorScope | null
                        const operation =
                            currentOperation as DeploymentRuntimeOperationRecord | null
                        if (activeScope === null || operation === null) {
                            return syntheticRefusal(error)
                        }
                        const fields = failureFieldsOf(error)
                        if (pendingRow !== null) {
                            const repository =
                                yield* RuntimeDoorProvisioningRepository
                            yield* repository
                                .updateResource(
                                    activeScope.organizationId,
                                    pendingRow.id,
                                    pendingRow.revision,
                                    {
                                        status: 'failed',
                                        lastError: fields.reason.slice(0, 2000),
                                        refusalCode: fields.refusalCode,
                                        dependency: fields.dependency,
                                        manualPath: fields.manualPath,
                                        lastSyncedAt: new Date().toISOString(),
                                    }
                                )
                                .pipe(Effect.ignore)
                        }
                        const failed = yield* this.failOperation({
                            scope: activeScope,
                            operation,
                            error,
                        })
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const resources = yield* repository
                            .listResources(
                                activeScope.organizationId,
                                activeScope.deploymentId,
                                input.provider
                            )
                            .pipe(Effect.orElseSucceed(() => []))
                        return resultFromOperation({
                            operation: failed,
                            resources,
                            idempotentReplay: false,
                            persisted: true,
                        })
                    })
                )
            ) as Effect.Effect<
                DeploymentProvisioningResult,
                never,
                RuntimeDoorProvisioningServiceRequirements
            >
        }

        private upsertRuntimeDoorRow(input: {
            readonly provider: RuntimeDoorProvider
            readonly clusterId: string
            readonly namespace: string
            readonly resourceKind: 'daemonset' | 'configmap' | 'host_volume'
            readonly resourceName: string
            readonly specHash: string
            readonly status: RuntimeDoorProvisioningRecord['status']
            readonly externalUid?: string | null
            readonly externalGeneration?: number | null
            readonly externalVersion?: string | null
            readonly lastError: string | null
            readonly refusalCode: string | null
            readonly dependency: string | null
            readonly manualPath: string | null
            readonly lastSyncedAt: string | null
        }): Effect.Effect<RuntimeDoorProvisioningRecord, unknown, RepoReq> {
            return Effect.gen(function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const existing = yield* repository.findRuntimeDoorProvisioning({
                    provider: input.provider,
                    clusterId: input.clusterId,
                    namespace: input.namespace,
                    resourceKind: input.resourceKind,
                    resourceName: input.resourceName,
                })
                if (existing !== null) {
                    const patch: RuntimeDoorProvisioningPatch = {
                        ...(input.externalUid === undefined
                            ? {}
                            : { externalUid: input.externalUid }),
                        ...(input.externalGeneration === undefined
                            ? {}
                            : {
                                  externalGeneration: input.externalGeneration,
                              }),
                        ...(input.externalVersion === undefined
                            ? {}
                            : { externalVersion: input.externalVersion }),
                        specHash: input.specHash,
                        status: input.status,
                        lastError: input.lastError,
                        refusalCode: input.refusalCode,
                        dependency: input.dependency,
                        manualPath: input.manualPath,
                        lastSyncedAt: input.lastSyncedAt,
                    }
                    const updated =
                        yield* repository.updateRuntimeDoorProvisioning(
                            existing.id,
                            existing.revision,
                            patch
                        )
                    if (updated !== null) return updated
                    const refreshed =
                        yield* repository.findRuntimeDoorProvisioning({
                            provider: input.provider,
                            clusterId: input.clusterId,
                            namespace: input.namespace,
                            resourceKind: input.resourceKind,
                            resourceName: input.resourceName,
                        })
                    if (refreshed !== null) {
                        const retried =
                            yield* repository.updateRuntimeDoorProvisioning(
                                refreshed.id,
                                refreshed.revision,
                                patch
                            )
                        if (retried !== null) return retried
                    }
                    return yield* Effect.fail(
                        provisioningRefused(
                            'revision_conflict',
                            `Runtime door provisioning '${input.resourceKind}/${input.resourceName}' changed while it was being updated; retry the mutation`,
                            {
                                manualPath:
                                    input.provider === 'kubernetes'
                                        ? KUBERNETES_RUNTIME_DOOR_MANUAL_PATH
                                        : NOMAD_RUNTIME_DOOR_MANUAL_PATH,
                                details: {
                                    provider: input.provider,
                                    clusterId: input.clusterId,
                                    namespace: input.namespace,
                                    resourceKind: input.resourceKind,
                                    resourceName: input.resourceName,
                                },
                            }
                        )
                    )
                }
                const inserted = yield* repository
                    .insertRuntimeDoorProvisioning({
                        id: randomUUID(),
                        provider: input.provider,
                        clusterId: input.clusterId,
                        namespace: input.namespace,
                        resourceKind: input.resourceKind,
                        resourceName: input.resourceName,
                        externalUid: input.externalUid ?? null,
                        externalGeneration: input.externalGeneration ?? null,
                        externalVersion: input.externalVersion ?? null,
                        specHash: input.specHash,
                        status: input.status,
                        lastError: input.lastError,
                        refusalCode: input.refusalCode,
                        dependency: input.dependency,
                        manualPath: input.manualPath,
                        lastSyncedAt: input.lastSyncedAt,
                    })
                    .pipe(
                        Effect.matchEffect({
                            onSuccess: (row) =>
                                Effect.succeed({ ok: true as const, row }),
                            onFailure: (error) =>
                                Effect.succeed({ ok: false as const, error }),
                        })
                    )
                if (inserted.ok) return inserted.row
                if (tagOf(inserted.error) !== 'RuntimeConflict') {
                    return yield* Effect.fail(inserted.error)
                }
                const after = yield* repository.findRuntimeDoorProvisioning({
                    provider: input.provider,
                    clusterId: input.clusterId,
                    namespace: input.namespace,
                    resourceKind: input.resourceKind,
                    resourceName: input.resourceName,
                })
                if (after === null) {
                    return yield* Effect.fail(inserted.error)
                }
                return after
            })
        }

        provisionRuntimeDoor(
            input: ProvisionRuntimeDoorInput
        ): ReturnType<
            RuntimeDoorProvisioningServiceShape['provisionRuntimeDoor']
        > {
            const run = Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const k8s = yield* KubernetesRuntimeDoorAdapter
                const nomad = yield* NomadRuntimeDoorAdapter
                if (input.provider === 'nomad') {
                    const outcome = yield* nomad.runtimeDoorHostVolume(
                        input.namespace
                    )
                    const row = yield* this.upsertRuntimeDoorRow({
                        provider: 'nomad',
                        clusterId: '',
                        namespace: outcome.namespace,
                        resourceKind: 'host_volume',
                        resourceName: outcome.resourceName,
                        specHash: outcome.specHash,
                        status: 'refused',
                        externalUid: null,
                        externalGeneration: null,
                        externalVersion: null,
                        lastError: outcome.lastError,
                        refusalCode: outcome.refusalCode,
                        dependency: outcome.dependency,
                        manualPath: outcome.manualPath,
                        lastSyncedAt: new Date().toISOString(),
                    })
                    return runtimeDoorResult({
                        status: 'refused',
                        resources: [row],
                        refusalCode: outcome.refusalCode,
                        dependency: outcome.dependency,
                        manualPath: outcome.manualPath,
                        reason: outcome.lastError,
                    })
                }
                const rawClusterId = input.clusterId?.trim() ?? ''
                if (rawClusterId === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'kubernetes-cluster-id',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: 'Kubernetes runtime door provisioning requires clusterId',
                        })
                    )
                }
                const clusterId = yield* pureRule(() =>
                    validatePlacementId(rawClusterId, 'clusterId')
                )
                const config = yield* k8s.resolveConfig(clusterId)
                const namespace = yield* pureRule(() =>
                    boundKubernetesNamespace({
                        boundNamespace: config.namespace,
                        requestedNamespace: input.namespace,
                    })
                )
                const resourceName = KUBERNETES_RUNTIME_DOOR_NAME
                const baseSpecHash = specHashOf({
                    provider: 'kubernetes',
                    resourceKind: 'runtime_door',
                    namespace,
                    hostPathConfigured: true,
                })
                const hostPath = yield* k8s.resolveRuntimeDoorHostPath().pipe(
                    Effect.tapError((error) => {
                        const fields = failureFieldsOf(error)
                        return this.upsertRuntimeDoorRow({
                            provider: 'kubernetes',
                            clusterId,
                            namespace,
                            resourceKind: 'daemonset',
                            resourceName,
                            specHash: baseSpecHash,
                            status: 'refused',
                            lastError: fields.reason.slice(0, 2000),
                            refusalCode: fields.refusalCode,
                            dependency:
                                fields.dependency ??
                                'kubernetes-runtime-door-host-path',
                            manualPath:
                                fields.manualPath ??
                                KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                            lastSyncedAt: new Date().toISOString(),
                        }).pipe(Effect.ignore)
                    })
                )
                const safeHostPath = yield* pureRule(() =>
                    validateRuntimeDoorHostPath(hostPath)
                ).pipe(
                    Effect.tapError((error) => {
                        const fields = failureFieldsOf(error)
                        return this.upsertRuntimeDoorRow({
                            provider: 'kubernetes',
                            clusterId,
                            namespace,
                            resourceKind: 'daemonset',
                            resourceName,
                            specHash: baseSpecHash,
                            status: 'refused',
                            lastError: fields.reason.slice(0, 2000),
                            refusalCode: fields.refusalCode,
                            dependency:
                                fields.dependency ??
                                'kubernetes-runtime-door-host-path',
                            manualPath:
                                fields.manualPath ??
                                KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                            lastSyncedAt: new Date().toISOString(),
                        }).pipe(Effect.ignore)
                    })
                )
                let manifests: {
                    readonly daemonSet: Record<string, unknown>
                    readonly configMap: Record<string, unknown>
                }
                try {
                    manifests = decorateRuntimeDoorManifests(
                        buildKubernetesRuntimeDoorManifests({
                            namespace,
                            hostPath: safeHostPath,
                        })
                    )
                } catch (error) {
                    const refusal = provisioningRefused(
                        'runtime_door_invalid',
                        messageOf(error),
                        {
                            dependency: 'kubernetes-runtime-door-host-path',
                            manualPath: KUBERNETES_RUNTIME_DOOR_MANUAL_PATH,
                        }
                    )
                    const fields = failureFieldsOf(refusal)
                    yield* this.upsertRuntimeDoorRow({
                        provider: 'kubernetes',
                        clusterId,
                        namespace,
                        resourceKind: 'daemonset',
                        resourceName,
                        specHash: baseSpecHash,
                        status: 'refused',
                        lastError: fields.reason.slice(0, 2000),
                        refusalCode: fields.refusalCode,
                        dependency: fields.dependency,
                        manualPath: fields.manualPath,
                        lastSyncedAt: new Date().toISOString(),
                    }).pipe(Effect.ignore)
                    return yield* Effect.fail(refusal)
                }
                const planned = [
                    {
                        resourceKind: 'configmap' as const,
                        apiKind: 'configmaps' as const,
                        resourceName,
                        manifest: manifests.configMap,
                        specHash: specHashOf(manifests.configMap),
                    },
                    {
                        resourceKind: 'daemonset' as const,
                        apiKind: 'daemonsets' as const,
                        resourceName,
                        manifest: manifests.daemonSet,
                        specHash: specHashOf(manifests.daemonSet),
                    },
                ]
                const rows: RuntimeDoorProvisioningRecord[] = []
                let pending: {
                    readonly row: RuntimeDoorProvisioningRecord
                    readonly planned: (typeof planned)[number]
                } | null = null
                const inner = Effect.gen({ self: this }, function* () {
                    for (const item of planned) {
                        const existing =
                            yield* repository.findRuntimeDoorProvisioning({
                                provider: 'kubernetes',
                                clusterId,
                                namespace,
                                resourceKind: item.resourceKind,
                                resourceName: item.resourceName,
                            })
                        if (
                            existing !== null &&
                            existing.specHash === item.specHash &&
                            existing.status === 'active'
                        ) {
                            rows.push(existing)
                            continue
                        }
                        const startedRow =
                            existing ??
                            (yield* this.upsertRuntimeDoorRow({
                                provider: 'kubernetes',
                                clusterId,
                                namespace,
                                resourceKind: item.resourceKind,
                                resourceName: item.resourceName,
                                specHash: item.specHash,
                                status: 'pending',
                                lastError: null,
                                refusalCode: null,
                                dependency: null,
                                manualPath: null,
                                lastSyncedAt: null,
                            }))
                        pending = { row: startedRow, planned: item }
                        const existingBody = yield* k8s.getResource({
                            config,
                            namespace,
                            kind: item.apiKind,
                            name: item.resourceName,
                        })
                        if (existingBody !== null) {
                            try {
                                assertRuntimeDoorOwnership({
                                    existingLabels:
                                        labelsOfKubernetesBody(existingBody),
                                    resourceKind: item.resourceKind,
                                    resourceName: item.resourceName,
                                })
                            } catch (error) {
                                const fields = failureFieldsOf(error)
                                const refused =
                                    yield* this.upsertRuntimeDoorRow({
                                        provider: 'kubernetes',
                                        clusterId,
                                        namespace,
                                        resourceKind: item.resourceKind,
                                        resourceName: item.resourceName,
                                        specHash: item.specHash,
                                        status: 'refused',
                                        lastError: fields.reason.slice(0, 2000),
                                        refusalCode: fields.refusalCode,
                                        dependency: fields.dependency,
                                        manualPath: fields.manualPath,
                                        lastSyncedAt: new Date().toISOString(),
                                    })
                                rows.push(refused)
                                pending = null
                                return yield* Effect.fail(error)
                            }
                        }
                        const applied = yield* k8s.applyResource({
                            config,
                            namespace,
                            kind: item.apiKind,
                            manifest: item.manifest,
                        })
                        const observation = parseKubernetesResourceStatus(
                            item.resourceKind === 'configmap'
                                ? 'config_map'
                                : 'daemonset',
                            applied.body ?? syntheticAppliedBody(applied)
                        )
                        const failedObserved = observation.status === 'failed'
                        const updated = yield* this.upsertRuntimeDoorRow({
                            provider: 'kubernetes',
                            clusterId,
                            namespace,
                            resourceKind: item.resourceKind,
                            resourceName: item.resourceName,
                            specHash: item.specHash,
                            status: observation.status,
                            externalUid: observation.externalUid ?? applied.uid,
                            externalGeneration:
                                observation.externalGeneration ??
                                applied.generation,
                            externalVersion:
                                observation.externalVersion ??
                                applied.resourceVersion,
                            lastError: observation.lastError,
                            refusalCode: failedObserved
                                ? 'upstream_failed'
                                : null,
                            dependency: null,
                            manualPath: failedObserved
                                ? KUBERNETES_RUNTIME_DOOR_MANUAL_PATH
                                : null,
                            lastSyncedAt: new Date().toISOString(),
                        })
                        rows.push(updated)
                        pending = null
                        if (failedObserved) {
                            return yield* Effect.fail(
                                upstreamFailed({
                                    provider: 'kubernetes',
                                    operation: `provision runtime door ${item.resourceKind}`,
                                    status: null,
                                    reason:
                                        observation.lastError ??
                                        `Kubernetes ${item.resourceKind} '${item.resourceName}' reported a failed status`,
                                })
                            )
                        }
                    }
                    return runtimeDoorResult({
                        status: 'succeeded',
                        resources: rows,
                    })
                })
                return yield* inner.pipe(
                    Effect.catch((error) =>
                        Effect.gen({ self: this }, function* () {
                            const active = pending as {
                                readonly row: RuntimeDoorProvisioningRecord
                                readonly planned: (typeof planned)[number]
                            } | null
                            if (active !== null) {
                                const fields = failureFieldsOf(error)
                                const updated =
                                    yield* this.upsertRuntimeDoorRow({
                                        provider: 'kubernetes',
                                        clusterId,
                                        namespace,
                                        resourceKind:
                                            active.planned.resourceKind,
                                        resourceName:
                                            active.planned.resourceName,
                                        specHash: active.planned.specHash,
                                        status: fields.status,
                                        lastError: fields.reason.slice(0, 2000),
                                        refusalCode: fields.refusalCode,
                                        dependency: fields.dependency,
                                        manualPath: fields.manualPath,
                                        lastSyncedAt: new Date().toISOString(),
                                    })
                                rows.push(updated)
                            }
                            const result = runtimeDoorFailureResult(error, rows)
                            return result
                        })
                    )
                )
            })
            return run.pipe(
                Effect.catch((error) =>
                    Effect.gen({ self: this }, function* () {
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const resources = yield* repository
                            .listRuntimeDoorProvisionings(
                                input.provider === 'nomad'
                                    ? { provider: 'nomad' }
                                    : {
                                          provider: 'kubernetes',
                                          ...(input.clusterId === undefined
                                              ? {}
                                              : { clusterId: input.clusterId }),
                                      }
                            )
                            .pipe(Effect.orElseSucceed(() => []))
                        return runtimeDoorFailureResult(error, resources)
                    })
                )
            ) as Effect.Effect<
                RuntimeDoorProvisioningResult,
                never,
                RuntimeDoorProvisioningServiceRequirements
            >
        }

        reconcileRuntimeDoor(
            input: ReconcileRuntimeDoorInput
        ): ReturnType<
            RuntimeDoorProvisioningServiceShape['reconcileRuntimeDoor']
        > {
            let pendingRow: RuntimeDoorProvisioningRecord | null = null
            let boundNamespace: string | null = null
            let boundClusterId: string | null = null
            const run = Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeDoorProvisioningRepository
                const k8s = yield* KubernetesRuntimeDoorAdapter
                const nomad = yield* NomadRuntimeDoorAdapter
                if (input.provider === 'nomad') {
                    const rows = yield* repository.listRuntimeDoorProvisionings(
                        {
                            provider: 'nomad',
                            ...(input.namespace === undefined
                                ? {}
                                : { namespace: input.namespace }),
                        }
                    )
                    const refreshed: RuntimeDoorProvisioningRecord[] = []
                    let reconciled = 0
                    for (const row of rows) {
                        if (row.resourceKind !== 'host_volume') {
                            refreshed.push(row)
                            continue
                        }
                        const namespace = yield* pureRule(() =>
                            boundNomadNamespace({
                                configuredNamespace: row.namespace,
                                requestedNamespace: input.namespace,
                            })
                        )
                        const refusal = nomadHostVolumeRefusal({ namespace })
                        const next = yield* this.upsertRuntimeDoorRow({
                            provider: 'nomad',
                            clusterId: '',
                            namespace: row.namespace,
                            resourceKind: 'host_volume',
                            resourceName: row.resourceName,
                            specHash: row.specHash,
                            status: 'refused',
                            externalUid: null,
                            externalGeneration: null,
                            externalVersion: null,
                            lastError: row.lastError ?? refusal.reason,
                            refusalCode: refusal.refusalCode,
                            dependency: refusal.dependency,
                            manualPath: refusal.manualPath,
                            lastSyncedAt: new Date().toISOString(),
                        })
                        reconciled += 1
                        refreshed.push(next)
                    }
                    if (reconciled === 0) {
                        return noRuntimeDoorResourcesResult('nomad', refreshed)
                    }
                    return runtimeDoorResult({
                        status: refreshed.every(
                            (row) =>
                                row.status === 'refused' ||
                                row.status === 'deleted'
                        )
                            ? 'refused'
                            : 'succeeded',
                        resources: refreshed,
                        refusalCode: refreshed.some(
                            (row) =>
                                row.refusalCode ===
                                'nomad_host_volume_unavailable'
                        )
                            ? 'nomad_host_volume_unavailable'
                            : null,
                        dependency: refreshed.some(
                            (row) =>
                                row.dependency === 'NOMAD_RUNTIME_HOST_VOLUME'
                        )
                            ? 'NOMAD_RUNTIME_HOST_VOLUME'
                            : null,
                        manualPath:
                            refreshed.find(
                                (row) =>
                                    row.refusalCode ===
                                    'nomad_host_volume_unavailable'
                            )?.manualPath ?? null,
                        reason:
                            refreshed.find(
                                (row) =>
                                    row.refusalCode ===
                                    'nomad_host_volume_unavailable'
                            )?.lastError ?? null,
                    })
                }
                const rawClusterId = input.clusterId?.trim() ?? ''
                if (rawClusterId === '') {
                    return yield* Effect.fail(
                        dependencyMissing({
                            dependency: 'kubernetes-cluster-id',
                            manualPath: KUBERNETES_MANUAL_PATH,
                            reason: 'Kubernetes runtime door reconcile requires clusterId',
                        })
                    )
                }
                const clusterId = yield* pureRule(() =>
                    validatePlacementId(rawClusterId, 'clusterId')
                )
                const config = yield* k8s.resolveConfig(clusterId)
                const namespace = yield* pureRule(() =>
                    boundKubernetesNamespace({
                        boundNamespace: config.namespace,
                        requestedNamespace: input.namespace,
                    })
                )
                boundClusterId = clusterId
                boundNamespace = namespace
                const rows = yield* repository.listRuntimeDoorProvisionings({
                    provider: 'kubernetes',
                    clusterId,
                    namespace,
                })
                const updatedRows: RuntimeDoorProvisioningRecord[] = []
                let reconciled = 0
                for (const row of rows) {
                    if (
                        row.resourceKind !== 'daemonset' &&
                        row.resourceKind !== 'configmap'
                    ) {
                        updatedRows.push(row)
                        continue
                    }
                    if (row.status === 'deleted') {
                        updatedRows.push(row)
                        continue
                    }
                    reconciled += 1
                    pendingRow = row
                    const apiKind =
                        row.resourceKind === 'daemonset'
                            ? ('daemonsets' as const)
                            : ('configmaps' as const)
                    const body = yield* k8s.getResource({
                        config,
                        namespace,
                        kind: apiKind,
                        name: row.resourceName,
                    })
                    if (body !== null) {
                        try {
                            assertRuntimeDoorOwnership({
                                existingLabels: labelsOfKubernetesBody(body),
                                resourceKind: row.resourceKind,
                                resourceName: row.resourceName,
                            })
                        } catch (error) {
                            const fields = failureFieldsOf(error)
                            const refused = yield* this.upsertRuntimeDoorRow({
                                provider: 'kubernetes',
                                clusterId,
                                namespace,
                                resourceKind: row.resourceKind,
                                resourceName: row.resourceName,
                                specHash: row.specHash,
                                status: 'refused',
                                externalUid: row.externalUid,
                                externalGeneration: row.externalGeneration,
                                externalVersion: row.externalVersion,
                                lastError: fields.reason.slice(0, 2000),
                                refusalCode: fields.refusalCode,
                                dependency: fields.dependency,
                                manualPath: fields.manualPath,
                                lastSyncedAt: new Date().toISOString(),
                            })
                            updatedRows.push(refused)
                            pendingRow = null
                            return yield* Effect.fail(error)
                        }
                    }
                    const observation = parseKubernetesResourceStatus(
                        row.resourceKind === 'daemonset'
                            ? 'daemonset'
                            : 'config_map',
                        body
                    )
                    const failedObserved = observation.status === 'failed'
                    const updated = yield* this.upsertRuntimeDoorRow({
                        provider: 'kubernetes',
                        clusterId,
                        namespace,
                        resourceKind: row.resourceKind,
                        resourceName: row.resourceName,
                        specHash: row.specHash,
                        status: observation.status,
                        externalUid: observation.externalUid ?? row.externalUid,
                        externalGeneration:
                            observation.externalGeneration ??
                            row.externalGeneration,
                        externalVersion:
                            observation.externalVersion ?? row.externalVersion,
                        lastError: observation.lastError,
                        refusalCode: failedObserved ? 'upstream_failed' : null,
                        dependency: null,
                        manualPath: failedObserved
                            ? KUBERNETES_RUNTIME_DOOR_MANUAL_PATH
                            : null,
                        lastSyncedAt: new Date().toISOString(),
                    })
                    pendingRow = null
                    updatedRows.push(updated)
                }
                if (reconciled === 0) {
                    return noRuntimeDoorResourcesResult(
                        'kubernetes',
                        updatedRows
                    )
                }
                return runtimeDoorResult({
                    status: 'succeeded',
                    resources: updatedRows,
                })
            })
            return run.pipe(
                Effect.catch((error) =>
                    Effect.gen({ self: this }, function* () {
                        const fields = failureFieldsOf(error)
                        if (pendingRow !== null) {
                            const row =
                                pendingRow as RuntimeDoorProvisioningRecord
                            if (
                                row.provider === 'kubernetes' &&
                                boundClusterId !== null &&
                                boundNamespace !== null
                            ) {
                                yield* this.upsertRuntimeDoorRow({
                                    provider: 'kubernetes',
                                    clusterId: boundClusterId,
                                    namespace: boundNamespace,
                                    resourceKind:
                                        row.resourceKind === 'configmap'
                                            ? 'configmap'
                                            : row.resourceKind === 'daemonset'
                                              ? 'daemonset'
                                              : 'host_volume',
                                    resourceName: row.resourceName,
                                    specHash: row.specHash,
                                    status: 'unknown',
                                    externalUid: row.externalUid,
                                    externalGeneration: row.externalGeneration,
                                    externalVersion: row.externalVersion,
                                    lastError: fields.reason.slice(0, 2000),
                                    refusalCode: fields.refusalCode,
                                    dependency: fields.dependency,
                                    manualPath: fields.manualPath,
                                    lastSyncedAt: new Date().toISOString(),
                                }).pipe(Effect.ignore)
                            }
                        }
                        const repository =
                            yield* RuntimeDoorProvisioningRepository
                        const resources = yield* repository
                            .listRuntimeDoorProvisionings(
                                input.provider === 'nomad'
                                    ? { provider: 'nomad' }
                                    : {
                                          provider: 'kubernetes',
                                          ...(boundClusterId === null
                                              ? {}
                                              : { clusterId: boundClusterId }),
                                          ...(boundNamespace === null
                                              ? {}
                                              : { namespace: boundNamespace }),
                                      }
                            )
                            .pipe(Effect.orElseSucceed(() => []))
                        return runtimeDoorFailureResult(error, resources)
                    })
                )
            ) as Effect.Effect<
                RuntimeDoorProvisioningResult,
                never,
                RuntimeDoorProvisioningServiceRequirements
            >
        }

        getDeploymentResources(
            input: GetDeploymentResourcesInput
        ): ReturnType<
            RuntimeDoorProvisioningServiceShape['getDeploymentResources']
        > {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* pureRule(() =>
                    normalizeScopeAndActor(input)
                ).pipe(
                    Effect.mapError((error) =>
                        tagOf(error) === 'RuntimeDoorProvisioningRefused'
                            ? (error as RuntimeDoorProvisioningRefused)
                            : provisioningRefused(
                                  'tenant_scope_mismatch',
                                  messageOf(error)
                              )
                    )
                )
                const repository = yield* RuntimeDoorProvisioningRepository
                const rows = yield* repository
                    .listResources(
                        actor.scope.organizationId,
                        actor.scope.deploymentId,
                        input.provider
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            provisioningRefused(
                                'invalid_config',
                                messageOf(error)
                            )
                        )
                    )
                for (const row of rows) {
                    if (!rowScopeMatches(row, actor.scope)) {
                        return yield* Effect.fail(
                            provisioningRefused(
                                'mapping_scope_mismatch',
                                `Runtime resource mapping '${row.id}' does not belong to the verified deployment scope`,
                                {
                                    manualPath:
                                        input.provider === 'nomad'
                                            ? NOMAD_MANUAL_PATH
                                            : KUBERNETES_MANUAL_PATH,
                                }
                            )
                        )
                    }
                }
                return rows
            })
        }
    }
}
