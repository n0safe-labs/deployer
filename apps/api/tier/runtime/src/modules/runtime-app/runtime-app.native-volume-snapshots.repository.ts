import { and, desc, eq, lt, or } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditOutcome,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppVolumeSnapshotOperations,
    type RuntimeAppVolumeSnapshotKind,
    type RuntimeAppVolumeSnapshotOperationInsert,
    type RuntimeAppVolumeSnapshotOperationRow,
    type RuntimeAppVolumeSnapshotProvider,
    type RuntimeAppVolumeSnapshotStatus,
} from '@deployer/schema/global/runtime/runtime-app-native-volume-snapshots'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeVolumeSnapshotOperationRow =
    RuntimeAppVolumeSnapshotOperationRow

export type RuntimeVolumeSnapshotOperationPatch = Partial<
    Pick<
        RuntimeAppVolumeSnapshotOperationInsert,
        | 'status'
        | 'externalNamespace'
        | 'externalName'
        | 'externalUid'
        | 'externalResourceVersion'
        | 'snapshotClass'
        | 'artifactRef'
        | 'restoreTargetVolume'
        | 'sizeBytes'
        | 'checksum'
        | 'refusalCode'
        | 'dependency'
        | 'manualPath'
        | 'error'
        | 'metadata'
        | 'startedAt'
        | 'finishedAt'
        | 'updatedAt'
    >
>

export type RuntimeVolumeSnapshotAuditEvent = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeVolumeSnapshotListFilters = {
    readonly limit: number
    readonly cursor: {
        readonly createdAt: Date
        readonly id: string
    } | null
    readonly volumeName?: string
    readonly provider?: RuntimeAppVolumeSnapshotProvider
    readonly status?: RuntimeAppVolumeSnapshotStatus
}

export type RuntimeAppNativeVolumeSnapshotsRepositoryShape = {
    readonly insertOperation: (
        input: RuntimeAppVolumeSnapshotOperationInsert
    ) => Promise<RuntimeVolumeSnapshotOperationRow>
    readonly updateOperation: (
        claims: WorkloadAssertionClaims,
        id: string,
        patch: RuntimeVolumeSnapshotOperationPatch
    ) => Promise<RuntimeVolumeSnapshotOperationRow | null>
    readonly findOperation: (
        claims: WorkloadAssertionClaims,
        id: string
    ) => Promise<RuntimeVolumeSnapshotOperationRow | null>
    readonly findByIdempotencyKey: (
        claims: WorkloadAssertionClaims,
        kind: RuntimeAppVolumeSnapshotKind,
        idempotencyKey: string
    ) => Promise<RuntimeVolumeSnapshotOperationRow | null>
    readonly findReadyBackupByExternalName: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly provider: RuntimeAppVolumeSnapshotProvider
        readonly volumeName: string
        readonly externalName: string
    }) => Promise<RuntimeVolumeSnapshotOperationRow | null>
    readonly listOperations: (
        claims: WorkloadAssertionClaims,
        filters: RuntimeVolumeSnapshotListFilters
    ) => Promise<RuntimeVolumeSnapshotOperationRow[]>
    readonly recordAudit: (
        event: RuntimeVolumeSnapshotAuditEvent
    ) => Promise<void>
}

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function tenantWhere(claims: WorkloadAssertionClaims) {
    return and(
        eq(
            runtimeAppVolumeSnapshotOperations.organizationId,
            claims.organizationId
        ),
        eq(runtimeAppVolumeSnapshotOperations.projectId, claims.projectId),
        eq(runtimeAppVolumeSnapshotOperations.serviceId, claims.serviceId),
        eq(runtimeAppVolumeSnapshotOperations.deploymentId, claims.deploymentId)
    )
}

/** Tenant-scoped ledger for native volume snapshot operations + audit rows. */
export class RuntimeAppNativeVolumeSnapshotsRepository extends Context.Service<
    RuntimeAppNativeVolumeSnapshotsRepository,
    RuntimeAppNativeVolumeSnapshotsRepositoryShape
>()('runtime/RuntimeAppNativeVolumeSnapshotsRepository') {
    static readonly live = class RuntimeAppNativeVolumeSnapshotsRepositoryImpl implements RuntimeAppNativeVolumeSnapshotsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async insertOperation(
            input: RuntimeAppVolumeSnapshotOperationInsert
        ): Promise<RuntimeVolumeSnapshotOperationRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppVolumeSnapshotOperations)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error(
                    'Volume snapshot operation insert returned no row'
                )
            }
            return row
        }

        async updateOperation(
            claims: WorkloadAssertionClaims,
            id: string,
            patch: RuntimeVolumeSnapshotOperationPatch
        ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
            if (!UUID_SHAPE.test(id)) return null
            const rows = await this.databaseService.db
                .update(runtimeAppVolumeSnapshotOperations)
                .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
                .where(
                    and(
                        tenantWhere(claims),
                        eq(runtimeAppVolumeSnapshotOperations.id, id)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async findOperation(
            claims: WorkloadAssertionClaims,
            id: string
        ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
            if (!UUID_SHAPE.test(id)) return null
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppVolumeSnapshotOperations)
                .where(
                    and(
                        tenantWhere(claims),
                        eq(runtimeAppVolumeSnapshotOperations.id, id)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findByIdempotencyKey(
            claims: WorkloadAssertionClaims,
            kind: RuntimeAppVolumeSnapshotKind,
            idempotencyKey: string
        ): Promise<RuntimeVolumeSnapshotOperationRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppVolumeSnapshotOperations)
                .where(
                    and(
                        tenantWhere(claims),
                        eq(runtimeAppVolumeSnapshotOperations.kind, kind),
                        eq(
                            runtimeAppVolumeSnapshotOperations.idempotencyKey,
                            idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findReadyBackupByExternalName(input: {
            readonly claims: WorkloadAssertionClaims
            readonly provider: RuntimeAppVolumeSnapshotProvider
            readonly volumeName: string
            readonly externalName: string
        }): Promise<RuntimeVolumeSnapshotOperationRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppVolumeSnapshotOperations)
                .where(
                    and(
                        tenantWhere(input.claims),
                        eq(runtimeAppVolumeSnapshotOperations.kind, 'backup'),
                        eq(runtimeAppVolumeSnapshotOperations.status, 'ready'),
                        eq(
                            runtimeAppVolumeSnapshotOperations.provider,
                            input.provider
                        ),
                        eq(
                            runtimeAppVolumeSnapshotOperations.volumeName,
                            input.volumeName
                        ),
                        eq(
                            runtimeAppVolumeSnapshotOperations.externalName,
                            input.externalName
                        )
                    )
                )
                .orderBy(
                    desc(runtimeAppVolumeSnapshotOperations.createdAt),
                    desc(runtimeAppVolumeSnapshotOperations.id)
                )
                .limit(1)
            return rows[0] ?? null
        }

        async listOperations(
            claims: WorkloadAssertionClaims,
            filters: RuntimeVolumeSnapshotListFilters
        ): Promise<RuntimeVolumeSnapshotOperationRow[]> {
            const conditions = [tenantWhere(claims)]
            if (filters.volumeName !== undefined) {
                conditions.push(
                    eq(
                        runtimeAppVolumeSnapshotOperations.volumeName,
                        filters.volumeName
                    )
                )
            }
            if (filters.provider !== undefined) {
                conditions.push(
                    eq(
                        runtimeAppVolumeSnapshotOperations.provider,
                        filters.provider
                    )
                )
            }
            if (filters.status !== undefined) {
                conditions.push(
                    eq(
                        runtimeAppVolumeSnapshotOperations.status,
                        filters.status
                    )
                )
            }
            if (filters.cursor !== null) {
                const cursorCondition = or(
                    lt(
                        runtimeAppVolumeSnapshotOperations.createdAt,
                        filters.cursor.createdAt
                    ),
                    and(
                        eq(
                            runtimeAppVolumeSnapshotOperations.createdAt,
                            filters.cursor.createdAt
                        ),
                        lt(
                            runtimeAppVolumeSnapshotOperations.id,
                            filters.cursor.id
                        )
                    )
                )
                if (cursorCondition !== undefined) {
                    conditions.push(cursorCondition)
                }
            }
            return this.databaseService.db
                .select()
                .from(runtimeAppVolumeSnapshotOperations)
                .where(and(...conditions))
                .orderBy(
                    desc(runtimeAppVolumeSnapshotOperations.createdAt),
                    desc(runtimeAppVolumeSnapshotOperations.id)
                )
                .limit(filters.limit)
        }

        async recordAudit(
            event: RuntimeVolumeSnapshotAuditEvent
        ): Promise<void> {
            const claims = event.claims
            await this.databaseService.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }
    }
}
