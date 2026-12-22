import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { services } from '@deployer/schema/global/project/deployment'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import {
    managedDatabaseRuntimeOperations,
    managedDatabaseRuntimeResources,
    type ManagedDatabaseRuntimeOperationKind,
    type ManagedDatabaseRuntimeOperationStatus,
    type ManagedDatabaseRuntimeProvider,
    type ManagedDatabaseRuntimeResourceStatus,
} from '@deployer/schema/global/runtime/managed-database-non-docker'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { ManagedDatabaseNonDockerDatabase } from './managed-database-non-docker.rules'

export type ManagedDatabaseRuntimeResourceRecord = {
    readonly id: string
    readonly organizationId: string
    readonly managedDatabaseId: string
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly status: ManagedDatabaseRuntimeResourceStatus
    readonly clusterId: string | null
    readonly namespace: string | null
    readonly externalName: string
    readonly externalUid: string | null
    readonly externalGeneration: number | null
    readonly externalVolumeName: string | null
    readonly specHash: string | null
    readonly revision: number
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
    readonly lastOperationId: string | null
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ManagedDatabaseRuntimeOperationRecord = {
    readonly id: string
    readonly organizationId: string
    readonly managedDatabaseId: string
    readonly provider: ManagedDatabaseRuntimeProvider
    readonly operation: ManagedDatabaseRuntimeOperationKind
    readonly status: ManagedDatabaseRuntimeOperationStatus
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly externalName: string | null
    readonly externalUid: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
    readonly result: Record<string, unknown>
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly createdAt: Date
}

export type ManagedDatabaseNonDockerRepositoryShape = {
    readonly beginOperation: (input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: ManagedDatabaseRuntimeProvider
        readonly operation: ManagedDatabaseRuntimeOperationKind
        readonly idempotencyKey: string
        readonly requestHash: string
        readonly externalName: string
        readonly now: Date
    }) => Promise<
        | {
              readonly kind: 'created'
              readonly operation: ManagedDatabaseRuntimeOperationRecord
          }
        | {
              readonly kind: 'replay'
              readonly operation: ManagedDatabaseRuntimeOperationRecord
          }
        | { readonly kind: 'conflict' }
    >
    readonly finishOperation: (input: {
        readonly organizationId: string
        readonly operationId: string
        readonly status: ManagedDatabaseRuntimeOperationStatus
        readonly externalName?: string | null
        readonly externalUid?: string | null
        readonly refusalCode?: string | null
        readonly dependency?: string | null
        readonly manualPath?: string | null
        readonly error?: string | null
        readonly result?: Record<string, unknown>
        readonly finishedAt: Date
    }) => Promise<ManagedDatabaseRuntimeOperationRecord>
    readonly upsertResource: (input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: ManagedDatabaseRuntimeProvider
        readonly status: ManagedDatabaseRuntimeResourceStatus
        readonly clusterId?: string | null
        readonly namespace?: string | null
        readonly externalName: string
        readonly externalUid?: string | null
        readonly externalGeneration?: number | null
        readonly externalVolumeName?: string | null
        readonly specHash?: string | null
        readonly refusalCode?: string | null
        readonly dependency?: string | null
        readonly manualPath?: string | null
        readonly error?: string | null
        readonly lastOperationId?: string | null
        readonly metadata?: Record<string, unknown>
        readonly now: Date
    }) => Promise<ManagedDatabaseRuntimeResourceRecord>
    readonly getResource: (input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: ManagedDatabaseRuntimeProvider
    }) => Promise<ManagedDatabaseRuntimeResourceRecord | null>
    readonly listResources: (input: {
        readonly organizationId: string
        readonly managedDatabaseId?: string | undefined
    }) => Promise<ManagedDatabaseRuntimeResourceRecord[]>
    /** Least-recently-updated live resources for the bounded reconcile worker. */
    readonly listReconcileCandidates: (input: {
        readonly limit: number
    }) => Promise<ManagedDatabaseRuntimeResourceRecord[]>
}

export type ManagedDatabaseNonDockerSourcePortShape = {
    readonly resolve: (input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
    }) => Effect.Effect<ManagedDatabaseNonDockerDatabase | null, unknown>
}

export class ManagedDatabaseNonDockerRepository extends Context.Service<
    ManagedDatabaseNonDockerRepository,
    ManagedDatabaseNonDockerRepositoryShape
>()('runtime/ManagedDatabaseNonDockerRepository') {}

export class ManagedDatabaseNonDockerSourcePort extends Context.Service<
    ManagedDatabaseNonDockerSourcePort,
    ManagedDatabaseNonDockerSourcePortShape
>()('runtime/ManagedDatabaseNonDockerSourcePort') {}

function isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as {
        readonly code?: unknown
        readonly cause?: unknown
        readonly message?: unknown
    }
    if (record.code === '23505') return true
    if (record.cause !== undefined && isUniqueViolation(record.cause))
        return true
    return (
        typeof record.message === 'string' &&
        /duplicate key|unique constraint/i.test(record.message)
    )
}

export class ManagedDatabaseNonDockerRepositoryImpl implements ManagedDatabaseNonDockerRepositoryShape {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    private async operationByKey(input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: ManagedDatabaseRuntimeProvider
        readonly idempotencyKey: string
    }): Promise<ManagedDatabaseRuntimeOperationRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(managedDatabaseRuntimeOperations)
            .where(
                and(
                    eq(
                        managedDatabaseRuntimeOperations.organizationId,
                        input.organizationId
                    ),
                    eq(
                        managedDatabaseRuntimeOperations.managedDatabaseId,
                        input.managedDatabaseId
                    ),
                    eq(
                        managedDatabaseRuntimeOperations.provider,
                        input.provider
                    ),
                    eq(
                        managedDatabaseRuntimeOperations.idempotencyKey,
                        input.idempotencyKey
                    )
                )
            )
            .limit(1)
        return rows[0] ?? null
    }

    async beginOperation(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['beginOperation']
        >[0]
    ): Promise<
        | {
              readonly kind: 'created'
              readonly operation: ManagedDatabaseRuntimeOperationRecord
          }
        | {
              readonly kind: 'replay'
              readonly operation: ManagedDatabaseRuntimeOperationRecord
          }
        | { readonly kind: 'conflict' }
    > {
        const existing = await this.operationByKey(input)
        if (existing !== null) {
            return existing.requestHash === input.requestHash
                ? { kind: 'replay', operation: existing }
                : { kind: 'conflict' }
        }
        try {
            const rows = await this.databaseService.db
                .insert(managedDatabaseRuntimeOperations)
                .values({
                    organizationId: input.organizationId,
                    managedDatabaseId: input.managedDatabaseId,
                    provider: input.provider,
                    operation: input.operation,
                    status: 'running',
                    idempotencyKey: input.idempotencyKey,
                    requestHash: input.requestHash,
                    externalName: input.externalName,
                    result: {},
                    startedAt: input.now,
                    createdAt: input.now,
                })
                .returning()
            const operation = rows[0]
            if (operation === undefined) {
                throw new Error('The runtime operation row was not created')
            }
            return { kind: 'created', operation }
        } catch (error) {
            if (isUniqueViolation(error)) {
                const raced = await this.operationByKey(input)
                if (raced !== null) {
                    return raced.requestHash === input.requestHash
                        ? { kind: 'replay', operation: raced }
                        : { kind: 'conflict' }
                }
            }
            throw error
        }
    }

    async finishOperation(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['finishOperation']
        >[0]
    ): Promise<ManagedDatabaseRuntimeOperationRecord> {
        const rows = await this.databaseService.db
            .update(managedDatabaseRuntimeOperations)
            .set({
                status: input.status,
                externalName: input.externalName ?? null,
                externalUid: input.externalUid ?? null,
                refusalCode: input.refusalCode ?? null,
                dependency: input.dependency ?? null,
                manualPath: input.manualPath ?? null,
                error: input.error ?? null,
                result: input.result ?? {},
                finishedAt: input.finishedAt,
            })
            .where(
                and(
                    eq(managedDatabaseRuntimeOperations.id, input.operationId),
                    eq(
                        managedDatabaseRuntimeOperations.organizationId,
                        input.organizationId
                    )
                )
            )
            .returning()
        const row = rows[0]
        if (row === undefined) {
            throw new Error('The runtime operation row was not updated')
        }
        return row
    }

    async upsertResource(
        input: Parameters<
            ManagedDatabaseNonDockerRepositoryShape['upsertResource']
        >[0]
    ): Promise<ManagedDatabaseRuntimeResourceRecord> {
        for (let attempt = 0; attempt < 4; attempt += 1) {
            const existingRows = await this.databaseService.db
                .select()
                .from(managedDatabaseRuntimeResources)
                .where(
                    and(
                        eq(
                            managedDatabaseRuntimeResources.organizationId,
                            input.organizationId
                        ),
                        eq(
                            managedDatabaseRuntimeResources.managedDatabaseId,
                            input.managedDatabaseId
                        ),
                        eq(
                            managedDatabaseRuntimeResources.provider,
                            input.provider
                        )
                    )
                )
                .limit(1)
            const existing = existingRows[0]
            if (existing !== undefined) {
                const updated = await this.databaseService.db
                    .update(managedDatabaseRuntimeResources)
                    .set({
                        status: input.status,
                        clusterId: input.clusterId ?? null,
                        namespace: input.namespace ?? null,
                        externalName: input.externalName,
                        externalUid: input.externalUid ?? null,
                        externalGeneration: input.externalGeneration ?? null,
                        externalVolumeName: input.externalVolumeName ?? null,
                        specHash: input.specHash ?? null,
                        revision: existing.revision + 1,
                        refusalCode: input.refusalCode ?? null,
                        dependency: input.dependency ?? null,
                        manualPath: input.manualPath ?? null,
                        error: input.error ?? null,
                        lastOperationId: input.lastOperationId ?? null,
                        metadata: input.metadata ?? existing.metadata ?? {},
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(managedDatabaseRuntimeResources.id, existing.id),
                            eq(
                                managedDatabaseRuntimeResources.organizationId,
                                input.organizationId
                            ),
                            eq(
                                managedDatabaseRuntimeResources.revision,
                                existing.revision
                            )
                        )
                    )
                    .returning()
                const row = updated[0]
                if (row !== undefined) return row
                continue
            }
            try {
                const inserted = await this.databaseService.db
                    .insert(managedDatabaseRuntimeResources)
                    .values({
                        organizationId: input.organizationId,
                        managedDatabaseId: input.managedDatabaseId,
                        provider: input.provider,
                        status: input.status,
                        clusterId: input.clusterId ?? null,
                        namespace: input.namespace ?? null,
                        externalName: input.externalName,
                        externalUid: input.externalUid ?? null,
                        externalGeneration: input.externalGeneration ?? null,
                        externalVolumeName: input.externalVolumeName ?? null,
                        specHash: input.specHash ?? null,
                        revision: 1,
                        refusalCode: input.refusalCode ?? null,
                        dependency: input.dependency ?? null,
                        manualPath: input.manualPath ?? null,
                        error: input.error ?? null,
                        lastOperationId: input.lastOperationId ?? null,
                        metadata: input.metadata ?? {},
                        createdAt: input.now,
                        updatedAt: input.now,
                    })
                    .returning()
                const row = inserted[0]
                if (row === undefined) {
                    throw new Error('The runtime resource row was not created')
                }
                return row
            } catch (error) {
                if (isUniqueViolation(error)) continue
                throw error
            }
        }
        throw new Error('The runtime resource row changed concurrently')
    }

    async getResource(input: {
        readonly organizationId: string
        readonly managedDatabaseId: string
        readonly provider: ManagedDatabaseRuntimeProvider
    }): Promise<ManagedDatabaseRuntimeResourceRecord | null> {
        const rows = await this.databaseService.db
            .select()
            .from(managedDatabaseRuntimeResources)
            .where(
                and(
                    eq(
                        managedDatabaseRuntimeResources.organizationId,
                        input.organizationId
                    ),
                    eq(
                        managedDatabaseRuntimeResources.managedDatabaseId,
                        input.managedDatabaseId
                    ),
                    eq(managedDatabaseRuntimeResources.provider, input.provider)
                )
            )
            .limit(1)
        return rows[0] ?? null
    }

    async listResources(input: {
        readonly organizationId: string
        readonly managedDatabaseId?: string | undefined
    }): Promise<ManagedDatabaseRuntimeResourceRecord[]> {
        const conditions = [
            eq(
                managedDatabaseRuntimeResources.organizationId,
                input.organizationId
            ),
        ]
        if (input.managedDatabaseId !== undefined) {
            conditions.push(
                eq(
                    managedDatabaseRuntimeResources.managedDatabaseId,
                    input.managedDatabaseId
                )
            )
        }
        return this.databaseService.db
            .select()
            .from(managedDatabaseRuntimeResources)
            .where(and(...conditions))
            .orderBy(desc(managedDatabaseRuntimeResources.updatedAt))
            .limit(200)
    }

    async listReconcileCandidates(input: {
        readonly limit: number
    }): Promise<ManagedDatabaseRuntimeResourceRecord[]> {
        const limit = Math.max(1, Math.min(200, Math.trunc(input.limit)))
        return this.databaseService.db
            .select()
            .from(managedDatabaseRuntimeResources)
            .where(
                and(
                    inArray(managedDatabaseRuntimeResources.status, [
                        'active',
                        'provisioning',
                        'failed',
                    ]),
                    isNotNull(managedDatabaseRuntimeResources.lastOperationId)
                )
            )
            .orderBy(asc(managedDatabaseRuntimeResources.updatedAt))
            .limit(limit)
    }
}

export function liveManagedDatabaseNonDockerSource(
    databaseService: GlobalDatabaseServiceShape
): ManagedDatabaseNonDockerSourcePortShape {
    return {
        resolve: (input) =>
            Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await databaseService.db
                        .select({
                            id: managedDatabases.id,
                            projectId: managedDatabases.projectId,
                            serviceId: managedDatabases.serviceId,
                            name: managedDatabases.name,
                            engine: managedDatabases.engine,
                            image: managedDatabases.image,
                            port: managedDatabases.port,
                            databaseName: managedDatabases.databaseName,
                            username: managedDatabases.username,
                            password: managedDatabases.password,
                            status: managedDatabases.status,
                            volumeName: managedDatabases.volumeName,
                            metadata: managedDatabases.metadata,
                        })
                        .from(managedDatabases)
                        .innerJoin(
                            services,
                            eq(services.id, managedDatabases.serviceId)
                        )
                        .where(
                            and(
                                eq(
                                    managedDatabases.id,
                                    input.managedDatabaseId
                                ),
                                eq(
                                    services.projectId,
                                    managedDatabases.projectId
                                ),
                                eq(
                                    services.organizationId,
                                    input.organizationId
                                )
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return null
                    return {
                        id: row.id,
                        organizationId: input.organizationId,
                        projectId: row.projectId,
                        serviceId: row.serviceId,
                        name: row.name,
                        engine: row.engine,
                        image: row.image,
                        port: row.port,
                        databaseName: row.databaseName,
                        username: row.username,
                        password: row.password,
                        status: row.status,
                        volumeName: row.volumeName,
                        metadata: row.metadata,
                    }
                },
                catch: (error) => error,
            }),
    }
}
