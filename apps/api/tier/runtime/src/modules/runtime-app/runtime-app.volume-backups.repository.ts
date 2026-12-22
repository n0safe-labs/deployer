import { Context, Effect } from 'effect'
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeVolumeBackupRunKind,
    RuntimeVolumeBackupRunStatus,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditOutcome,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppVolumeBackupRuns,
    runtimeAppVolumeBackups,
    type RuntimeAppVolumeBackupInsert,
    type RuntimeAppVolumeBackupRow,
    type RuntimeAppVolumeBackupRunInsert,
    type RuntimeAppVolumeBackupRunRow,
} from '@deployer/schema/global/runtime/runtime-app-volume-backups'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeAppVolumeBackupAuditEvent = {
    readonly claims: WorkloadAssertionClaims
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: RuntimeAppAuditOutcome
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppVolumeBackupListFilters = {
    readonly limit: number
    readonly cursor: { readonly createdAt: Date; readonly id: string } | null
    readonly volumeName: string | null
}

export type RuntimeAppVolumeBackupRunPatch = {
    readonly status?: RuntimeVolumeBackupRunStatus
    readonly error?: string | null
    readonly checksum?: string | null
    readonly detail?: Record<string, unknown>
    readonly finishedAt?: Date | null
}

export type RuntimeAppVolumeBackupsRepositoryShape = {
    readonly countActiveBackups: (
        claims: WorkloadAssertionClaims,
        volumeName: string
    ) => Promise<number>
    readonly insertBackup: (
        input: RuntimeAppVolumeBackupInsert & { readonly id: string }
    ) => Promise<RuntimeAppVolumeBackupRow>
    readonly updateBackupReady: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly backupId: string
        readonly status?: 'pending' | 'ready'
        readonly sizeBytes: number
        readonly checksum: string | null
        readonly storageLocation: string
        readonly credentialRef: string | null
        readonly manifest: Record<string, unknown>
        readonly updatedAt: Date
    }) => Promise<RuntimeAppVolumeBackupRow | null>
    readonly markBackupFailed: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly backupId: string
        readonly error: string
        readonly updatedAt: Date
    }) => Promise<void>
    readonly markBackupDeleted: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly backupId: string
        readonly deletedAt: Date
    }) => Promise<void>
    readonly findBackup: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly backupId: string
        readonly includeDeleted?: boolean
    }) => Promise<RuntimeAppVolumeBackupRow | null>
    readonly listBackups: (
        claims: WorkloadAssertionClaims,
        filters: RuntimeAppVolumeBackupListFilters
    ) => Promise<RuntimeAppVolumeBackupRow[]>
    readonly insertRun: (
        input: RuntimeAppVolumeBackupRunInsert & { readonly id: string }
    ) => Promise<RuntimeAppVolumeBackupRunRow>
    readonly findRunByIdempotency: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly kind: RuntimeVolumeBackupRunKind
        readonly idempotencyKey: string
    }) => Promise<RuntimeAppVolumeBackupRunRow | null>
    readonly updateRun: (input: {
        readonly claims: WorkloadAssertionClaims
        readonly runId: string
        readonly patch: RuntimeAppVolumeBackupRunPatch
    }) => Promise<RuntimeAppVolumeBackupRunRow | null>
    readonly recordAudit: (
        event: RuntimeAppVolumeBackupAuditEvent
    ) => Promise<void>
}

function scopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppVolumeBackups.organizationId, claims.organizationId),
        eq(runtimeAppVolumeBackups.serviceId, claims.serviceId),
        eq(runtimeAppVolumeBackups.deploymentId, claims.deploymentId),
    ]
}

function runScopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(runtimeAppVolumeBackupRuns.organizationId, claims.organizationId),
        eq(runtimeAppVolumeBackupRuns.serviceId, claims.serviceId),
        eq(runtimeAppVolumeBackupRuns.deploymentId, claims.deploymentId),
    ]
}

export class RuntimeAppVolumeBackupsRepository extends Context.Service<
    RuntimeAppVolumeBackupsRepository,
    RuntimeAppVolumeBackupsRepositoryShape
>()('runtime/RuntimeAppVolumeBackupsRepository') {
    static readonly live = class RuntimeAppVolumeBackupsRepositoryImpl implements RuntimeAppVolumeBackupsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async countActiveBackups(
            claims: WorkloadAssertionClaims,
            volumeName: string
        ): Promise<number> {
            const rows = await this.databaseService.db
                .select({ id: runtimeAppVolumeBackups.id })
                .from(runtimeAppVolumeBackups)
                .where(
                    and(
                        ...scopeConditions(claims),
                        eq(runtimeAppVolumeBackups.volumeName, volumeName),
                        isNull(runtimeAppVolumeBackups.deletedAt)
                    )
                )
            return rows.length
        }

        async insertBackup(
            input: RuntimeAppVolumeBackupInsert & { readonly id: string }
        ): Promise<RuntimeAppVolumeBackupRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppVolumeBackups)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('The volume backup row was not created')
            }
            return row
        }

        async updateBackupReady(input: {
            readonly claims: WorkloadAssertionClaims
            readonly backupId: string
            readonly status?: 'pending' | 'ready'
            readonly sizeBytes: number
            readonly checksum: string | null
            readonly storageLocation: string
            readonly credentialRef: string | null
            readonly manifest: Record<string, unknown>
            readonly updatedAt: Date
        }): Promise<RuntimeAppVolumeBackupRow | null> {
            const rows = await this.databaseService.db
                .update(runtimeAppVolumeBackups)
                .set({
                    status: input.status ?? 'ready',
                    sizeBytes: input.sizeBytes,
                    checksum: input.checksum,
                    storageLocation: input.storageLocation,
                    credentialRef: input.credentialRef,
                    manifest: input.manifest,
                    error: null,
                    updatedAt: input.updatedAt,
                })
                .where(
                    and(
                        eq(runtimeAppVolumeBackups.id, input.backupId),
                        ...scopeConditions(input.claims),
                        isNull(runtimeAppVolumeBackups.deletedAt)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async markBackupFailed(input: {
            readonly claims: WorkloadAssertionClaims
            readonly backupId: string
            readonly error: string
            readonly updatedAt: Date
        }): Promise<void> {
            await this.databaseService.db
                .update(runtimeAppVolumeBackups)
                .set({
                    status: 'failed',
                    error: input.error,
                    updatedAt: input.updatedAt,
                })
                .where(
                    and(
                        eq(runtimeAppVolumeBackups.id, input.backupId),
                        ...scopeConditions(input.claims)
                    )
                )
        }

        async markBackupDeleted(input: {
            readonly claims: WorkloadAssertionClaims
            readonly backupId: string
            readonly deletedAt: Date
        }): Promise<void> {
            await this.databaseService.db
                .update(runtimeAppVolumeBackups)
                .set({
                    deletedAt: input.deletedAt,
                    updatedAt: input.deletedAt,
                })
                .where(
                    and(
                        eq(runtimeAppVolumeBackups.id, input.backupId),
                        ...scopeConditions(input.claims),
                        isNull(runtimeAppVolumeBackups.deletedAt)
                    )
                )
        }

        async findBackup(input: {
            readonly claims: WorkloadAssertionClaims
            readonly backupId: string
            readonly includeDeleted?: boolean
        }): Promise<RuntimeAppVolumeBackupRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppVolumeBackups)
                .where(
                    and(
                        eq(runtimeAppVolumeBackups.id, input.backupId),
                        ...scopeConditions(input.claims),
                        ...(input.includeDeleted === true
                            ? []
                            : [isNull(runtimeAppVolumeBackups.deletedAt)])
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async listBackups(
            claims: WorkloadAssertionClaims,
            filters: RuntimeAppVolumeBackupListFilters
        ): Promise<RuntimeAppVolumeBackupRow[]> {
            const cursor =
                filters.cursor === null
                    ? []
                    : [
                          or(
                              lt(
                                  runtimeAppVolumeBackups.createdAt,
                                  filters.cursor.createdAt
                              ),
                              and(
                                  eq(
                                      runtimeAppVolumeBackups.createdAt,
                                      filters.cursor.createdAt
                                  ),
                                  lt(
                                      runtimeAppVolumeBackups.id,
                                      filters.cursor.id
                                  )
                              )
                          ),
                      ]
            return this.databaseService.db
                .select()
                .from(runtimeAppVolumeBackups)
                .where(
                    and(
                        ...scopeConditions(claims),
                        isNull(runtimeAppVolumeBackups.deletedAt),
                        ...(filters.volumeName === null
                            ? []
                            : [
                                  eq(
                                      runtimeAppVolumeBackups.volumeName,
                                      filters.volumeName
                                  ),
                              ]),
                        ...cursor
                    )
                )
                .orderBy(
                    desc(runtimeAppVolumeBackups.createdAt),
                    desc(runtimeAppVolumeBackups.id)
                )
                .limit(filters.limit)
        }

        async insertRun(
            input: RuntimeAppVolumeBackupRunInsert & { readonly id: string }
        ): Promise<RuntimeAppVolumeBackupRunRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppVolumeBackupRuns)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('The volume backup run row was not created')
            }
            return row
        }

        async findRunByIdempotency(input: {
            readonly claims: WorkloadAssertionClaims
            readonly kind: RuntimeVolumeBackupRunKind
            readonly idempotencyKey: string
        }): Promise<RuntimeAppVolumeBackupRunRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppVolumeBackupRuns)
                .where(
                    and(
                        ...runScopeConditions(input.claims),
                        eq(runtimeAppVolumeBackupRuns.kind, input.kind),
                        eq(
                            runtimeAppVolumeBackupRuns.idempotencyKey,
                            input.idempotencyKey
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async updateRun(input: {
            readonly claims: WorkloadAssertionClaims
            readonly runId: string
            readonly patch: RuntimeAppVolumeBackupRunPatch
        }): Promise<RuntimeAppVolumeBackupRunRow | null> {
            const patch: Partial<
                typeof runtimeAppVolumeBackupRuns.$inferInsert
            > = {}
            if (input.patch.status !== undefined) {
                patch.status = input.patch.status
            }
            if (input.patch.error !== undefined) {
                patch.error = input.patch.error
            }
            if (input.patch.checksum !== undefined) {
                patch.checksum = input.patch.checksum
            }
            if (input.patch.detail !== undefined) {
                patch.detail = input.patch.detail
            }
            if (input.patch.finishedAt !== undefined) {
                patch.finishedAt = input.patch.finishedAt
            }
            const rows = await this.databaseService.db
                .update(runtimeAppVolumeBackupRuns)
                .set(patch)
                .where(
                    and(
                        eq(runtimeAppVolumeBackupRuns.id, input.runId),
                        ...runScopeConditions(input.claims)
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async recordAudit(
            event: RuntimeAppVolumeBackupAuditEvent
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

/** Record an audit event without ever masking the primary outcome. */
export function recordRuntimeAppVolumeBackupAudit(
    repository: Pick<RuntimeAppVolumeBackupsRepositoryShape, 'recordAudit'>,
    event: RuntimeAppVolumeBackupAuditEvent
): Effect.Effect<void, never> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            await repository.recordAudit(event)
            signal.throwIfAborted()
        },
        catch: (cause) => cause,
    }).pipe(Effect.catch(() => Effect.void))
}
