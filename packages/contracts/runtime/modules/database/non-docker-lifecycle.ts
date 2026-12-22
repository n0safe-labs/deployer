import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils/builder/core/error-builder'

/**
 * Non-Docker managed database lifecycle (Kubernetes/Nomad).
 *
 * Every mutation is a durable operation keyed by an idempotency key: the
 * runtime writes the operation ledger row before touching the provider and
 * replays a matching key instead of re-applying. A missing provider dependency
 * or an ownership/namespace refusal is persisted as a `refused` operation and
 * surfaced as a typed refusal carrying the dependency and manual path.
 */
export const managedDatabaseRuntimeProviderSchema = z.enum([
    'kubernetes',
    'nomad',
])
export type ManagedDatabaseRuntimeProvider = z.output<
    typeof managedDatabaseRuntimeProviderSchema
>

export const managedDatabaseRuntimeOperationKindSchema = z.enum([
    'provision',
    'update',
    'delete',
    'reconcile',
    'status',
])
export type ManagedDatabaseRuntimeOperationKind = z.output<
    typeof managedDatabaseRuntimeOperationKindSchema
>

export const managedDatabaseRuntimeOperationStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'refused',
])
export type ManagedDatabaseRuntimeOperationStatus = z.output<
    typeof managedDatabaseRuntimeOperationStatusSchema
>

export const managedDatabaseRuntimeResourceStatusSchema = z.enum([
    'pending',
    'provisioning',
    'active',
    'failed',
    'deleted',
    'refused',
    'unknown',
])
export type ManagedDatabaseRuntimeResourceStatus = z.output<
    typeof managedDatabaseRuntimeResourceStatusSchema
>

export const managedDatabaseRuntimeResourceSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    managedDatabaseId: z.uuid(),
    provider: managedDatabaseRuntimeProviderSchema,
    status: managedDatabaseRuntimeResourceStatusSchema,
    clusterId: z.string().nullable(),
    namespace: z.string().nullable(),
    externalName: z.string(),
    externalUid: z.string().nullable(),
    externalGeneration: z.number().int().nullable(),
    externalVolumeName: z.string().nullable(),
    specHash: z.string().nullable(),
    revision: z.number().int().min(1),
    refusalCode: z.string().nullable(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    error: z.string().nullable(),
    lastOperationId: z.uuid().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type ManagedDatabaseRuntimeResource = z.output<
    typeof managedDatabaseRuntimeResourceSchema
>

export const managedDatabaseRuntimeOperationSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    managedDatabaseId: z.uuid(),
    provider: managedDatabaseRuntimeProviderSchema,
    operation: managedDatabaseRuntimeOperationKindSchema,
    status: managedDatabaseRuntimeOperationStatusSchema,
    idempotencyKey: z.string(),
    requestHash: z.string(),
    externalName: z.string().nullable(),
    externalUid: z.string().nullable(),
    refusalCode: z.string().nullable(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    error: z.string().nullable(),
    result: z.record(z.string(), z.unknown()),
    startedAt: z.date(),
    finishedAt: z.date().nullable(),
    createdAt: z.date(),
})
export type ManagedDatabaseRuntimeOperation = z.output<
    typeof managedDatabaseRuntimeOperationSchema
>

export const managedDatabaseRuntimeOperationOutcomeSchema = z.object({
    operation: managedDatabaseRuntimeOperationSchema,
    resource: managedDatabaseRuntimeResourceSchema.nullable(),
})
export type ManagedDatabaseRuntimeOperationOutcome = z.output<
    typeof managedDatabaseRuntimeOperationOutcomeSchema
>

export const managedDatabaseNonDockerParamsSchema = z.object({
    id: z.uuid(),
})

const idempotencyKeySchema = z.string().min(1).max(200)

/** Strict so caller-supplied tenant ids or credentials are rejected, never trusted. */
export const managedDatabaseNonDockerOperationBodySchema = z
    .object({
        provider: managedDatabaseRuntimeProviderSchema,
        clusterId: z.string().trim().min(1).max(200).optional(),
        namespace: z.string().trim().min(1).max(200).optional(),
        idempotencyKey: idempotencyKeySchema.optional(),
    })
    .strict()
export type ManagedDatabaseNonDockerOperationBody = z.output<
    typeof managedDatabaseNonDockerOperationBodySchema
>

export const managedDatabaseNonDockerStatusQuerySchema = z
    .object({
        provider: managedDatabaseRuntimeProviderSchema,
        clusterId: z.string().trim().min(1).max(200).optional(),
        namespace: z.string().trim().min(1).max(200).optional(),
        idempotencyKey: idempotencyKeySchema.optional(),
    })
    .strict()
export type ManagedDatabaseNonDockerStatusQuery = z.output<
    typeof managedDatabaseNonDockerStatusQuerySchema
>

export const managedDatabaseNonDockerResourcesQuerySchema = z
    .object({
        managedDatabaseId: z.uuid().optional(),
    })
    .strict()
export type ManagedDatabaseNonDockerResourcesQuery = z.output<
    typeof managedDatabaseNonDockerResourcesQuerySchema
>

export const managedDatabaseNonDockerResourceListSchema = z.object({
    data: z.array(managedDatabaseRuntimeResourceSchema),
})
export type ManagedDatabaseNonDockerResourceList = z.output<
    typeof managedDatabaseNonDockerResourceListSchema
>

// ─── Typed refusal errors ───────────────────────────────────────────────────

export const managedDatabaseRuntimeRefusedPayloadSchema = z.object({
    code: z.string(),
    message: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})
export type ManagedDatabaseRuntimeRefusedPayload = z.output<
    typeof managedDatabaseRuntimeRefusedPayloadSchema
>

export const managedDatabaseRuntimeDependencyMissingPayloadSchema = z.object({
    code: z.literal('dependency_missing'),
    message: z.string(),
    reason: z.string(),
    dependency: z.string(),
    manualPath: z.string(),
})
export type ManagedDatabaseRuntimeDependencyMissingPayload = z.output<
    typeof managedDatabaseRuntimeDependencyMissingPayloadSchema
>

export const managedDatabaseRuntimeIdempotencyConflictPayloadSchema = z.object({
    code: z.literal('idempotency_conflict'),
    message: z.string(),
    reason: z.string(),
    operation: z.string(),
    idempotencyKey: z.string(),
})
export type ManagedDatabaseRuntimeIdempotencyConflictPayload = z.output<
    typeof managedDatabaseRuntimeIdempotencyConflictPayloadSchema
>

export const managedDatabaseRuntimeStoreUnavailablePayloadSchema = z.object({
    code: z.literal('store_unavailable'),
    message: z.string(),
    reason: z.string(),
})
export type ManagedDatabaseRuntimeStoreUnavailablePayload = z.output<
    typeof managedDatabaseRuntimeStoreUnavailablePayloadSchema
>

export const MANAGED_DATABASE_RUNTIME_REFUSED_CODE =
    'MANAGED_DATABASE_RUNTIME_REFUSED'
export const MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING_CODE =
    'MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING'
export const MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT_CODE =
    'MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT'
export const MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE_CODE =
    'MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE'

export function managedDatabaseRuntimeRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(MANAGED_DATABASE_RUNTIME_REFUSED_CODE)
        .message('Managed database runtime request was refused')
        .status(400)
        .data(managedDatabaseRuntimeRefusedPayloadSchema)
}

export function managedDatabaseRuntimeDependencyMissingError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING_CODE)
        .message('Managed database runtime dependency is missing')
        .status(424)
        .data(managedDatabaseRuntimeDependencyMissingPayloadSchema)
}

export function managedDatabaseRuntimeIdempotencyConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT_CODE)
        .message('Idempotency key was reused with a different request')
        .status(409)
        .data(managedDatabaseRuntimeIdempotencyConflictPayloadSchema)
}

export function managedDatabaseRuntimeStoreUnavailableError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE_CODE)
        .message('Managed database runtime store is unavailable')
        .status(503)
        .data(managedDatabaseRuntimeStoreUnavailablePayloadSchema)
}

const operationOps = standard.zod(
    managedDatabaseRuntimeOperationOutcomeSchema,
    'managedDatabaseRuntimeOperation'
)
const resourceOps = standard.zod(
    managedDatabaseNonDockerResourceListSchema,
    'managedDatabaseNonDockerResourceList'
)

const nonDockerErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    managedDatabaseRuntimeRefusedError(e),
    managedDatabaseRuntimeDependencyMissingError(e),
    managedDatabaseRuntimeIdempotencyConflictError(e),
    managedDatabaseRuntimeStoreUnavailableError(e),
]

export const managedDatabaseNonDockerProvisionContract = operationOps
    .create()
    .path('/{id}/non-docker/provision')
    .input((b) =>
        b
            .params(managedDatabaseNonDockerParamsSchema)
            .body(managedDatabaseNonDockerOperationBodySchema)
    )
    .output(managedDatabaseRuntimeOperationOutcomeSchema)
    .errors(nonDockerErrors)
    .build()

export const managedDatabaseNonDockerUpdateContract = operationOps
    .create()
    .path('/{id}/non-docker/update')
    .input((b) =>
        b
            .params(managedDatabaseNonDockerParamsSchema)
            .body(managedDatabaseNonDockerOperationBodySchema)
    )
    .output(managedDatabaseRuntimeOperationOutcomeSchema)
    .errors(nonDockerErrors)
    .build()

export const managedDatabaseNonDockerDeleteContract = operationOps
    .delete()
    .path('/{id}/non-docker')
    .input((b) =>
        b
            .params(managedDatabaseNonDockerParamsSchema)
            .body(managedDatabaseNonDockerOperationBodySchema)
    )
    .output(managedDatabaseRuntimeOperationOutcomeSchema)
    .errors(nonDockerErrors)
    .build()

export const managedDatabaseNonDockerReconcileContract = operationOps
    .create()
    .path('/{id}/non-docker/reconcile')
    .input((b) =>
        b
            .params(managedDatabaseNonDockerParamsSchema)
            .body(managedDatabaseNonDockerOperationBodySchema)
    )
    .output(managedDatabaseRuntimeOperationOutcomeSchema)
    .errors(nonDockerErrors)
    .build()

export const managedDatabaseNonDockerStatusContract = operationOps
    .read()
    .path('/{id}/non-docker/status')
    .input((b) =>
        b
            .params(managedDatabaseNonDockerParamsSchema)
            .query(managedDatabaseNonDockerStatusQuerySchema)
    )
    .output(managedDatabaseRuntimeOperationOutcomeSchema)
    .errors(nonDockerErrors)
    .build()

export const managedDatabaseNonDockerResourcesContract = resourceOps
    .list()
    .path('/non-docker/resources')
    .input((b) => b.query(managedDatabaseNonDockerResourcesQuerySchema))
    .output(managedDatabaseNonDockerResourceListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
