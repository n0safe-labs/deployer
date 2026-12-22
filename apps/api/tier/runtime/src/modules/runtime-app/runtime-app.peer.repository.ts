import { Context } from 'effect'
import { and, desc, eq, isNull, or, sql } from 'drizzle-orm'

import {
    runtimeAppAuditEvents,
    type RuntimeAppAuditEventInsert,
} from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppPeerAudiences,
    runtimeAppPeerGrants,
    runtimeAppPeerKeys,
    runtimeAppPeerRevocations,
    type RuntimeAppPeerGrantRow,
    type RuntimeAppPeerKeyInsert,
    type RuntimeAppPeerKeyRow,
    type RuntimeAppPeerKeyStatus,
    type RuntimeAppPeerRevocationInsert,
} from '@deployer/schema/global/runtime/runtime-app-peer'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type RuntimeAppPeerGrantLookup = {
    readonly organizationId: string
    readonly projectId: string
    readonly environmentId: string
    readonly sourceServiceId: string
    readonly targetServiceId: string
}

export type RuntimeAppPeerRevocationLookup = {
    readonly organizationId: string
    readonly grantId: string
    readonly keyId: string
    readonly jti: string
    readonly sourceServiceId: string
    readonly targetServiceId: string
    readonly deploymentId: string
}

export type RuntimeAppPeerRepositoryShape = {
    readonly findGrant: (
        input: RuntimeAppPeerGrantLookup
    ) => Promise<RuntimeAppPeerGrantRow | null>
    readonly findGrantById: (
        organizationId: string,
        grantId: string
    ) => Promise<RuntimeAppPeerGrantRow | null>
    readonly grantAudiences: (grantId: string) => Promise<string[]>
    readonly keysForGrant: (grantId: string) => Promise<RuntimeAppPeerKeyRow[]>
    readonly findKeyByKeyId: (
        organizationId: string,
        keyId: string
    ) => Promise<RuntimeAppPeerKeyRow | null>
    readonly insertKey: (
        input: RuntimeAppPeerKeyInsert
    ) => Promise<RuntimeAppPeerKeyRow>
    readonly updateKeyStatus: (
        keyId: string,
        status: RuntimeAppPeerKeyStatus,
        now: Date
    ) => Promise<void>
    readonly isRevoked: (
        input: RuntimeAppPeerRevocationLookup
    ) => Promise<boolean>
    readonly recordAudit: (event: RuntimeAppAuditEventInsert) => Promise<void>
}

/**
 * Drizzle repository for peer grants, derived-key rows, revocation lookups and
 * peer audit events. Every lookup is scoped by the verified workload claims.
 */
export class RuntimeAppPeerRepository extends Context.Service<
    RuntimeAppPeerRepository,
    RuntimeAppPeerRepositoryShape
>()('runtime/RuntimeAppPeerRepository') {
    static readonly live = class RuntimeAppPeerRepositoryImpl implements RuntimeAppPeerRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async findGrant(
            input: RuntimeAppPeerGrantLookup
        ): Promise<RuntimeAppPeerGrantRow | null> {
            const [row] = await this.databaseService.db
                .select()
                .from(runtimeAppPeerGrants)
                .where(
                    and(
                        eq(
                            runtimeAppPeerGrants.organizationId,
                            input.organizationId
                        ),
                        eq(
                            runtimeAppPeerGrants.sourceServiceId,
                            input.sourceServiceId
                        ),
                        eq(
                            runtimeAppPeerGrants.targetServiceId,
                            input.targetServiceId
                        ),
                        or(
                            isNull(runtimeAppPeerGrants.projectId),
                            eq(runtimeAppPeerGrants.projectId, input.projectId)
                        ),
                        or(
                            isNull(runtimeAppPeerGrants.environmentId),
                            eq(
                                runtimeAppPeerGrants.environmentId,
                                input.environmentId
                            )
                        )
                    )
                )
                .orderBy(
                    sql`CASE WHEN ${runtimeAppPeerGrants.status} = 'active' THEN 0 ELSE 1 END`,
                    sql`CASE WHEN ${runtimeAppPeerGrants.environmentId} IS NULL THEN 1 ELSE 0 END`,
                    sql`CASE WHEN ${runtimeAppPeerGrants.projectId} IS NULL THEN 1 ELSE 0 END`,
                    desc(runtimeAppPeerGrants.updatedAt)
                )
                .limit(1)
            return row ?? null
        }

        async findGrantById(
            organizationId: string,
            grantId: string
        ): Promise<RuntimeAppPeerGrantRow | null> {
            const [row] = await this.databaseService.db
                .select()
                .from(runtimeAppPeerGrants)
                .where(
                    and(
                        eq(runtimeAppPeerGrants.id, grantId),
                        eq(runtimeAppPeerGrants.organizationId, organizationId)
                    )
                )
                .limit(1)
            return row ?? null
        }

        async grantAudiences(grantId: string): Promise<string[]> {
            const rows = await this.databaseService.db
                .select({ audience: runtimeAppPeerAudiences.audience })
                .from(runtimeAppPeerAudiences)
                .where(eq(runtimeAppPeerAudiences.grantId, grantId))
            return rows.map((row) => row.audience)
        }

        async keysForGrant(grantId: string): Promise<RuntimeAppPeerKeyRow[]> {
            return this.databaseService.db
                .select()
                .from(runtimeAppPeerKeys)
                .where(eq(runtimeAppPeerKeys.grantId, grantId))
                .orderBy(desc(runtimeAppPeerKeys.generation))
        }

        async findKeyByKeyId(
            organizationId: string,
            keyId: string
        ): Promise<RuntimeAppPeerKeyRow | null> {
            const [row] = await this.databaseService.db
                .select()
                .from(runtimeAppPeerKeys)
                .where(
                    and(
                        eq(runtimeAppPeerKeys.organizationId, organizationId),
                        eq(runtimeAppPeerKeys.keyId, keyId)
                    )
                )
                .limit(1)
            return row ?? null
        }

        async insertKey(
            input: RuntimeAppPeerKeyInsert
        ): Promise<RuntimeAppPeerKeyRow> {
            const [row] = await this.databaseService.db
                .insert(runtimeAppPeerKeys)
                .values(input)
                .returning()
            if (row === undefined) {
                throw new Error('peer key insert returned no row')
            }
            return row
        }

        async updateKeyStatus(
            keyId: string,
            status: RuntimeAppPeerKeyStatus,
            now: Date
        ): Promise<void> {
            await this.databaseService.db
                .update(runtimeAppPeerKeys)
                .set({ status, updatedAt: now })
                .where(eq(runtimeAppPeerKeys.keyId, keyId))
        }

        async isRevoked(
            input: RuntimeAppPeerRevocationLookup
        ): Promise<boolean> {
            const [row] = await this.databaseService.db
                .select({ id: runtimeAppPeerRevocations.id })
                .from(runtimeAppPeerRevocations)
                .where(
                    and(
                        eq(
                            runtimeAppPeerRevocations.organizationId,
                            input.organizationId
                        ),
                        or(
                            eq(
                                runtimeAppPeerRevocations.credentialJti,
                                input.jti
                            ),
                            eq(runtimeAppPeerRevocations.keyId, input.keyId),
                            and(
                                eq(
                                    runtimeAppPeerRevocations.grantId,
                                    input.grantId
                                ),
                                isNull(runtimeAppPeerRevocations.keyId),
                                isNull(runtimeAppPeerRevocations.credentialJti)
                            ),
                            eq(
                                runtimeAppPeerRevocations.serviceId,
                                input.sourceServiceId
                            ),
                            eq(
                                runtimeAppPeerRevocations.serviceId,
                                input.targetServiceId
                            ),
                            eq(
                                runtimeAppPeerRevocations.deploymentId,
                                input.deploymentId
                            )
                        )
                    )
                )
                .limit(1)
            return row !== undefined
        }

        async recordAudit(event: RuntimeAppAuditEventInsert): Promise<void> {
            await this.databaseService.db
                .insert(runtimeAppAuditEvents)
                .values(event)
        }
    }
}
