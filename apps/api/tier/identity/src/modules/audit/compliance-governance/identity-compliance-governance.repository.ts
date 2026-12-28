import { and, count, desc, eq, isNull, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import { authzGrants, authzRoles } from '@deployer/schema/global/identity/authz'
import {
    organization,
    organizationMember,
} from '@deployer/schema/global/identity/organization'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type DsarIdentityReadInput = {
    readonly userId: string
    readonly limit: number
}

export type DsarIdentityMembership = {
    readonly organizationId: string
    readonly organizationName: string
    readonly role: string
    readonly joinedAt: Date
}

export type DsarIdentityGrant = {
    readonly id: string
    readonly effect: 'allow' | 'deny'
    readonly roleId: string | null
    readonly roleName: string | null
    readonly permissions: unknown
    readonly scopeType: string
    readonly scopeId: string | null
    readonly source: string
    readonly grantedBy: string | null
    readonly createdAt: Date
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
}

export type DsarIdentityAuthAuditRow = {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: unknown
    readonly createdAt: Date
}

export type DsarIdentityReadOutput = {
    readonly memberships: DsarIdentityMembership[]
    readonly grants: DsarIdentityGrant[]
    readonly authAuditRows: DsarIdentityAuthAuditRow[]
    readonly authAuditTruncated: boolean
}

export type DsarIdentityOwnershipMembership = {
    readonly organizationId: string
    readonly organizationName: string
    readonly role: string
}

export type DsarIdentityOwnershipOutput = {
    readonly memberships: DsarIdentityOwnershipMembership[]
    readonly soleOwnerOf: string[]
}

export type AuthzGrantCountsOutput = {
    readonly activeAllow: number
    readonly activeDeny: number
}

export type IdentityComplianceGovernanceRepositoryShape = {
    readonly dsarIdentityRead: (
        input: DsarIdentityReadInput
    ) => Effect.Effect<DsarIdentityReadOutput, StorageFailure, DatabasePort>
    readonly dsarIdentityOwnership: (
        input: { readonly userId: string }
    ) => Effect.Effect<
        DsarIdentityOwnershipOutput,
        StorageFailure,
        DatabasePort
    >
    readonly authzGrantCounts: () => Effect.Effect<
        AuthzGrantCountsOutput,
        StorageFailure,
        DatabasePort
    >
}

class IdentityComplianceGovernanceRepositoryImpl implements IdentityComplianceGovernanceRepositoryShape {
    dsarIdentityRead(
        input: DsarIdentityReadInput
    ): ReturnType<
        IdentityComplianceGovernanceRepositoryShape['dsarIdentityRead']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const memberships = yield* db
                        .select({
                            organizationId: organizationMember.organizationId,
                            organizationName: organization.name,
                            role: organizationMember.role,
                            joinedAt: organizationMember.joinedAt,
                        })
                        .from(organizationMember)
                        .innerJoin(
                            organization,
                            eq(
                                organization.id,
                                organizationMember.organizationId
                            )
                        )
                        .where(eq(organizationMember.userId, input.userId))

                    const grants = yield* db
                        .select({
                            id: authzGrants.id,
                            effect: authzGrants.effect,
                            roleId: authzGrants.roleId,
                            roleName: authzRoles.name,
                            permissions: authzGrants.permissions,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            source: authzGrants.source,
                            grantedBy: authzGrants.grantedBy,
                            createdAt: authzGrants.createdAt,
                            expiresAt: authzGrants.expiresAt,
                            revokedAt: authzGrants.revokedAt,
                        })
                        .from(authzGrants)
                        .leftJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .where(
                            and(
                                eq(authzGrants.subjectType, 'user'),
                                eq(authzGrants.subjectId, input.userId)
                            )
                        )

                    const authAuditRows = yield* db
                        .select({
                            id: authAuditEvents.id,
                            action: authAuditEvents.action,
                            actorId: authAuditEvents.actorId,
                            targetId: authAuditEvents.targetId,
                            ip: authAuditEvents.ip,
                            userAgent: authAuditEvents.userAgent,
                            detail: authAuditEvents.detail,
                            createdAt: authAuditEvents.createdAt,
                        })
                        .from(authAuditEvents)
                        .where(
                            or(
                                eq(authAuditEvents.actorId, input.userId),
                                eq(authAuditEvents.targetId, input.userId)
                            )
                        )
                        .orderBy(desc(authAuditEvents.createdAt))
                        .limit(input.limit)

                    return {
                        memberships,
                        grants,
                        authAuditRows,
                        authAuditTruncated: authAuditRows.length >= input.limit,
                    }
                })
            )
        })
    }

    dsarIdentityOwnership(input: {
        readonly userId: string
    }): ReturnType<
        IdentityComplianceGovernanceRepositoryShape['dsarIdentityOwnership']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const memberships = yield* db
                        .select({
                            organizationId: organizationMember.organizationId,
                            organizationName: organization.name,
                            role: organizationMember.role,
                        })
                        .from(organizationMember)
                        .innerJoin(
                            organization,
                            eq(
                                organization.id,
                                organizationMember.organizationId
                            )
                        )
                        .where(eq(organizationMember.userId, input.userId))

                    const soleOwnerOf: string[] = []
                    for (const membership of memberships) {
                        if (membership.role !== 'owner') continue
                        const owners = yield* db
                            .select({ value: count() })
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        membership.organizationId
                                    ),
                                    eq(organizationMember.role, 'owner')
                                )
                            )
                        if ((owners[0]?.value ?? 0) <= 1) {
                            soleOwnerOf.push(membership.organizationId)
                        }
                    }
                    return { memberships, soleOwnerOf }
                })
            )
        })
    }

    authzGrantCounts(): ReturnType<
        IdentityComplianceGovernanceRepositoryShape['authzGrantCounts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select({
                            effect: authzGrants.effect,
                            value: count(),
                        })
                        .from(authzGrants)
                        .where(isNull(authzGrants.revokedAt))
                        .groupBy(authzGrants.effect)
                    let activeAllow = 0
                    let activeDeny = 0
                    for (const row of rows) {
                        if (row.effect === 'allow') activeAllow += row.value
                        if (row.effect === 'deny') activeDeny += row.value
                    }
                    return { activeAllow, activeDeny }
                })
            )
        })
    }
}

export class IdentityComplianceGovernanceRepository extends Context.Service<
    IdentityComplianceGovernanceRepository,
    IdentityComplianceGovernanceRepositoryShape
>()('identity/IdentityComplianceGovernanceRepository') {
    static readonly live = IdentityComplianceGovernanceRepositoryImpl
}
