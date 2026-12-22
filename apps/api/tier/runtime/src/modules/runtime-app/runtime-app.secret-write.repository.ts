import { Context } from 'effect'
import { and, desc, eq, gt, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { platformSecrets } from '@deployer/schema/global/runtime/platform-secret'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppOwnedSecretBindings,
    runtimeAppOwnedSecrets,
    type RuntimeAppOwnedSecretBindingInsert,
    type RuntimeAppOwnedSecretBindingRow,
    type RuntimeAppOwnedSecretInsert,
    type RuntimeAppOwnedSecretRow,
} from '@deployer/schema/global/runtime/runtime-app-secret-write'
import {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
    type RuntimeAppSecretGrantRow,
    type RuntimeAppSecretLeaseInsert,
    type RuntimeAppSecretLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeSecretWriteClaims = Pick<
    WorkloadAssertionClaims,
    | 'organizationId'
    | 'projectId'
    | 'environmentId'
    | 'environment'
    | 'serviceId'
    | 'deploymentId'
    | 'sub'
>

export type RuntimeSecretWriteRepositoryShape = {
    readonly writeGrants: (
        claims: RuntimeSecretWriteClaims,
        ref: string
    ) => Promise<RuntimeAppSecretGrantRow[]>
    readonly platformSecretConflict: (
        claims: RuntimeSecretWriteClaims,
        name: string
    ) => Promise<boolean>
    readonly findOwnedSecret: (
        claims: RuntimeSecretWriteClaims,
        name: string
    ) => Promise<RuntimeAppOwnedSecretRow | null>
    readonly countActiveOwnedSecrets: (
        claims: RuntimeSecretWriteClaims
    ) => Promise<number>
    readonly insertOwnedSecret: (
        input: RuntimeAppOwnedSecretInsert
    ) => Promise<RuntimeAppOwnedSecretRow>
    readonly updateOwnedSecret: (input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedVersion: number
        readonly value: string
        readonly sizeBytes: number
        readonly now: Date
    }) => Promise<RuntimeAppOwnedSecretRow | null>
    readonly revokeOwnedSecret: (input: {
        readonly id: string
        readonly organizationId: string
        readonly now: Date
    }) => Promise<RuntimeAppOwnedSecretRow | null>
    readonly activeBindingForDeployment: (input: {
        readonly claims: RuntimeSecretWriteClaims
        readonly secretRef: string
    }) => Promise<RuntimeAppOwnedSecretBindingRow | null>
    readonly findOwnedBindingById: (input: {
        readonly claims: RuntimeSecretWriteClaims
        readonly bindingId: string
        readonly secretRef: string
    }) => Promise<RuntimeAppOwnedSecretBindingRow | null>
    readonly countActiveBindings: (input: {
        readonly claims: RuntimeSecretWriteClaims
        readonly now: Date
        readonly excludeSecretRef?: string
    }) => Promise<number>
    readonly insertOwnedBinding: (
        input: RuntimeAppOwnedSecretBindingInsert
    ) => Promise<RuntimeAppOwnedSecretBindingRow>
    readonly revokeOwnedBinding: (input: {
        readonly id: string
        readonly organizationId: string
        readonly now: Date
    }) => Promise<string[]>
    readonly revokeOwnedBindingsForSecret: (input: {
        readonly claims: RuntimeSecretWriteClaims
        readonly secretRef: string
        readonly now: Date
        readonly bindingId?: string
    }) => Promise<string[]>
    readonly insertLease: (
        input: RuntimeAppSecretLeaseInsert
    ) => Promise<RuntimeAppSecretLeaseRow>
    readonly revokeActiveOwnedLeases: (input: {
        readonly claims: RuntimeSecretWriteClaims
        readonly secretRef: string
        readonly now: Date
        readonly bindingId?: string
    }) => Promise<string[]>
    readonly recordAudit: (event: RuntimeAppAuditEventInsert) => Promise<void>
}

/**
 * Drizzle persistence for H03 app-owned sealed secrets, workload bindings,
 * read leases, secret-write grants and audit rows. Every query is scoped by
 * the verified workload assertion claims. Secret plaintext only ever reaches
 * the `encryptedText` column (`valueCiphertext`), which seals on write.
 */
export class RuntimeSecretWriteRepository extends Context.Service<
    RuntimeSecretWriteRepository,
    RuntimeSecretWriteRepositoryShape
>()('runtime/RuntimeSecretWriteRepository') {
    static readonly live = class RuntimeSecretWriteRepositoryImpl implements RuntimeSecretWriteRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async writeGrants(
            claims: RuntimeSecretWriteClaims,
            ref: string
        ): Promise<RuntimeAppSecretGrantRow[]> {
            return this.databaseService.db
                .select()
                .from(runtimeAppSecretGrants)
                .where(
                    and(
                        eq(
                            runtimeAppSecretGrants.organizationId,
                            claims.organizationId
                        ),
                        or(
                            isNull(runtimeAppSecretGrants.projectId),
                            eq(
                                runtimeAppSecretGrants.projectId,
                                claims.projectId
                            )
                        ),
                        or(
                            isNull(runtimeAppSecretGrants.environmentId),
                            eq(
                                runtimeAppSecretGrants.environmentId,
                                claims.environmentId
                            )
                        ),
                        or(
                            isNull(runtimeAppSecretGrants.serviceId),
                            eq(
                                runtimeAppSecretGrants.serviceId,
                                claims.serviceId
                            )
                        ),
                        or(
                            isNull(runtimeAppSecretGrants.deploymentId),
                            eq(
                                runtimeAppSecretGrants.deploymentId,
                                claims.deploymentId
                            )
                        ),
                        or(
                            eq(runtimeAppSecretGrants.secretRef, ref),
                            isNotNull(runtimeAppSecretGrants.pathPrefix)
                        )
                    )
                )
        }

        async platformSecretConflict(
            claims: RuntimeSecretWriteClaims,
            name: string
        ): Promise<boolean> {
            const rows = await this.databaseService.db
                .select({ id: platformSecrets.id })
                .from(platformSecrets)
                .where(
                    and(
                        eq(
                            platformSecrets.organizationId,
                            claims.organizationId
                        ),
                        eq(platformSecrets.key, name),
                        or(
                            isNull(platformSecrets.projectId),
                            eq(platformSecrets.projectId, claims.projectId)
                        ),
                        or(
                            isNull(platformSecrets.environmentId),
                            eq(
                                platformSecrets.environmentId,
                                claims.environmentId
                            )
                        )
                    )
                )
                .limit(1)
            return rows.length > 0
        }

        async findOwnedSecret(
            claims: RuntimeSecretWriteClaims,
            name: string
        ): Promise<RuntimeAppOwnedSecretRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppOwnedSecrets)
                .where(
                    and(
                        eq(
                            runtimeAppOwnedSecrets.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppOwnedSecrets.projectId, claims.projectId),
                        eq(
                            runtimeAppOwnedSecrets.environmentId,
                            claims.environmentId
                        ),
                        eq(runtimeAppOwnedSecrets.serviceId, claims.serviceId),
                        eq(runtimeAppOwnedSecrets.name, name)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async countActiveOwnedSecrets(
            claims: RuntimeSecretWriteClaims
        ): Promise<number> {
            const rows = await this.databaseService.db
                .select({ id: runtimeAppOwnedSecrets.id })
                .from(runtimeAppOwnedSecrets)
                .where(
                    and(
                        eq(
                            runtimeAppOwnedSecrets.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppOwnedSecrets.projectId, claims.projectId),
                        eq(
                            runtimeAppOwnedSecrets.environmentId,
                            claims.environmentId
                        ),
                        eq(runtimeAppOwnedSecrets.serviceId, claims.serviceId),
                        eq(runtimeAppOwnedSecrets.status, 'active')
                    )
                )
            return rows.length
        }

        async insertOwnedSecret(
            input: RuntimeAppOwnedSecretInsert
        ): Promise<RuntimeAppOwnedSecretRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppOwnedSecrets)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('Owned secret insert returned no row')
            }
            return row
        }

        async updateOwnedSecret(input: {
            readonly id: string
            readonly organizationId: string
            readonly expectedVersion: number
            readonly value: string
            readonly sizeBytes: number
            readonly now: Date
        }): Promise<RuntimeAppOwnedSecretRow | null> {
            const rows = await this.databaseService.db
                .update(runtimeAppOwnedSecrets)
                .set({
                    valueCiphertext: input.value,
                    sizeBytes: input.sizeBytes,
                    version: input.expectedVersion + 1,
                    rowVersion: sql`${runtimeAppOwnedSecrets.rowVersion} + 1`,
                    status: 'active',
                    revokedAt: null,
                    rotatedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppOwnedSecrets.id, input.id),
                        eq(
                            runtimeAppOwnedSecrets.organizationId,
                            input.organizationId
                        ),
                        eq(
                            runtimeAppOwnedSecrets.version,
                            input.expectedVersion
                        )
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async revokeOwnedSecret(input: {
            readonly id: string
            readonly organizationId: string
            readonly now: Date
        }): Promise<RuntimeAppOwnedSecretRow | null> {
            const rows = await this.databaseService.db
                .update(runtimeAppOwnedSecrets)
                .set({
                    status: 'revoked',
                    revokedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppOwnedSecrets.id, input.id),
                        eq(
                            runtimeAppOwnedSecrets.organizationId,
                            input.organizationId
                        ),
                        eq(runtimeAppOwnedSecrets.status, 'active')
                    )
                )
                .returning()
            return rows[0] ?? null
        }

        async activeBindingForDeployment(input: {
            readonly claims: RuntimeSecretWriteClaims
            readonly secretRef: string
        }): Promise<RuntimeAppOwnedSecretBindingRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppOwnedSecretBindings)
                .where(
                    and(
                        eq(
                            runtimeAppOwnedSecretBindings.organizationId,
                            input.claims.organizationId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.projectId,
                            input.claims.projectId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.environmentId,
                            input.claims.environmentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.serviceId,
                            input.claims.serviceId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.deploymentId,
                            input.claims.deploymentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.workloadId,
                            input.claims.sub
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.secretRef,
                            input.secretRef
                        ),
                        eq(runtimeAppOwnedSecretBindings.status, 'active')
                    )
                )
                .orderBy(desc(runtimeAppOwnedSecretBindings.createdAt))
                .limit(1)
            return rows[0] ?? null
        }

        async findOwnedBindingById(input: {
            readonly claims: RuntimeSecretWriteClaims
            readonly bindingId: string
            readonly secretRef: string
        }): Promise<RuntimeAppOwnedSecretBindingRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppOwnedSecretBindings)
                .where(
                    and(
                        eq(runtimeAppOwnedSecretBindings.id, input.bindingId),
                        eq(
                            runtimeAppOwnedSecretBindings.organizationId,
                            input.claims.organizationId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.projectId,
                            input.claims.projectId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.environmentId,
                            input.claims.environmentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.serviceId,
                            input.claims.serviceId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.deploymentId,
                            input.claims.deploymentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.workloadId,
                            input.claims.sub
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.secretRef,
                            input.secretRef
                        )
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async countActiveBindings(input: {
            readonly claims: RuntimeSecretWriteClaims
            readonly now: Date
            readonly excludeSecretRef?: string
        }): Promise<number> {
            const conditions = [
                eq(
                    runtimeAppOwnedSecretBindings.organizationId,
                    input.claims.organizationId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.projectId,
                    input.claims.projectId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.environmentId,
                    input.claims.environmentId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.serviceId,
                    input.claims.serviceId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.deploymentId,
                    input.claims.deploymentId
                ),
                eq(runtimeAppOwnedSecretBindings.workloadId, input.claims.sub),
                eq(runtimeAppOwnedSecretBindings.status, 'active'),
                or(
                    isNull(runtimeAppOwnedSecretBindings.expiresAt),
                    gt(runtimeAppOwnedSecretBindings.expiresAt, input.now)
                ),
            ]
            if (input.excludeSecretRef !== undefined) {
                conditions.push(
                    ne(
                        runtimeAppOwnedSecretBindings.secretRef,
                        input.excludeSecretRef
                    )
                )
            }
            const rows = await this.databaseService.db
                .select({ id: runtimeAppOwnedSecretBindings.id })
                .from(runtimeAppOwnedSecretBindings)
                .where(and(...conditions))
            return rows.length
        }

        async insertOwnedBinding(
            input: RuntimeAppOwnedSecretBindingInsert
        ): Promise<RuntimeAppOwnedSecretBindingRow> {
            const rows = await this.databaseService.db
                .insert(runtimeAppOwnedSecretBindings)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('Owned secret binding insert returned no row')
            }
            return row
        }

        async revokeOwnedBinding(input: {
            readonly id: string
            readonly organizationId: string
            readonly now: Date
        }): Promise<string[]> {
            const rows = await this.databaseService.db
                .update(runtimeAppOwnedSecretBindings)
                .set({
                    status: 'revoked',
                    revokedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppOwnedSecretBindings.id, input.id),
                        eq(
                            runtimeAppOwnedSecretBindings.organizationId,
                            input.organizationId
                        ),
                        eq(runtimeAppOwnedSecretBindings.status, 'active')
                    )
                )
                .returning({ id: runtimeAppOwnedSecretBindings.id })
            return rows.map((row) => row.id)
        }

        async revokeOwnedBindingsForSecret(input: {
            readonly claims: RuntimeSecretWriteClaims
            readonly secretRef: string
            readonly now: Date
            readonly bindingId?: string
        }): Promise<string[]> {
            const conditions = [
                eq(
                    runtimeAppOwnedSecretBindings.organizationId,
                    input.claims.organizationId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.projectId,
                    input.claims.projectId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.environmentId,
                    input.claims.environmentId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.serviceId,
                    input.claims.serviceId
                ),
                eq(
                    runtimeAppOwnedSecretBindings.deploymentId,
                    input.claims.deploymentId
                ),
                eq(runtimeAppOwnedSecretBindings.workloadId, input.claims.sub),
                eq(runtimeAppOwnedSecretBindings.secretRef, input.secretRef),
                eq(runtimeAppOwnedSecretBindings.status, 'active'),
            ]
            if (input.bindingId !== undefined) {
                conditions.push(
                    eq(runtimeAppOwnedSecretBindings.id, input.bindingId)
                )
            }
            const rows = await this.databaseService.db
                .update(runtimeAppOwnedSecretBindings)
                .set({
                    status: 'revoked',
                    revokedAt: input.now,
                    updatedAt: input.now,
                })
                .where(and(...conditions))
                .returning({ id: runtimeAppOwnedSecretBindings.id })
            return rows.map((row) => row.id)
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
                throw new Error('Owned secret lease insert returned no row')
            }
            return row
        }

        async revokeActiveOwnedLeases(input: {
            readonly claims: RuntimeSecretWriteClaims
            readonly secretRef: string
            readonly now: Date
            readonly bindingId?: string
        }): Promise<string[]> {
            const conditions = [
                eq(
                    runtimeAppSecretLeases.organizationId,
                    input.claims.organizationId
                ),
                eq(runtimeAppSecretLeases.projectId, input.claims.projectId),
                eq(
                    runtimeAppSecretLeases.environmentId,
                    input.claims.environmentId
                ),
                eq(runtimeAppSecretLeases.serviceId, input.claims.serviceId),
                eq(
                    runtimeAppSecretLeases.deploymentId,
                    input.claims.deploymentId
                ),
                eq(runtimeAppSecretLeases.workloadId, input.claims.sub),
                eq(runtimeAppSecretLeases.secretRef, input.secretRef),
                eq(runtimeAppSecretLeases.secretKind, 'app_owned'),
                eq(runtimeAppSecretLeases.status, 'active'),
            ]
            if (input.bindingId !== undefined) {
                conditions.push(
                    eq(runtimeAppSecretLeases.bindingId, input.bindingId)
                )
            }
            const rows = await this.databaseService.db
                .update(runtimeAppSecretLeases)
                .set({ status: 'revoked', revokedAt: input.now })
                .where(and(...conditions))
                .returning({ id: runtimeAppSecretLeases.id })
            return rows.map((row) => row.id)
        }

        async recordAudit(event: RuntimeAppAuditEventInsert): Promise<void> {
            await this.databaseService.db
                .insert(runtimeAppAuditEvents)
                .values(event)
        }
    }
}
