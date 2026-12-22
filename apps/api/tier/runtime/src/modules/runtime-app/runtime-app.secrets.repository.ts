import { Context } from 'effect'
import { and, asc, desc, eq, isNull, isNotNull, or, sql } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { services } from '@deployer/schema/global/project/deployment'
import { environmentVariables } from '@deployer/schema/global/project/environment'
import { secretReferences } from '@deployer/schema/global/project/secret-reference'
import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppOwnedSecretBindings,
    runtimeAppOwnedSecrets,
    type RuntimeAppOwnedSecretBindingRow,
    type RuntimeAppOwnedSecretRow,
} from '@deployer/schema/global/runtime/runtime-app-secret-write'
import {
    runtimeAppSecretGrants,
    runtimeAppSecretLeases,
    type RuntimeAppSecretGrantRow,
    type RuntimeAppSecretAction,
    type RuntimeAppSecretLeaseInsert,
    type RuntimeAppSecretLeaseRow,
    type RuntimeAppSecretLeaseStatus,
} from '@deployer/schema/global/runtime/runtime-app-secrets'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeSecretEnvironmentVariableRow = {
    readonly id: string
    readonly serviceId: string | null
    readonly key: string
    readonly value: string
    readonly isSecret: boolean
    readonly isDynamic: boolean
    readonly template: string | null
    readonly secretVersion: number
    readonly previousVersion: number | null
    readonly rotatedAt: Date | null
    readonly updatedAt: Date
    readonly organizationId?: string
    readonly environmentId?: string
    readonly isPreview?: boolean
}

export type RuntimeSecretReferenceBindingRow = {
    readonly id: string
    readonly name: string
    readonly variableId: string
    readonly variableKey?: string | null
    readonly value: string
    readonly variableServiceId: string | null
    readonly isSecret: boolean
    readonly secretVersion: number
    readonly rotatedAt: Date | null
    readonly updatedAt: Date
    readonly isDynamic: boolean
    readonly template: string | null
    readonly organizationId?: string
    readonly environmentId?: string
    readonly projectId?: string
}

export type RuntimeSecretRevokeLeasesInput = {
    readonly claims: WorkloadAssertionClaims
    readonly ref: string
    readonly action?: RuntimeAppSecretAction
    readonly now: Date
}

export type RuntimeSecretLeasePatch = {
    readonly revokedAt?: Date | null
    readonly usedAt?: Date | null
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
}

export type RuntimeSecretRotateVariableInput = {
    readonly id: string
    readonly expectedVersion: number
    readonly previousValue: string
    readonly newValue: string
    readonly now: Date
}

export type RuntimeSecretRotateVariableResult = {
    readonly id: string
    readonly secretVersion: number
}

export type RuntimeAppSecretsRepositoryShape = {
    readonly environmentVariableRows: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeSecretEnvironmentVariableRow[]>
    readonly serviceEnvironmentMap: (
        claims: WorkloadAssertionClaims
    ) => Promise<Record<string, string> | null>
    readonly secretReferenceBindings: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeSecretReferenceBindingRow[]>
    readonly secretGrants: (
        claims: WorkloadAssertionClaims,
        ref: string
    ) => Promise<RuntimeAppSecretGrantRow[]>
    readonly insertLease: (
        input: RuntimeAppSecretLeaseInsert
    ) => Promise<RuntimeAppSecretLeaseRow>
    readonly revokeActiveLeases: (
        input: RuntimeSecretRevokeLeasesInput
    ) => Promise<string[]>
    readonly markLeaseUsed: (id: string, now: Date) => Promise<void>
    readonly updateLeaseStatus: (
        id: string,
        status: RuntimeAppSecretLeaseStatus,
        patch?: RuntimeSecretLeasePatch
    ) => Promise<void>
    readonly recordAudit: (event: RuntimeAppAuditEventInsert) => Promise<void>
    readonly rotateEnvironmentVariable: (
        input: RuntimeSecretRotateVariableInput
    ) => Promise<RuntimeSecretRotateVariableResult | null>
    /** H03 app-owned secret helpers (optional for legacy fake repositories). */
    readonly ownedSecrets?: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppOwnedSecretRow[]>
    readonly ownedSecretByName?: (
        claims: WorkloadAssertionClaims,
        name: string
    ) => Promise<RuntimeAppOwnedSecretRow | null>
    readonly ownedBindingForDeployment?: (
        claims: WorkloadAssertionClaims,
        secretId: string
    ) => Promise<RuntimeAppOwnedSecretBindingRow | null>
    readonly activeReadLeaseForBinding?: (
        claims: WorkloadAssertionClaims,
        ref: string,
        bindingId: string,
        now: Date
    ) => Promise<RuntimeAppSecretLeaseRow | null>
}

/**
 * Drizzle repository for runtime-app secret metadata, leases, audit rows and
 * rotation. Every query is scoped by the verified workload assertion claims.
 */
export class RuntimeAppSecretsRepository extends Context.Service<
    RuntimeAppSecretsRepository,
    RuntimeAppSecretsRepositoryShape
>()('runtime/RuntimeAppSecretsRepository') {
    static readonly live = class RuntimeAppSecretsRepositoryImpl implements RuntimeAppSecretsRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async environmentVariableRows(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeSecretEnvironmentVariableRow[]> {
            const rows = await this.databaseService.db
                .select({
                    id: environmentVariables.id,
                    serviceId: environmentVariables.serviceId,
                    key: environmentVariables.key,
                    value: environmentVariables.value,
                    isSecret: environmentVariables.isSecret,
                    isPreview: environmentVariables.isPreview,
                    isDynamic: environmentVariables.isDynamic,
                    template: environmentVariables.template,
                    secretVersion: environmentVariables.secretVersion,
                    previousVersion: environmentVariables.previousVersion,
                    rotatedAt: environmentVariables.rotatedAt,
                    updatedAt: environmentVariables.updatedAt,
                })
                .from(environmentVariables)
                .where(
                    and(
                        eq(
                            environmentVariables.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            environmentVariables.environmentId,
                            claims.environmentId
                        ),
                        eq(environmentVariables.isPreview, false),
                        or(
                            isNull(environmentVariables.serviceId),
                            eq(environmentVariables.serviceId, claims.serviceId)
                        )
                    )
                )
                .orderBy(
                    asc(environmentVariables.key),
                    sql`${environmentVariables.serviceId} NULLS FIRST`
                )
            return rows
        }

        async serviceEnvironmentMap(
            claims: WorkloadAssertionClaims
        ): Promise<Record<string, string> | null> {
            const rows = await this.databaseService.db
                .select({
                    environmentVariables: services.environmentVariables,
                })
                .from(services)
                .where(
                    and(
                        eq(services.id, claims.serviceId),
                        eq(services.organizationId, claims.organizationId),
                        eq(services.projectId, claims.projectId)
                    )
                )
                .limit(1)
            return rows[0]?.environmentVariables ?? null
        }

        async secretReferenceBindings(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeSecretReferenceBindingRow[]> {
            const rows = await this.databaseService.db
                .select({
                    id: secretReferences.id,
                    name: secretReferences.name,
                    variableId: secretReferences.variableId,
                    variableKey: environmentVariables.key,
                    value: environmentVariables.value,
                    variableServiceId: environmentVariables.serviceId,
                    isSecret: environmentVariables.isSecret,
                    secretVersion: environmentVariables.secretVersion,
                    rotatedAt: environmentVariables.rotatedAt,
                    updatedAt: environmentVariables.updatedAt,
                    isDynamic: environmentVariables.isDynamic,
                    template: environmentVariables.template,
                    organizationId: environmentVariables.organizationId,
                    environmentId: secretReferences.environmentId,
                    projectId: secretReferences.projectId,
                })
                .from(secretReferences)
                .innerJoin(
                    environmentVariables,
                    eq(environmentVariables.id, secretReferences.variableId)
                )
                .where(
                    and(
                        eq(secretReferences.projectId, claims.projectId),
                        eq(
                            secretReferences.environmentId,
                            claims.environmentId
                        ),
                        eq(
                            environmentVariables.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            environmentVariables.environmentId,
                            claims.environmentId
                        ),
                        eq(environmentVariables.isPreview, false)
                    )
                )
            return rows
        }

        async secretGrants(
            claims: WorkloadAssertionClaims,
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
                            eq(runtimeAppSecretGrants.secretRef, ref),
                            isNotNull(runtimeAppSecretGrants.pathPrefix)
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
                        )
                    )
                )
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

        async revokeActiveLeases(
            input: RuntimeSecretRevokeLeasesInput
        ): Promise<string[]> {
            const conditions = [
                eq(
                    runtimeAppSecretLeases.organizationId,
                    input.claims.organizationId
                ),
                eq(runtimeAppSecretLeases.serviceId, input.claims.serviceId),
                eq(
                    runtimeAppSecretLeases.deploymentId,
                    input.claims.deploymentId
                ),
                eq(runtimeAppSecretLeases.workloadId, input.claims.sub),
                eq(runtimeAppSecretLeases.secretRef, input.ref),
                eq(runtimeAppSecretLeases.status, 'active'),
            ]
            if (input.action !== undefined) {
                conditions.push(eq(runtimeAppSecretLeases.action, input.action))
            }
            const rows = await this.databaseService.db
                .update(runtimeAppSecretLeases)
                .set({ status: 'revoked', revokedAt: input.now })
                .where(and(...conditions))
                .returning({ id: runtimeAppSecretLeases.id })
            return rows.map((row) => row.id)
        }

        async markLeaseUsed(id: string, now: Date): Promise<void> {
            await this.databaseService.db
                .update(runtimeAppSecretLeases)
                .set({ status: 'used', usedAt: now })
                .where(eq(runtimeAppSecretLeases.id, id))
        }

        async updateLeaseStatus(
            id: string,
            status: RuntimeAppSecretLeaseStatus,
            patch: RuntimeSecretLeasePatch = {}
        ): Promise<void> {
            await this.databaseService.db
                .update(runtimeAppSecretLeases)
                .set({ status, ...patch })
                .where(eq(runtimeAppSecretLeases.id, id))
        }

        async recordAudit(event: RuntimeAppAuditEventInsert): Promise<void> {
            await this.databaseService.db
                .insert(runtimeAppAuditEvents)
                .values(event)
        }

        async rotateEnvironmentVariable(
            input: RuntimeSecretRotateVariableInput
        ): Promise<RuntimeSecretRotateVariableResult | null> {
            const rows = await this.databaseService.db
                .update(environmentVariables)
                .set({
                    value: input.newValue,
                    previousValue: input.previousValue,
                    previousVersion: input.expectedVersion,
                    secretVersion: input.expectedVersion + 1,
                    rotatedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(environmentVariables.id, input.id),
                        eq(
                            environmentVariables.secretVersion,
                            input.expectedVersion
                        )
                    )
                )
                .returning({
                    id: environmentVariables.id,
                    secretVersion: environmentVariables.secretVersion,
                })
            return rows[0] ?? null
        }

        async ownedSecrets(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppOwnedSecretRow[]> {
            return this.databaseService.db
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
                        eq(runtimeAppOwnedSecrets.status, 'active')
                    )
                )
                .orderBy(asc(runtimeAppOwnedSecrets.name))
        }

        async ownedSecretByName(
            claims: WorkloadAssertionClaims,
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

        async ownedBindingForDeployment(
            claims: WorkloadAssertionClaims,
            secretId: string
        ): Promise<RuntimeAppOwnedSecretBindingRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppOwnedSecretBindings)
                .where(
                    and(
                        eq(
                            runtimeAppOwnedSecretBindings.organizationId,
                            claims.organizationId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.projectId,
                            claims.projectId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.environmentId,
                            claims.environmentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.serviceId,
                            claims.serviceId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.deploymentId,
                            claims.deploymentId
                        ),
                        eq(
                            runtimeAppOwnedSecretBindings.workloadId,
                            claims.sub
                        ),
                        eq(runtimeAppOwnedSecretBindings.secretId, secretId)
                    )
                )
                .orderBy(desc(runtimeAppOwnedSecretBindings.createdAt))
                .limit(1)
            return rows[0] ?? null
        }

        async activeReadLeaseForBinding(
            claims: WorkloadAssertionClaims,
            ref: string,
            bindingId: string,
            now: Date
        ): Promise<RuntimeAppSecretLeaseRow | null> {
            const rows = await this.databaseService.db
                .select()
                .from(runtimeAppSecretLeases)
                .where(
                    and(
                        eq(
                            runtimeAppSecretLeases.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSecretLeases.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSecretLeases.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSecretLeases.workloadId, claims.sub),
                        eq(runtimeAppSecretLeases.secretRef, ref),
                        eq(runtimeAppSecretLeases.secretKind, 'app_owned'),
                        eq(runtimeAppSecretLeases.action, 'read'),
                        eq(runtimeAppSecretLeases.status, 'active'),
                        eq(runtimeAppSecretLeases.bindingId, bindingId),
                        sql`${runtimeAppSecretLeases.expiresAt} > ${now}`
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }
    }
}
