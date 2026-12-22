import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentRuntimeOperations,
    deploymentRuntimeResources,
    runtimeDoorProvisionings,
    type DeploymentRuntimeOperationAction,
    type DeploymentRuntimeOperationStatus,
    type DeploymentRuntimeResourceKind,
    type DeploymentRuntimeResourceProvider,
    type DeploymentRuntimeResourceStatus,
    type RuntimeDoorProvisioningStatus,
    type RuntimeDoorResourceKind,
} from '@deployer/schema/global/runtime/deployment-runtime-provisioning'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'

export type {
    DeploymentRuntimeOperationAction,
    DeploymentRuntimeResourceKind,
    DeploymentRuntimeResourceProvider,
} from '@deployer/schema/global/runtime/deployment-runtime-provisioning'

export type RuntimeDoorRepositoryRequirements = RuntimeDb | RuntimeDatabasePort

export type DeploymentRuntimeResourceRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly deploymentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: DeploymentRuntimeResourceKind
    readonly resourceName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVersion: string | null
    readonly specHash: string
    readonly status: DeploymentRuntimeResourceStatus
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly lastSyncedAt: string | null
    readonly idempotencyKey: string | null
    readonly revision: number
    readonly createdAt: string
    readonly updatedAt: string
}

export type DeploymentRuntimeResourceInsertInput = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly deploymentId: string
    readonly serviceId: string
    readonly workloadId: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: DeploymentRuntimeResourceKind
    readonly resourceName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVersion: string | null
    readonly specHash: string
    readonly status: DeploymentRuntimeResourceStatus
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly lastSyncedAt: string | null
    readonly idempotencyKey: string | null
}

export type DeploymentRuntimeResourcePatch = {
    readonly externalUid?: string | null
    readonly externalGeneration?: number | null
    readonly externalVersion?: string | null
    readonly specHash?: string
    readonly status?: DeploymentRuntimeResourceStatus
    readonly lastError?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly lastSyncedAt?: string | null
    readonly idempotencyKey?: string | null
}

export type DeploymentRuntimeOperationRecord = {
    readonly id: string
    readonly deploymentId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly operation: DeploymentRuntimeOperationAction
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly status: DeploymentRuntimeOperationStatus
    readonly externalUid: string | null
    readonly externalName: string | null
    readonly error: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly detail: Record<string, unknown> | null
    readonly actorId: string
    readonly startedAt: string
    readonly finishedAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type DeploymentRuntimeOperationInsertInput = {
    readonly id: string
    readonly deploymentId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly operation: DeploymentRuntimeOperationAction
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly status?: DeploymentRuntimeOperationStatus
    readonly externalUid: string | null
    readonly externalName: string | null
    readonly error: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly detail: Record<string, unknown> | null
    readonly actorId: string
}

export type DeploymentRuntimeOperationPatch = {
    readonly status?: DeploymentRuntimeOperationStatus
    readonly externalUid?: string | null
    readonly externalName?: string | null
    readonly error?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly detail?: Record<string, unknown> | null
    readonly finishedAt?: string | null
}

/**
 * Cluster-scoped runtime door mapping. Door mutations have no deployment_id,
 * so they cannot be represented in `deployment_runtime_operations` without a
 * schema change; per-resource audit state (status, refusalCode, dependency,
 * manualPath, lastError, lastSyncedAt, revision) is persisted here instead.
 */
export type RuntimeDoorProvisioningRecord = {
    readonly id: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: RuntimeDoorResourceKind
    readonly resourceName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVersion: string | null
    readonly specHash: string
    readonly status: RuntimeDoorProvisioningStatus
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly lastSyncedAt: string | null
    readonly revision: number
    readonly createdAt: string
    readonly updatedAt: string
}

export type RuntimeDoorProvisioningInsertInput = {
    readonly id: string
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: RuntimeDoorResourceKind
    readonly resourceName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVersion: string | null
    readonly specHash: string
    readonly status: RuntimeDoorProvisioningStatus
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly lastSyncedAt: string | null
}

export type RuntimeDoorProvisioningPatch = {
    readonly externalUid?: string | null
    readonly externalGeneration?: number | null
    readonly externalVersion?: string | null
    readonly specHash?: string
    readonly status?: RuntimeDoorProvisioningStatus
    readonly lastError?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly lastSyncedAt?: string | null
}

export type RuntimeDoorResourceIdentity = {
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: DeploymentRuntimeResourceKind
    readonly resourceName: string
}

export type RuntimeDoorProvisioningIdentity = {
    readonly provider: DeploymentRuntimeResourceProvider
    readonly clusterId: string
    readonly namespace: string
    readonly resourceKind: RuntimeDoorResourceKind
    readonly resourceName: string
}

export type RuntimeDoorProvisioningRepositoryShape = {
    readonly findResourceByExternalIdentity: (
        identity: RuntimeDoorResourceIdentity
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly findResourceById: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly listResources: (
        organizationId: string,
        deploymentId: string,
        provider?: DeploymentRuntimeResourceProvider
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord[],
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly insertResource: (
        input: DeploymentRuntimeResourceInsertInput
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord,
        RuntimeConflict | RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly updateResource: (
        organizationId: string,
        id: string,
        expectedRevision: number,
        patch: DeploymentRuntimeResourcePatch
    ) => Effect.Effect<
        DeploymentRuntimeResourceRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly findOperation: (
        organizationId: string,
        deploymentId: string,
        operation: DeploymentRuntimeOperationAction,
        idempotencyKey: string
    ) => Effect.Effect<
        DeploymentRuntimeOperationRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly insertOperation: (
        input: DeploymentRuntimeOperationInsertInput
    ) => Effect.Effect<
        DeploymentRuntimeOperationRecord,
        RuntimeConflict | RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly updateOperation: (
        organizationId: string,
        id: string,
        patch: DeploymentRuntimeOperationPatch
    ) => Effect.Effect<
        DeploymentRuntimeOperationRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly listOperations: (
        organizationId: string,
        deploymentId: string,
        limit?: number
    ) => Effect.Effect<
        DeploymentRuntimeOperationRecord[],
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly findRuntimeDoorProvisioning: (
        identity: RuntimeDoorProvisioningIdentity
    ) => Effect.Effect<
        RuntimeDoorProvisioningRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly listRuntimeDoorProvisionings: (filter?: {
        readonly provider?: DeploymentRuntimeResourceProvider
        readonly clusterId?: string
        readonly namespace?: string
    }) => Effect.Effect<
        RuntimeDoorProvisioningRecord[],
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly insertRuntimeDoorProvisioning: (
        input: RuntimeDoorProvisioningInsertInput
    ) => Effect.Effect<
        RuntimeDoorProvisioningRecord,
        RuntimeConflict | RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
    readonly updateRuntimeDoorProvisioning: (
        id: string,
        expectedRevision: number,
        patch: RuntimeDoorProvisioningPatch
    ) => Effect.Effect<
        RuntimeDoorProvisioningRecord | null,
        RuntimeInvalid,
        RuntimeDoorRepositoryRequirements
    >
}

function messageOf(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        const message = (cause as { readonly message?: unknown }).message
        if (typeof message === 'string') return message
    }
    return String(cause)
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const code = (cause as { readonly code?: unknown }).code
    if (code === '23505') return true
    return /duplicate key|unique constraint/i.test(messageOf(cause))
}

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function isoRequired(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function toResource(
    row: typeof deploymentRuntimeResources.$inferSelect
): DeploymentRuntimeResourceRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        workloadId: row.workloadId,
        provider: row.provider,
        clusterId: row.clusterId,
        namespace: row.namespace,
        resourceKind: row.resourceKind,
        resourceName: row.resourceName,
        externalUid: row.externalUid,
        externalGeneration: row.externalGeneration,
        externalVersion: row.externalVersion,
        specHash: row.specHash,
        status: row.status,
        lastError: row.lastError,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        lastSyncedAt: iso(row.lastSyncedAt),
        idempotencyKey: row.idempotencyKey,
        revision: row.revision,
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
    }
}

function toOperation(
    row: typeof deploymentRuntimeOperations.$inferSelect
): DeploymentRuntimeOperationRecord {
    return {
        id: row.id,
        deploymentId: row.deploymentId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        provider: row.provider,
        operation: row.operation,
        idempotencyKey: row.idempotencyKey,
        requestHash: row.requestHash,
        status: row.status,
        externalUid: row.externalUid,
        externalName: row.externalName,
        error: row.error,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        detail: row.detail ?? null,
        actorId: row.actorId,
        startedAt: isoRequired(row.startedAt),
        finishedAt: iso(row.finishedAt),
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
    }
}

function toRuntimeDoor(
    row: typeof runtimeDoorProvisionings.$inferSelect
): RuntimeDoorProvisioningRecord {
    return {
        id: row.id,
        provider: row.provider,
        clusterId: row.clusterId,
        namespace: row.namespace,
        resourceKind: row.resourceKind,
        resourceName: row.resourceName,
        externalUid: row.externalUid,
        externalGeneration: row.externalGeneration,
        externalVersion: row.externalVersion,
        specHash: row.specHash,
        status: row.status,
        lastError: row.lastError,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        lastSyncedAt: iso(row.lastSyncedAt),
        revision: row.revision,
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
    }
}

function wrap<A, R>(
    label: string,
    effect: Effect.Effect<A, unknown, R>
): Effect.Effect<A, RuntimeInvalid, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeInvalid({
                    reason: `${label}: ${messageOf(cause)}`,
                })
            )
        )
    )
}

/**
 * Drizzle repository for deployment runtime resource mappings, the operation
 * ledger and cluster-scoped runtime-door provisionings. Every tenant read and
 * write carries organization + deployment (or organization + id) scope;
 * updates guard expected revision for optimistic concurrency.
 */
export class RuntimeDoorProvisioningRepository extends Context.Service<
    RuntimeDoorProvisioningRepository,
    RuntimeDoorProvisioningRepositoryShape
>()('runtime/RuntimeDoorProvisioningRepository') {
    static readonly live = class RuntimeDoorProvisioningRepositoryImpl implements RuntimeDoorProvisioningRepositoryShape {
        findResourceByExternalIdentity(
            identity: RuntimeDoorResourceIdentity
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['findResourceByExternalIdentity']
        > {
            return wrap(
                'Failed to read deployment runtime resource',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(deploymentRuntimeResources)
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeResources.provider,
                                        identity.provider
                                    ),
                                    eq(
                                        deploymentRuntimeResources.clusterId,
                                        identity.clusterId
                                    ),
                                    eq(
                                        deploymentRuntimeResources.namespace,
                                        identity.namespace
                                    ),
                                    eq(
                                        deploymentRuntimeResources.resourceKind,
                                        identity.resourceKind
                                    ),
                                    eq(
                                        deploymentRuntimeResources.resourceName,
                                        identity.resourceName
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toResource(row)
                })
            )
        }

        findResourceById(
            organizationId: string,
            id: string
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['findResourceById']
        > {
            return wrap(
                'Failed to read deployment runtime resource',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(deploymentRuntimeResources)
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeResources.organizationId,
                                        organizationId
                                    ),
                                    eq(deploymentRuntimeResources.id, id)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toResource(row)
                })
            )
        }

        listResources(
            organizationId: string,
            deploymentId: string,
            provider?: DeploymentRuntimeResourceProvider
        ): ReturnType<RuntimeDoorProvisioningRepositoryShape['listResources']> {
            return wrap(
                'Failed to list deployment runtime resources',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const conditions = [
                        eq(
                            deploymentRuntimeResources.organizationId,
                            organizationId
                        ),
                        eq(
                            deploymentRuntimeResources.deploymentId,
                            deploymentId
                        ),
                    ]
                    if (provider !== undefined) {
                        conditions.push(
                            eq(deploymentRuntimeResources.provider, provider)
                        )
                    }
                    const rows = yield* database.use((db) =>
                        db
                            .select()
                            .from(deploymentRuntimeResources)
                            .where(and(...conditions))
                            .orderBy(desc(deploymentRuntimeResources.createdAt))
                    )
                    return rows.map(toResource)
                })
            )
        }

        insertResource(
            input: DeploymentRuntimeResourceInsertInput
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['insertResource']
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database
                    .use(async (db) => {
                        const [row] = await db
                            .insert(deploymentRuntimeResources)
                            .values({
                                id: input.id,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                deploymentId: input.deploymentId,
                                serviceId: input.serviceId,
                                workloadId: input.workloadId,
                                provider: input.provider,
                                clusterId: input.clusterId,
                                namespace: input.namespace,
                                resourceKind: input.resourceKind,
                                resourceName: input.resourceName,
                                externalUid: input.externalUid,
                                externalGeneration: input.externalGeneration,
                                externalVersion: input.externalVersion,
                                specHash: input.specHash,
                                status: input.status,
                                lastError: input.lastError,
                                refusalCode: input.refusalCode,
                                dependency: input.dependency,
                                manualPath: input.manualPath,
                                lastSyncedAt:
                                    input.lastSyncedAt === null
                                        ? null
                                        : new Date(input.lastSyncedAt),
                                idempotencyKey: input.idempotencyKey,
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('runtime resource wrote no row')
                        }
                        return toResource(row)
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'A runtime resource mapping already exists for this external identity',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to persist deployment runtime resource: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
            })
        }

        updateResource(
            organizationId: string,
            id: string,
            expectedRevision: number,
            patch: DeploymentRuntimeResourcePatch
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['updateResource']
        > {
            return wrap(
                'Failed to update deployment runtime resource',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .update(deploymentRuntimeResources)
                            .set({
                                ...(patch.externalUid === undefined
                                    ? {}
                                    : { externalUid: patch.externalUid }),
                                ...(patch.externalGeneration === undefined
                                    ? {}
                                    : {
                                          externalGeneration:
                                              patch.externalGeneration,
                                      }),
                                ...(patch.externalVersion === undefined
                                    ? {}
                                    : {
                                          externalVersion:
                                              patch.externalVersion,
                                      }),
                                ...(patch.specHash === undefined
                                    ? {}
                                    : { specHash: patch.specHash }),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.lastError === undefined
                                    ? {}
                                    : { lastError: patch.lastError }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.dependency === undefined
                                    ? {}
                                    : { dependency: patch.dependency }),
                                ...(patch.manualPath === undefined
                                    ? {}
                                    : { manualPath: patch.manualPath }),
                                ...(patch.lastSyncedAt === undefined
                                    ? {}
                                    : {
                                          lastSyncedAt:
                                              patch.lastSyncedAt === null
                                                  ? null
                                                  : new Date(
                                                        patch.lastSyncedAt
                                                    ),
                                      }),
                                ...(patch.idempotencyKey === undefined
                                    ? {}
                                    : {
                                          idempotencyKey: patch.idempotencyKey,
                                      }),
                                revision: sql`${deploymentRuntimeResources.revision} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeResources.organizationId,
                                        organizationId
                                    ),
                                    eq(deploymentRuntimeResources.id, id),
                                    eq(
                                        deploymentRuntimeResources.revision,
                                        expectedRevision
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toResource(row)
                    })
                })
            )
        }

        findOperation(
            organizationId: string,
            deploymentId: string,
            operation: DeploymentRuntimeOperationAction,
            idempotencyKey: string
        ): ReturnType<RuntimeDoorProvisioningRepositoryShape['findOperation']> {
            return wrap(
                'Failed to read deployment runtime operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(deploymentRuntimeOperations)
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        deploymentRuntimeOperations.deploymentId,
                                        deploymentId
                                    ),
                                    eq(
                                        deploymentRuntimeOperations.operation,
                                        operation
                                    ),
                                    eq(
                                        deploymentRuntimeOperations.idempotencyKey,
                                        idempotencyKey
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toOperation(row)
                })
            )
        }

        insertOperation(
            input: DeploymentRuntimeOperationInsertInput
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['insertOperation']
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database
                    .use(async (db) => {
                        const [row] = await db
                            .insert(deploymentRuntimeOperations)
                            .values({
                                id: input.id,
                                deploymentId: input.deploymentId,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                provider: input.provider,
                                operation: input.operation,
                                idempotencyKey: input.idempotencyKey,
                                requestHash: input.requestHash,
                                status: input.status ?? 'running',
                                externalUid: input.externalUid,
                                externalName: input.externalName,
                                error: input.error,
                                refusalCode: input.refusalCode,
                                dependency: input.dependency,
                                manualPath: input.manualPath,
                                detail: input.detail,
                                actorId: input.actorId,
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('runtime operation wrote no row')
                        }
                        return toOperation(row)
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'Idempotency key already exists for this deployment operation',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to persist deployment runtime operation: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
            })
        }

        updateOperation(
            organizationId: string,
            id: string,
            patch: DeploymentRuntimeOperationPatch
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['updateOperation']
        > {
            return wrap(
                'Failed to update deployment runtime operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .update(deploymentRuntimeOperations)
                            .set({
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.externalUid === undefined
                                    ? {}
                                    : { externalUid: patch.externalUid }),
                                ...(patch.externalName === undefined
                                    ? {}
                                    : { externalName: patch.externalName }),
                                ...(patch.error === undefined
                                    ? {}
                                    : { error: patch.error }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.dependency === undefined
                                    ? {}
                                    : { dependency: patch.dependency }),
                                ...(patch.manualPath === undefined
                                    ? {}
                                    : { manualPath: patch.manualPath }),
                                ...(patch.detail === undefined
                                    ? {}
                                    : { detail: patch.detail }),
                                ...(patch.finishedAt === undefined
                                    ? {}
                                    : {
                                          finishedAt:
                                              patch.finishedAt === null
                                                  ? null
                                                  : new Date(patch.finishedAt),
                                      }),
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(deploymentRuntimeOperations.id, id)
                                )
                            )
                            .returning()
                        return row === undefined ? null : toOperation(row)
                    })
                })
            )
        }

        listOperations(
            organizationId: string,
            deploymentId: string,
            limit = 50
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['listOperations']
        > {
            return wrap(
                'Failed to list deployment runtime operations',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const rows = yield* database.use((db) =>
                        db
                            .select()
                            .from(deploymentRuntimeOperations)
                            .where(
                                and(
                                    eq(
                                        deploymentRuntimeOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        deploymentRuntimeOperations.deploymentId,
                                        deploymentId
                                    )
                                )
                            )
                            .orderBy(
                                desc(deploymentRuntimeOperations.startedAt)
                            )
                            .limit(limit)
                    )
                    return rows.map(toOperation)
                })
            )
        }

        findRuntimeDoorProvisioning(
            identity: RuntimeDoorProvisioningIdentity
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['findRuntimeDoorProvisioning']
        > {
            return wrap(
                'Failed to read runtime door provisioning',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(runtimeDoorProvisionings)
                            .where(
                                and(
                                    eq(
                                        runtimeDoorProvisionings.provider,
                                        identity.provider
                                    ),
                                    eq(
                                        runtimeDoorProvisionings.clusterId,
                                        identity.clusterId
                                    ),
                                    eq(
                                        runtimeDoorProvisionings.namespace,
                                        identity.namespace
                                    ),
                                    eq(
                                        runtimeDoorProvisionings.resourceKind,
                                        identity.resourceKind
                                    ),
                                    eq(
                                        runtimeDoorProvisionings.resourceName,
                                        identity.resourceName
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toRuntimeDoor(row)
                })
            )
        }

        listRuntimeDoorProvisionings(
            filter: {
                readonly provider?: DeploymentRuntimeResourceProvider
                readonly clusterId?: string
                readonly namespace?: string
            } = {}
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['listRuntimeDoorProvisionings']
        > {
            return wrap(
                'Failed to list runtime door provisionings',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const conditions: SQL[] = []
                    if (filter.provider !== undefined) {
                        conditions.push(
                            eq(
                                runtimeDoorProvisionings.provider,
                                filter.provider
                            )
                        )
                    }
                    if (filter.clusterId !== undefined) {
                        conditions.push(
                            eq(
                                runtimeDoorProvisionings.clusterId,
                                filter.clusterId
                            )
                        )
                    }
                    if (filter.namespace !== undefined) {
                        conditions.push(
                            eq(
                                runtimeDoorProvisionings.namespace,
                                filter.namespace
                            )
                        )
                    }
                    const rows = yield* database.use((db) =>
                        db
                            .select()
                            .from(runtimeDoorProvisionings)
                            .where(
                                conditions.length === 0
                                    ? undefined
                                    : and(...conditions)
                            )
                            .orderBy(desc(runtimeDoorProvisionings.updatedAt))
                    )
                    return rows.map(toRuntimeDoor)
                })
            )
        }

        insertRuntimeDoorProvisioning(
            input: RuntimeDoorProvisioningInsertInput
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['insertRuntimeDoorProvisioning']
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database
                    .use(async (db) => {
                        const [row] = await db
                            .insert(runtimeDoorProvisionings)
                            .values({
                                id: input.id,
                                provider: input.provider,
                                clusterId: input.clusterId,
                                namespace: input.namespace,
                                resourceKind: input.resourceKind,
                                resourceName: input.resourceName,
                                externalUid: input.externalUid,
                                externalGeneration: input.externalGeneration,
                                externalVersion: input.externalVersion,
                                specHash: input.specHash,
                                status: input.status,
                                lastError: input.lastError,
                                refusalCode: input.refusalCode,
                                dependency: input.dependency,
                                manualPath: input.manualPath,
                                lastSyncedAt:
                                    input.lastSyncedAt === null
                                        ? null
                                        : new Date(input.lastSyncedAt),
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('runtime door wrote no row')
                        }
                        return toRuntimeDoor(row)
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'A runtime door provisioning already exists for this cluster namespace resource',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to persist runtime door provisioning: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
            })
        }

        updateRuntimeDoorProvisioning(
            id: string,
            expectedRevision: number,
            patch: RuntimeDoorProvisioningPatch
        ): ReturnType<
            RuntimeDoorProvisioningRepositoryShape['updateRuntimeDoorProvisioning']
        > {
            return wrap(
                'Failed to update runtime door provisioning',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .update(runtimeDoorProvisionings)
                            .set({
                                ...(patch.externalUid === undefined
                                    ? {}
                                    : { externalUid: patch.externalUid }),
                                ...(patch.externalGeneration === undefined
                                    ? {}
                                    : {
                                          externalGeneration:
                                              patch.externalGeneration,
                                      }),
                                ...(patch.externalVersion === undefined
                                    ? {}
                                    : {
                                          externalVersion:
                                              patch.externalVersion,
                                      }),
                                ...(patch.specHash === undefined
                                    ? {}
                                    : { specHash: patch.specHash }),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.lastError === undefined
                                    ? {}
                                    : { lastError: patch.lastError }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.dependency === undefined
                                    ? {}
                                    : { dependency: patch.dependency }),
                                ...(patch.manualPath === undefined
                                    ? {}
                                    : { manualPath: patch.manualPath }),
                                ...(patch.lastSyncedAt === undefined
                                    ? {}
                                    : {
                                          lastSyncedAt:
                                              patch.lastSyncedAt === null
                                                  ? null
                                                  : new Date(
                                                        patch.lastSyncedAt
                                                    ),
                                      }),
                                revision: sql`${runtimeDoorProvisionings.revision} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(runtimeDoorProvisionings.id, id),
                                    eq(
                                        runtimeDoorProvisionings.revision,
                                        expectedRevision
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toRuntimeDoor(row)
                    })
                })
            )
        }
    }
}

/**
 * In-memory repository used by specs and internal fakes. Mirrors the Drizzle
 * semantics: unique identity conflicts on insert and revision CAS on update.
 */
export class InMemoryRuntimeDoorRepository implements RuntimeDoorProvisioningRepositoryShape {
    readonly resources = new Map<string, DeploymentRuntimeResourceRecord>()
    readonly operations = new Map<string, DeploymentRuntimeOperationRecord>()
    readonly runtimeDoorProvisionings = new Map<
        string,
        RuntimeDoorProvisioningRecord
    >()
    private tick = 0

    constructor(private readonly clock: () => Date = () => new Date()) {}

    private now(): string {
        this.tick += 1
        const base = this.clock().getTime()
        return new Date(base + this.tick).toISOString()
    }

    private resourceByExternal(
        identity: RuntimeDoorResourceIdentity
    ): DeploymentRuntimeResourceRecord | null {
        for (const record of this.resources.values()) {
            if (
                record.provider === identity.provider &&
                record.clusterId === identity.clusterId &&
                record.namespace === identity.namespace &&
                record.resourceKind === identity.resourceKind &&
                record.resourceName === identity.resourceName
            ) {
                return record
            }
        }
        return null
    }

    findResourceByExternalIdentity(
        identity: RuntimeDoorResourceIdentity
    ): ReturnType<
        RuntimeDoorProvisioningRepositoryShape['findResourceByExternalIdentity']
    > {
        const found = this.resourceByExternal(identity)
        return Effect.succeed(found === null ? null : { ...found })
    }

    findResourceById(
        organizationId: string,
        id: string
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['findResourceById']> {
        const record = this.resources.get(id)
        return Effect.succeed(
            record !== undefined && record.organizationId === organizationId
                ? { ...record }
                : null
        )
    }

    listResources(
        organizationId: string,
        deploymentId: string,
        provider?: DeploymentRuntimeResourceProvider
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['listResources']> {
        return Effect.succeed(
            [...this.resources.values()]
                .filter(
                    (record) =>
                        record.organizationId === organizationId &&
                        record.deploymentId === deploymentId &&
                        (provider === undefined || record.provider === provider)
                )
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                .map((record) => ({ ...record }))
        )
    }

    insertResource(
        input: DeploymentRuntimeResourceInsertInput
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['insertResource']> {
        if (this.resourceByExternal(input) !== null) {
            return Effect.fail(
                new RuntimeConflict({
                    reason: 'A runtime resource mapping already exists for this external identity',
                })
            )
        }
        const timestamp = this.now()
        const record: DeploymentRuntimeResourceRecord = {
            ...input,
            revision: 1,
            createdAt: timestamp,
            updatedAt: timestamp,
        }
        this.resources.set(record.id, record)
        return Effect.succeed({ ...record })
    }

    updateResource(
        organizationId: string,
        id: string,
        expectedRevision: number,
        patch: DeploymentRuntimeResourcePatch
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['updateResource']> {
        const current = this.resources.get(id)
        if (
            current === undefined ||
            current.organizationId !== organizationId ||
            current.revision !== expectedRevision
        ) {
            return Effect.succeed(null)
        }
        const updated: DeploymentRuntimeResourceRecord = {
            ...current,
            ...patch,
            revision: current.revision + 1,
            updatedAt: this.now(),
        }
        this.resources.set(id, updated)
        return Effect.succeed({ ...updated })
    }

    findOperation(
        organizationId: string,
        deploymentId: string,
        operation: DeploymentRuntimeOperationAction,
        idempotencyKey: string
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['findOperation']> {
        for (const record of this.operations.values()) {
            if (
                record.organizationId === organizationId &&
                record.deploymentId === deploymentId &&
                record.operation === operation &&
                record.idempotencyKey === idempotencyKey
            ) {
                return Effect.succeed({ ...record })
            }
        }
        return Effect.succeed(null)
    }

    insertOperation(
        input: DeploymentRuntimeOperationInsertInput
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['insertOperation']> {
        for (const record of this.operations.values()) {
            if (
                record.deploymentId === input.deploymentId &&
                record.operation === input.operation &&
                record.idempotencyKey === input.idempotencyKey
            ) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: 'Idempotency key already exists for this deployment operation',
                    })
                )
            }
        }
        const timestamp = this.now()
        const record: DeploymentRuntimeOperationRecord = {
            ...input,
            status: input.status ?? 'running',
            startedAt: timestamp,
            finishedAt: null,
            createdAt: timestamp,
            updatedAt: timestamp,
        }
        this.operations.set(record.id, record)
        return Effect.succeed({ ...record })
    }

    updateOperation(
        organizationId: string,
        id: string,
        patch: DeploymentRuntimeOperationPatch
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['updateOperation']> {
        const current = this.operations.get(id)
        if (
            current === undefined ||
            current.organizationId !== organizationId
        ) {
            return Effect.succeed(null)
        }
        const updated: DeploymentRuntimeOperationRecord = {
            ...current,
            ...patch,
            updatedAt: this.now(),
        }
        this.operations.set(id, updated)
        return Effect.succeed({ ...updated })
    }

    listOperations(
        organizationId: string,
        deploymentId: string,
        limit = 50
    ): ReturnType<RuntimeDoorProvisioningRepositoryShape['listOperations']> {
        return Effect.succeed(
            [...this.operations.values()]
                .filter(
                    (record) =>
                        record.organizationId === organizationId &&
                        record.deploymentId === deploymentId
                )
                .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
                .slice(0, limit)
                .map((record) => ({ ...record }))
        )
    }

    findRuntimeDoorProvisioning(
        identity: RuntimeDoorProvisioningIdentity
    ): ReturnType<
        RuntimeDoorProvisioningRepositoryShape['findRuntimeDoorProvisioning']
    > {
        for (const record of this.runtimeDoorProvisionings.values()) {
            if (
                record.provider === identity.provider &&
                record.clusterId === identity.clusterId &&
                record.namespace === identity.namespace &&
                record.resourceKind === identity.resourceKind &&
                record.resourceName === identity.resourceName
            ) {
                return Effect.succeed({ ...record })
            }
        }
        return Effect.succeed(null)
    }

    listRuntimeDoorProvisionings(
        filter: {
            readonly provider?: DeploymentRuntimeResourceProvider
            readonly clusterId?: string
            readonly namespace?: string
        } = {}
    ): ReturnType<
        RuntimeDoorProvisioningRepositoryShape['listRuntimeDoorProvisionings']
    > {
        return Effect.succeed(
            [...this.runtimeDoorProvisionings.values()]
                .filter(
                    (record) =>
                        (filter.provider === undefined ||
                            record.provider === filter.provider) &&
                        (filter.clusterId === undefined ||
                            record.clusterId === filter.clusterId) &&
                        (filter.namespace === undefined ||
                            record.namespace === filter.namespace)
                )
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                .map((record) => ({ ...record }))
        )
    }

    insertRuntimeDoorProvisioning(
        input: RuntimeDoorProvisioningInsertInput
    ): ReturnType<
        RuntimeDoorProvisioningRepositoryShape['insertRuntimeDoorProvisioning']
    > {
        for (const record of this.runtimeDoorProvisionings.values()) {
            if (
                record.provider === input.provider &&
                record.clusterId === input.clusterId &&
                record.namespace === input.namespace &&
                record.resourceKind === input.resourceKind &&
                record.resourceName === input.resourceName
            ) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: 'A runtime door provisioning already exists for this cluster namespace resource',
                    })
                )
            }
        }
        const timestamp = this.now()
        const record: RuntimeDoorProvisioningRecord = {
            ...input,
            revision: 1,
            createdAt: timestamp,
            updatedAt: timestamp,
        }
        this.runtimeDoorProvisionings.set(record.id, record)
        return Effect.succeed({ ...record })
    }

    updateRuntimeDoorProvisioning(
        id: string,
        expectedRevision: number,
        patch: RuntimeDoorProvisioningPatch
    ): ReturnType<
        RuntimeDoorProvisioningRepositoryShape['updateRuntimeDoorProvisioning']
    > {
        const current = this.runtimeDoorProvisionings.get(id)
        if (current === undefined || current.revision !== expectedRevision) {
            return Effect.succeed(null)
        }
        const updated: RuntimeDoorProvisioningRecord = {
            ...current,
            ...patch,
            revision: current.revision + 1,
            updatedAt: this.now(),
        }
        this.runtimeDoorProvisionings.set(id, updated)
        return Effect.succeed({ ...updated })
    }
}
