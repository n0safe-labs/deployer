import { and, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { RuntimeAppWorkloadCredentialListQuery } from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'
import {
    workloadCredentialEvents,
    workloadCredentialNodeSyncs,
    workloadCredentialsLifecycle,
    type WorkloadCredentialEventType,
    type WorkloadCredentialNodeSyncStatus,
} from '@deployer/schema/global/runtime/workload-credential-lifecycle'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type RuntimeAppWorkloadCredentialRecord = {
    readonly credentialId: string
    readonly tokenHash: string
    readonly organizationId: string
    readonly projectId: string
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly environmentId: string | null
    readonly nodeId: string
    readonly targetNodeIds: readonly string[]
    readonly scopes: readonly string[]
    readonly status: 'active' | 'retiring' | 'revoked'
    readonly generation: number
    readonly issuedAt: number
    readonly expiresAt: number
    readonly rotatedFrom: string | null
    readonly overlapExpiresAt: number | null
    readonly revokedAt: number | null
    readonly renewedAt: number | null
    readonly rotationReason: string | null
    readonly revokedBy: string | null
    readonly revokeReason: string | null
    readonly auditRequestId: string | null
}

export type RuntimeAppWorkloadCredentialEventRecord = {
    readonly id: string
    readonly credentialId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly nodeId: string | null
    readonly eventType: WorkloadCredentialEventType
    readonly actor: string | null
    readonly reason: string | null
    readonly generation: number
    readonly metadata: Record<string, unknown> | null
    readonly auditRequestId: string | null
    readonly occurredAt: number
}

export type RuntimeAppWorkloadCredentialNodeSyncRecord = {
    readonly id: string
    readonly credentialId: string
    readonly organizationId: string
    readonly nodeId: string
    readonly targetNodeId: string
    readonly status: WorkloadCredentialNodeSyncStatus
    readonly generation: number
    readonly syncedAt: number | null
    readonly error: string | null
    readonly attempt: number
    readonly createdAt: number
    readonly updatedAt: number
}

export type RuntimeAppWorkloadCredentialEventInput = {
    readonly credentialId: string
    readonly organizationId: string
    readonly projectId?: string | null
    readonly deploymentId?: string | null
    readonly serviceId?: string | null
    readonly nodeId?: string | null
    readonly eventType: WorkloadCredentialEventType
    readonly actor?: string | null
    readonly reason?: string | null
    readonly generation: number
    readonly metadata?: Record<string, unknown> | null
    readonly auditRequestId?: string | null
    readonly occurredAt: number
}

export type RuntimeAppWorkloadCredentialNodeSyncInput = {
    readonly credentialId: string
    readonly organizationId: string
    readonly nodeId: string
    readonly targetNodeId: string
    readonly status: WorkloadCredentialNodeSyncStatus
    readonly generation: number
    readonly syncedAt: number | null
    readonly error: string | null
    readonly nowMs: number
}

export type RotateBffWorkloadCredentialInput = {
    readonly organizationId: string
    readonly credentialId: string
    readonly newCredentialId: string
    readonly tokenHash: string
    readonly generation: number
    readonly nowMs: number
    readonly overlapMs: number
    readonly targetNodeIds: readonly string[]
    readonly actorUserId: string
    readonly reason: string | null
    readonly requestId: string | null
}

export type RevokeBffWorkloadCredentialInput = {
    readonly organizationId: string
    readonly credentialId: string
    readonly nowMs: number
    readonly actorUserId: string
    readonly reason: string
    readonly requestId: string | null
}

export type RuntimeAppWorkloadCredentialsRepositoryShape = {
    readonly list: (
        organizationId: string,
        filter: RuntimeAppWorkloadCredentialListQuery
    ) => Effect.Effect<
        readonly RuntimeAppWorkloadCredentialRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findForOrganization: (
        organizationId: string,
        credentialId: string
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listForWorkload: (
        organizationId: string,
        workloadId: string
    ) => Effect.Effect<
        readonly RuntimeAppWorkloadCredentialRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly listEvents: (
        organizationId: string,
        credentialId: string
    ) => Effect.Effect<
        readonly RuntimeAppWorkloadCredentialEventRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly listNodeSyncs: (
        organizationId: string,
        credentialId: string
    ) => Effect.Effect<
        readonly RuntimeAppWorkloadCredentialNodeSyncRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly rotate: (input: RotateBffWorkloadCredentialInput) => Effect.Effect<
        {
            readonly credential: RuntimeAppWorkloadCredentialRecord
            readonly credentials: readonly RuntimeAppWorkloadCredentialRecord[]
            readonly priorCredentialId: string
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly revoke: (input: RevokeBffWorkloadCredentialInput) => Effect.Effect<
        {
            readonly credential: RuntimeAppWorkloadCredentialRecord
            readonly credentials: readonly RuntimeAppWorkloadCredentialRecord[]
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordNodeSync: (
        input: RuntimeAppWorkloadCredentialNodeSyncInput
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialNodeSyncRecord,
        StorageFailure,
        DatabasePort
    >
    readonly recordEvent: (
        input: RuntimeAppWorkloadCredentialEventInput
    ) => Effect.Effect<
        RuntimeAppWorkloadCredentialEventRecord,
        StorageFailure,
        DatabasePort
    >
}

const MAX_OVERLAP_MS = 72 * 60 * 60 * 1_000

const rowToCredential = (
    row: typeof workloadCredentialsLifecycle.$inferSelect
): RuntimeAppWorkloadCredentialRecord => ({
    credentialId: row.credentialId,
    tokenHash: row.tokenHash,
    organizationId: row.organizationId,
    projectId: row.projectId,
    workloadId: row.workloadId,
    serviceId: row.serviceId,
    deploymentId: row.deploymentId,
    environment: row.environment,
    environmentId: row.environmentId,
    nodeId: row.nodeId,
    targetNodeIds: [...row.targetNodeIds],
    scopes: [...row.scopes],
    status: row.status,
    generation: row.generation,
    issuedAt: row.issuedAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
    rotatedFrom: row.rotatedFrom,
    overlapExpiresAt: row.overlapExpiresAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
    renewedAt: row.renewedAt?.getTime() ?? null,
    rotationReason: row.rotationReason,
    revokedBy: row.revokedBy,
    revokeReason: row.revokeReason,
    auditRequestId: row.auditRequestId,
})

const rowToEvent = (
    row: typeof workloadCredentialEvents.$inferSelect
): RuntimeAppWorkloadCredentialEventRecord => ({
    id: row.id,
    credentialId: row.credentialId,
    organizationId: row.organizationId,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    serviceId: row.serviceId,
    nodeId: row.nodeId,
    eventType: row.eventType,
    actor: row.actor,
    reason: row.reason,
    generation: row.generation,
    metadata: row.metadata,
    auditRequestId: row.auditRequestId,
    occurredAt: row.occurredAt.getTime(),
})

const rowToSync = (
    row: typeof workloadCredentialNodeSyncs.$inferSelect
): RuntimeAppWorkloadCredentialNodeSyncRecord => ({
    id: row.id,
    credentialId: row.credentialId,
    organizationId: row.organizationId,
    nodeId: row.nodeId,
    targetNodeId: row.targetNodeId,
    status: row.status,
    generation: row.generation,
    syncedAt: row.syncedAt?.getTime() ?? null,
    error: row.error,
    attempt: row.attempt,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
})

/**
 * BFF-owned operator credential store. Every read/write is scoped by the
 * caller's organization id (`and(org, credentialId)`), so a credential in
 * another tenant reads as not-found and cannot be rotated or revoked.
 */
export class RuntimeAppWorkloadCredentialsRepository extends Context.Service<
    RuntimeAppWorkloadCredentialsRepository,
    RuntimeAppWorkloadCredentialsRepositoryShape
>()('bff/RuntimeAppWorkloadCredentialsRepository') {
    static readonly live = class RuntimeAppWorkloadCredentialsRepositoryImpl implements RuntimeAppWorkloadCredentialsRepositoryShape {
        list(
            organizationId: string,
            filter: RuntimeAppWorkloadCredentialListQuery
        ): ReturnType<RuntimeAppWorkloadCredentialsRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(
                            workloadCredentialsLifecycle.organizationId,
                            organizationId
                        ),
                        ...(filter.projectId === undefined
                            ? []
                            : [
                                  eq(
                                      workloadCredentialsLifecycle.projectId,
                                      filter.projectId
                                  ),
                              ]),
                        ...(filter.deploymentId === undefined
                            ? []
                            : [
                                  eq(
                                      workloadCredentialsLifecycle.deploymentId,
                                      filter.deploymentId
                                  ),
                              ]),
                        ...(filter.serviceId === undefined
                            ? []
                            : [
                                  eq(
                                      workloadCredentialsLifecycle.serviceId,
                                      filter.serviceId
                                  ),
                              ]),
                        ...(filter.workloadId === undefined
                            ? []
                            : [
                                  eq(
                                      workloadCredentialsLifecycle.workloadId,
                                      filter.workloadId
                                  ),
                              ]),
                        ...(filter.status === undefined
                            ? []
                            : [
                                  eq(
                                      workloadCredentialsLifecycle.status,
                                      filter.status
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select()
                        .from(workloadCredentialsLifecycle)
                        .where(and(...clauses))
                        .orderBy(desc(workloadCredentialsLifecycle.issuedAt))
                        .limit(filter.limit)
                    return rows.map(rowToCredential)
                })
            })
        }

        findForOrganization(
            organizationId: string,
            credentialId: string
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['findForOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(workloadCredentialsLifecycle)
                        .where(
                            and(
                                eq(
                                    workloadCredentialsLifecycle.organizationId,
                                    organizationId
                                ),
                                eq(
                                    workloadCredentialsLifecycle.credentialId,
                                    credentialId
                                )
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : rowToCredential(row)
                })
            })
        }

        listForWorkload(
            organizationId: string,
            workloadId: string
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['listForWorkload']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(workloadCredentialsLifecycle)
                        .where(
                            and(
                                eq(
                                    workloadCredentialsLifecycle.organizationId,
                                    organizationId
                                ),
                                eq(
                                    workloadCredentialsLifecycle.workloadId,
                                    workloadId
                                )
                            )
                        )
                    return rows.map(rowToCredential)
                })
            })
        }

        listEvents(
            organizationId: string,
            credentialId: string
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['listEvents']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(workloadCredentialEvents)
                        .where(
                            and(
                                eq(
                                    workloadCredentialEvents.organizationId,
                                    organizationId
                                ),
                                eq(
                                    workloadCredentialEvents.credentialId,
                                    credentialId
                                )
                            )
                        )
                        .orderBy(desc(workloadCredentialEvents.occurredAt))
                    return rows.map(rowToEvent)
                })
            })
        }

        listNodeSyncs(
            organizationId: string,
            credentialId: string
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['listNodeSyncs']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(workloadCredentialNodeSyncs)
                        .where(
                            and(
                                eq(
                                    workloadCredentialNodeSyncs.organizationId,
                                    organizationId
                                ),
                                eq(
                                    workloadCredentialNodeSyncs.credentialId,
                                    credentialId
                                )
                            )
                        )
                    return rows.map(rowToSync)
                })
            })
        }

        rotate(
            input: RotateBffWorkloadCredentialInput
        ): ReturnType<RuntimeAppWorkloadCredentialsRepositoryShape['rotate']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db.transaction(async (tx) => {
                        const [sourceRow] = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                and(
                                    eq(
                                        workloadCredentialsLifecycle.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        input.credentialId
                                    )
                                )
                            )
                            .limit(1)
                        if (sourceRow === undefined) return null
                        const source = rowToCredential(sourceRow)
                        const workloadRows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                and(
                                    eq(
                                        workloadCredentialsLifecycle.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        workloadCredentialsLifecycle.workloadId,
                                        source.workloadId
                                    )
                                )
                            )
                        const now = new Date(input.nowMs)
                        const overlapMs = Math.min(
                            Math.max(0, Math.floor(input.overlapMs)),
                            MAX_OVERLAP_MS
                        )
                        for (const row of workloadRows) {
                            if (row.status !== 'active') continue
                            const overlapExpiresAt = new Date(
                                Math.min(
                                    input.nowMs + overlapMs,
                                    row.expiresAt.getTime()
                                )
                            )
                            await tx
                                .update(workloadCredentialsLifecycle)
                                .set({
                                    status: 'retiring',
                                    overlapExpiresAt,
                                    updatedAt: now,
                                })
                                .where(
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        row.credentialId
                                    )
                                )
                        }
                        const targetNodeIds = [
                            ...new Set(input.targetNodeIds),
                        ].sort()
                        const priorActive = workloadRows
                            .filter((row) => row.status === 'active')
                            .sort(
                                (left, right) =>
                                    right.generation - left.generation ||
                                    right.issuedAt.getTime() -
                                        left.issuedAt.getTime()
                            )[0]
                        await tx.insert(workloadCredentialsLifecycle).values({
                            credentialId: input.newCredentialId,
                            tokenHash: input.tokenHash,
                            organizationId: source.organizationId,
                            projectId: source.projectId,
                            workloadId: source.workloadId,
                            serviceId: source.serviceId,
                            deploymentId: source.deploymentId,
                            environment: source.environment,
                            environmentId: source.environmentId,
                            nodeId: targetNodeIds[0] ?? source.nodeId,
                            targetNodeIds,
                            scopes: [...source.scopes],
                            status: 'active',
                            generation: input.generation,
                            issuedAt: now,
                            expiresAt: new Date(
                                input.nowMs + 7 * 24 * 60 * 60 * 1_000
                            ),
                            rotatedFrom:
                                priorActive?.credentialId ??
                                source.credentialId,
                            overlapExpiresAt: null,
                            revokedAt: null,
                            renewedAt: now,
                            rotationReason: input.reason,
                            revokedBy: null,
                            revokeReason: null,
                            auditRequestId: input.requestId,
                            createdBy: input.actorUserId,
                            createdAt: now,
                            updatedAt: now,
                        })
                        await tx.insert(workloadCredentialEvents).values({
                            credentialId: input.newCredentialId,
                            organizationId: source.organizationId,
                            projectId: source.projectId,
                            deploymentId: source.deploymentId,
                            serviceId: source.serviceId,
                            eventType: 'rotated',
                            actor: input.actorUserId,
                            reason: input.reason,
                            generation: input.generation,
                            metadata: {
                                priorCredentialId: source.credentialId,
                                targetNodeIds,
                            },
                            auditRequestId: input.requestId,
                            occurredAt: now,
                        })
                        const rows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                and(
                                    eq(
                                        workloadCredentialsLifecycle.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        workloadCredentialsLifecycle.workloadId,
                                        source.workloadId
                                    )
                                )
                            )
                        const credentials = rows.map(rowToCredential)
                        const credential = credentials.find(
                            (entry) =>
                                entry.credentialId === input.newCredentialId
                        )
                        if (credential === undefined) {
                            throw new Error(
                                'the rotated workload credential was not persisted'
                            )
                        }
                        return {
                            credential,
                            credentials,
                            priorCredentialId: source.credentialId,
                        }
                    })
                )
            })
        }

        revoke(
            input: RevokeBffWorkloadCredentialInput
        ): ReturnType<RuntimeAppWorkloadCredentialsRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db.transaction(async (tx) => {
                        const [row] = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                and(
                                    eq(
                                        workloadCredentialsLifecycle.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        workloadCredentialsLifecycle.credentialId,
                                        input.credentialId
                                    )
                                )
                            )
                            .limit(1)
                        if (row === undefined) return null
                        const now = new Date(input.nowMs)
                        if (row.status !== 'revoked') {
                            await tx
                                .update(workloadCredentialsLifecycle)
                                .set({
                                    status: 'revoked',
                                    revokedAt: now,
                                    revokedBy: input.actorUserId,
                                    revokeReason: input.reason,
                                    auditRequestId: input.requestId,
                                    updatedAt: now,
                                })
                                .where(
                                    and(
                                        eq(
                                            workloadCredentialsLifecycle.organizationId,
                                            input.organizationId
                                        ),
                                        eq(
                                            workloadCredentialsLifecycle.credentialId,
                                            input.credentialId
                                        )
                                    )
                                )
                            await tx.insert(workloadCredentialEvents).values({
                                credentialId: input.credentialId,
                                organizationId: row.organizationId,
                                projectId: row.projectId,
                                deploymentId: row.deploymentId,
                                serviceId: row.serviceId,
                                eventType: 'revoked',
                                actor: input.actorUserId,
                                reason: input.reason,
                                generation: row.generation,
                                metadata: { targetNodeIds: row.targetNodeIds },
                                auditRequestId: input.requestId,
                                occurredAt: now,
                            })
                        }
                        const rows = await tx
                            .select()
                            .from(workloadCredentialsLifecycle)
                            .where(
                                and(
                                    eq(
                                        workloadCredentialsLifecycle.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        workloadCredentialsLifecycle.workloadId,
                                        row.workloadId
                                    )
                                )
                            )
                        const credentials = rows.map(rowToCredential)
                        const credential = credentials.find(
                            (entry) => entry.credentialId === input.credentialId
                        )
                        return {
                            credential: credential ?? rowToCredential(row),
                            credentials,
                        }
                    })
                )
            })
        }

        recordNodeSync(
            input: RuntimeAppWorkloadCredentialNodeSyncInput
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['recordNodeSync']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(workloadCredentialNodeSyncs)
                        .values({
                            credentialId: input.credentialId,
                            organizationId: input.organizationId,
                            nodeId: input.nodeId,
                            targetNodeId: input.targetNodeId,
                            status: input.status,
                            generation: input.generation,
                            syncedAt:
                                input.syncedAt === null
                                    ? null
                                    : new Date(input.syncedAt),
                            error: input.error,
                            attempt: 1,
                            createdAt: new Date(input.nowMs),
                            updatedAt: new Date(input.nowMs),
                        })
                        .onConflictDoUpdate({
                            target: [
                                workloadCredentialNodeSyncs.credentialId,
                                workloadCredentialNodeSyncs.nodeId,
                            ],
                            set: {
                                targetNodeId: input.targetNodeId,
                                status: input.status,
                                generation: input.generation,
                                syncedAt:
                                    input.syncedAt === null
                                        ? null
                                        : new Date(input.syncedAt),
                                error: input.error,
                                attempt: sql`${workloadCredentialNodeSyncs.attempt} + 1`,
                                updatedAt: new Date(input.nowMs),
                            },
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'workload credential node sync upsert returned no row'
                        )
                    }
                    return rowToSync(row)
                })
            })
        }

        recordEvent(
            input: RuntimeAppWorkloadCredentialEventInput
        ): ReturnType<
            RuntimeAppWorkloadCredentialsRepositoryShape['recordEvent']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(workloadCredentialEvents)
                        .values({
                            credentialId: input.credentialId,
                            organizationId: input.organizationId,
                            projectId: input.projectId ?? null,
                            deploymentId: input.deploymentId ?? null,
                            serviceId: input.serviceId ?? null,
                            nodeId: input.nodeId ?? null,
                            eventType: input.eventType,
                            actor: input.actor ?? null,
                            reason: input.reason ?? null,
                            generation: input.generation,
                            metadata: input.metadata ?? null,
                            auditRequestId: input.auditRequestId ?? null,
                            occurredAt: new Date(input.occurredAt),
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'workload credential event insert returned no row'
                        )
                    }
                    return rowToEvent(row)
                })
            })
        }
    }
}
