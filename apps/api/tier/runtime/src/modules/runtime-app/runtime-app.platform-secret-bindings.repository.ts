import {
    and,
    asc,
    desc,
    eq,
    gt,
    inArray,
    isNotNull,
    isNull,
    lt,
    lte,
    ne,
    or,
    sql,
} from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    platformSecrets,
    platformSecretVersions,
    type PlatformSecretKind,
    type PlatformSecretVersionStatus,
} from '@deployer/schema/global/runtime/platform-secret'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppPlatformSecretBindings,
    runtimeAppStepUpProofs,
    type RuntimeAppPlatformSecretBindingStatus,
    type RuntimeAppPlatformSecretVersionMode,
    type RuntimeAppStepUpProofInsert,
    type RuntimeAppStepUpProofRow,
} from '@deployer/schema/global/runtime/runtime-app-platform-secret-bindings'
import {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
    type RuntimeAppSecretGrantRow,
    type RuntimeAppSecretLeaseInsert,
    type RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import type { RuntimePlatformSecretBindingCursor } from './runtime-app.platform-secret-bindings.rules'

export type RuntimePlatformSecretBindingSummaryRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly grantId: string | null
    readonly platformSecretId: string
    readonly platformSecretKey: string
    readonly versionMode: RuntimeAppPlatformSecretVersionMode
    readonly pinnedVersion: number | null
    readonly status: RuntimeAppPlatformSecretBindingStatus
    readonly expiresAt: Date | null
    readonly rotatedAt: Date | null
    readonly revision: number
    readonly createdBy: string | null
    readonly revokedBy: string | null
    readonly revokedAt: Date | null
    readonly metadata: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimePlatformSecretBindingRecord =
    RuntimePlatformSecretBindingSummaryRecord & {
        /** Decrypted in memory by the `encryptedText` codec; never returned. */
        readonly sealedReference: string
    }

export type RuntimePlatformSecretBindingExpiredRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly environment: string | null
    readonly serviceId: string
    readonly deploymentId: string | null
    readonly workloadId: string | null
    readonly platformSecretKey: string
    readonly expiresAt: Date
}

export type RuntimePlatformSecretBindingExpireInput = {
    readonly now: Date
    readonly limit: number
}

export type RuntimePlatformSecretRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly key: string
    readonly kind: PlatformSecretKind
    readonly currentVersion: number
}

export type RuntimePlatformSecretVersionRecord = {
    readonly id: string
    readonly secretId: string
    readonly version: number
    readonly kind: PlatformSecretKind
    /** Decrypted in memory by the `encryptedText` codec; never logged. */
    readonly value: string
    readonly status: PlatformSecretVersionStatus
    readonly retiredAt: Date | null
}

export type RuntimePlatformSecretBindingListInput = {
    readonly limit: number
    readonly cursor: RuntimePlatformSecretBindingCursor | null
    readonly status?: RuntimeAppPlatformSecretBindingStatus | undefined
    readonly now: Date
}

export type RuntimeAppPlatformSecretBindingsRepositoryShape = {
    readonly listBindings: (
        claims: WorkloadAssertionClaims,
        query: RuntimePlatformSecretBindingListInput
    ) => Promise<RuntimePlatformSecretBindingSummaryRecord[]>
    readonly findBindingById: (
        claims: WorkloadAssertionClaims,
        bindingId: string
    ) => Promise<RuntimePlatformSecretBindingRecord | null>
    readonly findBindingByKey: (
        claims: WorkloadAssertionClaims,
        key: string,
        now: Date
    ) => Promise<RuntimePlatformSecretBindingRecord | null>
    /** Bounded reaper sweep; optional so older test fakes stay assignable. */
    readonly expireExpiredBindings?: (
        input: RuntimePlatformSecretBindingExpireInput
    ) => Promise<RuntimePlatformSecretBindingExpiredRecord[]>
    readonly findGrantById: (
        grantId: string,
        organizationId: string
    ) => Promise<RuntimeAppSecretGrantRow | null>
    readonly findPlatformSecretById: (
        id: string,
        organizationId: string
    ) => Promise<RuntimePlatformSecretRecord | null>
    readonly findPlatformSecretVersion: (
        secretId: string,
        version: number
    ) => Promise<RuntimePlatformSecretVersionRecord | null>
    readonly insertLease: (
        input: RuntimeAppSecretLeaseInsert
    ) => Promise<RuntimeAppSecretLeaseRow>
    readonly recordAudit: (event: RuntimeAppAuditEventInsert) => Promise<void>
    readonly insertStepUpProof: (
        input: RuntimeAppStepUpProofInsert
    ) => Promise<RuntimeAppStepUpProofRow>
    readonly findStepUpProofByTokenHash: (
        tokenHash: string
    ) => Promise<RuntimeAppStepUpProofRow | null>
    readonly consumeStepUpProof: (input: {
        readonly id: string
        readonly now: Date
    }) => Promise<boolean>
}

const summaryColumns = {
    id: runtimeAppPlatformSecretBindings.id,
    organizationId: runtimeAppPlatformSecretBindings.organizationId,
    projectId: runtimeAppPlatformSecretBindings.projectId,
    environmentId: runtimeAppPlatformSecretBindings.environmentId,
    environment: runtimeAppPlatformSecretBindings.environment,
    serviceId: runtimeAppPlatformSecretBindings.serviceId,
    deploymentId: runtimeAppPlatformSecretBindings.deploymentId,
    workloadId: runtimeAppPlatformSecretBindings.workloadId,
    grantId: runtimeAppPlatformSecretBindings.grantId,
    platformSecretId: runtimeAppPlatformSecretBindings.platformSecretId,
    platformSecretKey: runtimeAppPlatformSecretBindings.platformSecretKey,
    versionMode: runtimeAppPlatformSecretBindings.versionMode,
    pinnedVersion: runtimeAppPlatformSecretBindings.pinnedVersion,
    status: runtimeAppPlatformSecretBindings.status,
    expiresAt: runtimeAppPlatformSecretBindings.expiresAt,
    rotatedAt: runtimeAppPlatformSecretBindings.rotatedAt,
    revision: runtimeAppPlatformSecretBindings.revision,
    createdBy: runtimeAppPlatformSecretBindings.createdBy,
    revokedBy: runtimeAppPlatformSecretBindings.revokedBy,
    revokedAt: runtimeAppPlatformSecretBindings.revokedAt,
    metadata: runtimeAppPlatformSecretBindings.metadata,
    createdAt: runtimeAppPlatformSecretBindings.createdAt,
    updatedAt: runtimeAppPlatformSecretBindings.updatedAt,
} as const

function bindingScopeConditions(claims: WorkloadAssertionClaims) {
    return [
        eq(
            runtimeAppPlatformSecretBindings.organizationId,
            claims.organizationId
        ),
        or(
            isNull(runtimeAppPlatformSecretBindings.projectId),
            eq(runtimeAppPlatformSecretBindings.projectId, claims.projectId)
        ),
        or(
            isNull(runtimeAppPlatformSecretBindings.environmentId),
            eq(
                runtimeAppPlatformSecretBindings.environmentId,
                claims.environmentId
            )
        ),
        eq(runtimeAppPlatformSecretBindings.serviceId, claims.serviceId),
        or(
            isNull(runtimeAppPlatformSecretBindings.deploymentId),
            eq(
                runtimeAppPlatformSecretBindings.deploymentId,
                claims.deploymentId
            )
        ),
        or(
            isNull(runtimeAppPlatformSecretBindings.workloadId),
            eq(runtimeAppPlatformSecretBindings.workloadId, claims.sub)
        ),
    ]
}

export function activeBindingByKeyWhere(
    claims: WorkloadAssertionClaims,
    key: string,
    now: Date
) {
    return and(
        ...bindingScopeConditions(claims),
        eq(runtimeAppPlatformSecretBindings.platformSecretKey, key),
        // Stored active rows past expiry are hidden from by-key lookup;
        // explicit binding ids still report binding_expired.
        or(
            ne(runtimeAppPlatformSecretBindings.status, 'active'),
            isNull(runtimeAppPlatformSecretBindings.expiresAt),
            gt(runtimeAppPlatformSecretBindings.expiresAt, now)
        )
    )
}

export function expiredPendingBindingWhere(now: Date) {
    return and(
        eq(runtimeAppPlatformSecretBindings.status, 'active'),
        isNotNull(runtimeAppPlatformSecretBindings.expiresAt),
        lte(runtimeAppPlatformSecretBindings.expiresAt, now)
    )
}

function statusCondition(
    status: RuntimeAppPlatformSecretBindingStatus,
    now: Date
) {
    if (status === 'active') {
        return and(
            eq(runtimeAppPlatformSecretBindings.status, 'active'),
            or(
                isNull(runtimeAppPlatformSecretBindings.expiresAt),
                gt(runtimeAppPlatformSecretBindings.expiresAt, now)
            )
        )
    }
    if (status === 'expired') {
        return or(
            eq(runtimeAppPlatformSecretBindings.status, 'expired'),
            and(
                eq(runtimeAppPlatformSecretBindings.status, 'active'),
                lte(runtimeAppPlatformSecretBindings.expiresAt, now)
            )
        )
    }
    return eq(runtimeAppPlatformSecretBindings.status, status)
}

/**
 * Drizzle repository for H03 platform-secret bindings, secret leases, step-up
 * proofs and audit rows. Every workload query is scoped by verified claims.
 */
export class RuntimeAppPlatformSecretBindingsRepository extends Context.Service<
    RuntimeAppPlatformSecretBindingsRepository,
    RuntimeAppPlatformSecretBindingsRepositoryShape
>()('runtime/RuntimeAppPlatformSecretBindingsRepository') {
    static readonly live = class RuntimeAppPlatformSecretBindingsRepositoryImpl implements RuntimeAppPlatformSecretBindingsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async listBindings(
            claims: WorkloadAssertionClaims,
            query: RuntimePlatformSecretBindingListInput
        ): Promise<RuntimePlatformSecretBindingSummaryRecord[]> {
            const conditions = [
                ...bindingScopeConditions(claims),
                ...(query.status === undefined
                    ? []
                    : [statusCondition(query.status, query.now)]),
                ...(query.cursor === null
                    ? []
                    : [
                          or(
                              lt(
                                  runtimeAppPlatformSecretBindings.createdAt,
                                  query.cursor.createdAt
                              ),
                              and(
                                  eq(
                                      runtimeAppPlatformSecretBindings.createdAt,
                                      query.cursor.createdAt
                                  ),
                                  lt(
                                      runtimeAppPlatformSecretBindings.id,
                                      query.cursor.id
                                  )
                              )
                          ),
                      ]),
            ]
            const rows = await this.databaseService.db
                .select(summaryColumns)
                .from(runtimeAppPlatformSecretBindings)
                .where(and(...conditions))
                .orderBy(
                    desc(runtimeAppPlatformSecretBindings.createdAt),
                    desc(runtimeAppPlatformSecretBindings.id)
                )
                .limit(query.limit)
            return rows.map((row) => ({ ...row }))
        }

        async findBindingById(
            claims: WorkloadAssertionClaims,
            bindingId: string
        ): Promise<RuntimePlatformSecretBindingRecord | null> {
            const rows = await this.databaseService.db
                .select({
                    ...summaryColumns,
                    sealedReferenceCiphertext:
                        runtimeAppPlatformSecretBindings.sealedReferenceCiphertext,
                })
                .from(runtimeAppPlatformSecretBindings)
                .where(
                    and(
                        ...bindingScopeConditions(claims),
                        eq(runtimeAppPlatformSecretBindings.id, bindingId)
                    )
                )
                .limit(1)
            const row = rows[0]
            if (row === undefined) return null
            const { sealedReferenceCiphertext, ...summary } = row
            return {
                ...summary,
                sealedReference: sealedReferenceCiphertext,
            }
        }

        async findBindingByKey(
            claims: WorkloadAssertionClaims,
            key: string,
            now: Date
        ): Promise<RuntimePlatformSecretBindingRecord | null> {
            const rows = await this.databaseService.db
                .select({
                    ...summaryColumns,
                    sealedReferenceCiphertext:
                        runtimeAppPlatformSecretBindings.sealedReferenceCiphertext,
                })
                .from(runtimeAppPlatformSecretBindings)
                .where(activeBindingByKeyWhere(claims, key, now))
                .orderBy(
                    sql`CASE WHEN ${runtimeAppPlatformSecretBindings.deploymentId} IS NOT NULL THEN 0 ELSE 1 END`,
                    sql`CASE WHEN ${runtimeAppPlatformSecretBindings.status} = 'active' THEN 0 ELSE 1 END`,
                    desc(runtimeAppPlatformSecretBindings.createdAt)
                )
                .limit(1)
            const row = rows[0]
            if (row === undefined) return null
            const { sealedReferenceCiphertext, ...summary } = row
            return {
                ...summary,
                sealedReference: sealedReferenceCiphertext,
            }
        }

        async expireExpiredBindings(
            input: RuntimePlatformSecretBindingExpireInput
        ): Promise<RuntimePlatformSecretBindingExpiredRecord[]> {
            const limit = Number.isSafeInteger(input.limit)
                ? Math.min(1_000, Math.max(1, input.limit))
                : 100
            const due = await this.databaseService.db
                .select({ id: runtimeAppPlatformSecretBindings.id })
                .from(runtimeAppPlatformSecretBindings)
                .where(expiredPendingBindingWhere(input.now))
                .orderBy(
                    asc(runtimeAppPlatformSecretBindings.expiresAt),
                    asc(runtimeAppPlatformSecretBindings.id)
                )
                .limit(limit)
            if (due.length === 0) return []
            const rows = await this.databaseService.db
                .update(runtimeAppPlatformSecretBindings)
                .set({ status: 'expired', updatedAt: input.now })
                .where(
                    and(
                        inArray(
                            runtimeAppPlatformSecretBindings.id,
                            due.map((row) => row.id)
                        ),
                        expiredPendingBindingWhere(input.now)
                    )
                )
                .returning({
                    id: runtimeAppPlatformSecretBindings.id,
                    organizationId:
                        runtimeAppPlatformSecretBindings.organizationId,
                    projectId: runtimeAppPlatformSecretBindings.projectId,
                    environmentId:
                        runtimeAppPlatformSecretBindings.environmentId,
                    environment: runtimeAppPlatformSecretBindings.environment,
                    serviceId: runtimeAppPlatformSecretBindings.serviceId,
                    deploymentId: runtimeAppPlatformSecretBindings.deploymentId,
                    workloadId: runtimeAppPlatformSecretBindings.workloadId,
                    platformSecretKey:
                        runtimeAppPlatformSecretBindings.platformSecretKey,
                    expiresAt: runtimeAppPlatformSecretBindings.expiresAt,
                })
            return rows.flatMap((row) =>
                row.expiresAt === null
                    ? []
                    : [{ ...row, expiresAt: row.expiresAt }]
            )
        }

        async findGrantById(
            grantId: string,
            organizationId: string
        ): Promise<RuntimeAppSecretGrantRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppSecretGrants)
                .where(
                    and(
                        eq(runtimeAppSecretGrants.id, grantId),
                        eq(
                            runtimeAppSecretGrants.organizationId,
                            organizationId
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findPlatformSecretById(
            id: string,
            organizationId: string
        ): Promise<RuntimePlatformSecretRecord | null> {
            const rows = await this.databaseService.db
                .select({
                    id: platformSecrets.id,
                    organizationId: platformSecrets.organizationId,
                    projectId: platformSecrets.projectId,
                    environmentId: platformSecrets.environmentId,
                    key: platformSecrets.key,
                    kind: platformSecrets.kind,
                    currentVersion: platformSecrets.currentVersion,
                })
                .from(platformSecrets)
                .where(
                    and(
                        eq(platformSecrets.id, id),
                        eq(platformSecrets.organizationId, organizationId)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async findPlatformSecretVersion(
            secretId: string,
            version: number
        ): Promise<RuntimePlatformSecretVersionRecord | null> {
            const rows = await this.databaseService.db
                .select({
                    id: platformSecretVersions.id,
                    secretId: platformSecretVersions.secretId,
                    version: platformSecretVersions.version,
                    kind: platformSecretVersions.kind,
                    value: platformSecretVersions.valueCiphertext,
                    status: platformSecretVersions.status,
                    retiredAt: platformSecretVersions.retiredAt,
                })
                .from(platformSecretVersions)
                .where(
                    and(
                        eq(platformSecretVersions.secretId, secretId),
                        eq(platformSecretVersions.version, version)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async insertLease(
            input: RuntimeAppSecretLeaseInsert
        ): Promise<RuntimeAppSecretLeaseRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppSecretLeases)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('Secret lease insert returned no row')
            }
            return row
        }

        async recordAudit(event: RuntimeAppAuditEventInsert): Promise<void> {
            await this.databaseService.db
                .insert(runtimeAppAuditEvents)
                .values(event)
        }

        async insertStepUpProof(
            input: RuntimeAppStepUpProofInsert
        ): Promise<RuntimeAppStepUpProofRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppStepUpProofs)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('Step-up proof insert returned no row')
            }
            return row
        }

        async findStepUpProofByTokenHash(
            tokenHash: string
        ): Promise<RuntimeAppStepUpProofRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppStepUpProofs)
                .where(eq(runtimeAppStepUpProofs.tokenHash, tokenHash))
                .limit(1)
            return rows[0] ?? null
        }

        async consumeStepUpProof(input: {
            readonly id: string
            readonly now: Date
        }): Promise<boolean> {
            const rows = await this.databaseService.db
                .update(runtimeAppStepUpProofs)
                .set({ status: 'used', usedAt: input.now })
                .where(
                    and(
                        eq(runtimeAppStepUpProofs.id, input.id),
                        eq(runtimeAppStepUpProofs.status, 'issued'),
                        gt(runtimeAppStepUpProofs.expiresAt, input.now)
                    )
                )
                .returning({ id: runtimeAppStepUpProofs.id })
            return rows.length > 0
        }
    }
}
