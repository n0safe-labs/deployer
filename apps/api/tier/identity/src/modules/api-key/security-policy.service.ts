import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    CurrentActor,
    fromAbortable,
    type Ambient,
} from '@n0safe-labs/effect-core'

import {
    isPlatformAdministrator,
    type MfaPolicy as AuthMfaPolicy,
} from '@deployer/auth/authz'
import type {
    MfaPolicy as MfaPolicyView,
    MfaPolicyUpdate,
    OrganizationMfaPolicyView,
} from '@deployer/identity-contracts'
import { authMfaPolicy } from '@deployer/schema/global/identity/mfa-policy'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import {
    mergeMfaPolicies,
    mfaPolicyWeakensFloor,
} from '@deployer/shared/core/authz/mfa-policy'
import { roleExists } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    SecurityPolicyForbidden,
    SecurityPolicyInvalid,
    SecurityPolicyUnavailable,
} from './security-policy.errors'

const DEFAULT_POLICY: MfaPolicyView = {
    enabled: false,
    factor: 'either',
    roles: [],
    projects: [],
    updatedAt: null,
    updatedBy: null,
}

export type SecurityPolicyServiceShape = {
    readonly getMfaPolicy: () => Effect.Effect<
        MfaPolicyView,
        SecurityPolicyUnavailable,
        DatabasePort
    >
    readonly updateMfaPolicy: (
        input: MfaPolicyUpdate,
        updatedBy: string
    ) => Effect.Effect<
        MfaPolicyView,
        | SecurityPolicyInvalid
        | SecurityPolicyUnavailable
        | SecurityPolicyForbidden,
        DatabasePort | Ambient
    >
    readonly getOrganizationMfaPolicy: (
        organizationId: string
    ) => Effect.Effect<
        OrganizationMfaPolicyView,
        SecurityPolicyForbidden | SecurityPolicyUnavailable,
        DatabasePort | Ambient
    >
    readonly updateOrganizationMfaPolicy: (
        organizationId: string,
        input: MfaPolicyUpdate,
        updatedBy: string
    ) => Effect.Effect<
        OrganizationMfaPolicyView,
        | SecurityPolicyInvalid
        | SecurityPolicyUnavailable
        | SecurityPolicyForbidden,
        DatabasePort | Ambient | AuditService
    >
    readonly clearOrganizationMfaPolicy: (
        organizationId: string
    ) => Effect.Effect<
        OrganizationMfaPolicyView,
        SecurityPolicyForbidden | SecurityPolicyUnavailable,
        DatabasePort | Ambient | AuditService
    >
}

function factorOfRow(row: {
    readonly factor: string
}): AuthMfaPolicy['factor'] {
    return row.factor === 'totp' || row.factor === 'passkey'
        ? row.factor
        : 'either'
}

function toView(row: typeof authMfaPolicy.$inferSelect): MfaPolicyView {
    return {
        enabled: row.enabled,
        factor: factorOfRow(row),
        roles: [...row.roles],
        projects: [...row.projects],
        updatedAt: row.updatedAt,
        updatedBy: row.updatedBy,
    }
}

function toAuthPolicy(view: MfaPolicyView): AuthMfaPolicy {
    return {
        enabled: view.enabled,
        factor: view.factor,
        roles: [...view.roles],
        projects: [...view.projects],
        ...(view.updatedAt === null ? {} : { updatedAt: view.updatedAt }),
        ...(view.updatedBy === null ? {} : { updatedBy: view.updatedBy }),
    }
}

function toEffectiveView(policy: AuthMfaPolicy): MfaPolicyView {
    return {
        enabled: policy.enabled,
        factor: policy.factor,
        roles: [...policy.roles],
        projects: [...policy.projects],
        updatedAt: policy.updatedAt ?? null,
        updatedBy: policy.updatedBy ?? null,
    }
}

function organizationPolicyId(organizationId: string): string {
    return `org:${organizationId}`
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, SecurityPolicyUnavailable> {
    return fromAbortable(
        operation,
        (cause) =>
            new SecurityPolicyUnavailable({
                reason:
                    cause instanceof Error
                        ? cause.message
                        : 'the security policy row could not be read',
            })
    )
}

function buildView(
    organizationId: string,
    platform: MfaPolicyView | null,
    organization: MfaPolicyView | null
): OrganizationMfaPolicyView {
    const effective = mergeMfaPolicies(
        platform === null ? null : toAuthPolicy(platform),
        organization === null ? null : toAuthPolicy(organization)
    )
    return {
        organizationId,
        platform,
        organization,
        effective: toEffectiveView(effective),
    }
}

function readPlatformView(): Effect.Effect<
    MfaPolicyView | null,
    SecurityPolicyUnavailable,
    DatabasePort
> {
    return Effect.gen(function* () {
        const { db } = yield* DatabasePort
        const rows = yield* attempt(() =>
            db
                .select()
                .from(authMfaPolicy)
                .where(eq(authMfaPolicy.id, 'platform'))
                .limit(1)
        )
        const row = rows[0]
        return row === undefined ? null : toView(row)
    })
}

function readOrganizationRow(
    organizationId: string
): Effect.Effect<
    typeof authMfaPolicy.$inferSelect | null,
    SecurityPolicyUnavailable,
    DatabasePort
> {
    return Effect.gen(function* () {
        const { db } = yield* DatabasePort
        const rows = yield* attempt(() =>
            db
                .select()
                .from(authMfaPolicy)
                .where(eq(authMfaPolicy.organizationId, organizationId))
                .limit(1)
        )
        return rows[0] ?? null
    })
}

/**
 * Owner/admin membership of the TARGET organization is mandatory — neither another
 * tenant's membership nor a platform role bypasses it. This is the cross-tenant
 * guard; a non-member or lower-ranked member receives a typed refusal with a reason.
 */
function requireOrganizationManager(
    organizationId: string
): Effect.Effect<
    { readonly actor: ReturnType<typeof actorFromCurrent> },
    SecurityPolicyForbidden | SecurityPolicyUnavailable,
    DatabasePort | Ambient
> {
    return Effect.gen(function* () {
        const actor = actorFromCurrent(yield* CurrentActor)
        const { db } = yield* DatabasePort
        const rows = yield* attempt(() =>
            db
                .select({ role: organizationMember.role })
                .from(organizationMember)
                .where(
                    and(
                        eq(organizationMember.organizationId, organizationId),
                        eq(organizationMember.userId, actor.userId)
                    )
                )
                .limit(1)
        )
        const membership = rows[0]
        if (membership === undefined) {
            return yield* new SecurityPolicyForbidden({
                reason: `cross-organization access refused: not a member of organization "${organizationId}"`,
                organizationId,
            })
        }
        if (membership.role !== 'owner' && membership.role !== 'admin') {
            return yield* new SecurityPolicyForbidden({
                reason: `insufficient organization role "${membership.role}": owner or admin required`,
                organizationId,
            })
        }
        return { actor }
    })
}

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * The platform row is a singleton (`id = 'platform'`) and each organization row is
 * `id = 'org:<organizationId>'`. The service is the only writer. The reader that
 * ENFORCES the merged policy is the runtime/catalogue snapshot, so a save here is
 * visible on the next refresh tick — without a second source of truth.
 */
export class SecurityPolicyService extends Context.Service<
    SecurityPolicyService,
    SecurityPolicyServiceShape
>()('identity/SecurityPolicyService') {
    static readonly live = class SecurityPolicyServiceImpl implements SecurityPolicyServiceShape {
        getMfaPolicy(): ReturnType<SecurityPolicyServiceShape['getMfaPolicy']> {
            return Effect.gen(function* () {
                const view = yield* readPlatformView()
                return view ?? DEFAULT_POLICY
            })
        }

        updateMfaPolicy(
            input: MfaPolicyUpdate,
            updatedBy: string
        ): ReturnType<SecurityPolicyServiceShape['updateMfaPolicy']> {
            return Effect.gen(function* () {
                // The policy gates every account's sign-in, so it is a platform-administrator
                // action even when the capability middleware is off (`AUTHZ_MODE=off`). The
                // role is read from the actor the request boundary resolved, never from input.
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!isPlatformAdministrator(actor.role)) {
                    return yield* new SecurityPolicyForbidden({})
                }

                const unknown = input.roles.find((role) => !roleExists(role))
                if (unknown !== undefined) {
                    return yield* new SecurityPolicyInvalid({
                        reason: `"${unknown}" is not a platform role`,
                    })
                }

                const { db } = yield* DatabasePort
                const rows = yield* attempt(() =>
                    db
                        .insert(authMfaPolicy)
                        .values({
                            id: 'platform',
                            enabled: input.enabled,
                            factor: input.factor,
                            roles: [...input.roles],
                            projects: [...input.projects],
                            updatedBy,
                        })
                        .onConflictDoUpdate({
                            target: authMfaPolicy.id,
                            set: {
                                enabled: input.enabled,
                                factor: input.factor,
                                roles: [...input.roles],
                                projects: [...input.projects],
                                updatedBy,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new SecurityPolicyUnavailable({
                        reason: 'the security policy row was not written',
                    })
                }
                return toView(row)
            })
        }

        getOrganizationMfaPolicy(
            organizationId: string
        ): ReturnType<SecurityPolicyServiceShape['getOrganizationMfaPolicy']> {
            return Effect.gen(function* () {
                yield* requireOrganizationManager(organizationId)
                const platform = yield* readPlatformView()
                const organizationRow =
                    yield* readOrganizationRow(organizationId)
                return buildView(
                    organizationId,
                    platform,
                    organizationRow === null ? null : toView(organizationRow)
                )
            })
        }

        updateOrganizationMfaPolicy(
            organizationId: string,
            input: MfaPolicyUpdate,
            updatedBy: string
        ): ReturnType<
            SecurityPolicyServiceShape['updateOrganizationMfaPolicy']
        > {
            return Effect.gen(function* () {
                yield* requireOrganizationManager(organizationId)

                const unknown = input.roles.find((role) => !roleExists(role))
                if (unknown !== undefined) {
                    return yield* new SecurityPolicyInvalid({
                        reason: `"${unknown}" is not a platform role`,
                    })
                }

                const platform = yield* readPlatformView()
                const candidate: AuthMfaPolicy = {
                    enabled: input.enabled,
                    factor: input.factor,
                    roles: [...input.roles],
                    projects: [...input.projects],
                    updatedBy,
                }
                const weakening = mfaPolicyWeakensFloor(
                    platform === null ? null : toAuthPolicy(platform),
                    candidate
                )
                if (weakening !== null) {
                    return yield* new SecurityPolicyInvalid({
                        reason: `organization MFA policy weakens the platform floor: ${weakening}`,
                    })
                }

                const { db } = yield* DatabasePort
                const id = organizationPolicyId(organizationId)
                const rows = yield* attempt(() =>
                    db
                        .insert(authMfaPolicy)
                        .values({
                            id,
                            organizationId,
                            enabled: input.enabled,
                            factor: input.factor,
                            roles: [...input.roles],
                            projects: [...input.projects],
                            updatedBy,
                        })
                        .onConflictDoUpdate({
                            target: authMfaPolicy.id,
                            set: {
                                organizationId,
                                enabled: input.enabled,
                                factor: input.factor,
                                roles: [...input.roles],
                                projects: [...input.projects],
                                updatedBy,
                                updatedAt: new Date(),
                            },
                        })
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new SecurityPolicyUnavailable({
                        reason: 'the organization MFA policy row was not written',
                    })
                }
                const organizationView = toView(row)
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-mfa-policy-updated',
                    actorId: updatedBy,
                    targetId: organizationId,
                    detail: {
                        organizationId,
                        enabled: organizationView.enabled,
                        factor: organizationView.factor,
                        roles: [...organizationView.roles],
                        projects: [...organizationView.projects],
                    },
                })
                return buildView(organizationId, platform, organizationView)
            })
        }

        clearOrganizationMfaPolicy(
            organizationId: string
        ): ReturnType<
            SecurityPolicyServiceShape['clearOrganizationMfaPolicy']
        > {
            return Effect.gen(function* () {
                const { actor } =
                    yield* requireOrganizationManager(organizationId)
                const platform = yield* readPlatformView()
                const existing = yield* readOrganizationRow(organizationId)

                const { db } = yield* DatabasePort
                yield* attempt(() =>
                    db
                        .delete(authMfaPolicy)
                        .where(eq(authMfaPolicy.organizationId, organizationId))
                )
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'organization-mfa-policy-cleared',
                    actorId: actor.userId,
                    targetId: organizationId,
                    detail: {
                        organizationId,
                        enabled: existing?.enabled ?? false,
                        factor:
                            existing === null
                                ? 'either'
                                : factorOfRow(existing),
                        roles: existing === null ? [] : [...existing.roles],
                        projects:
                            existing === null ? [] : [...existing.projects],
                    },
                })
                return buildView(organizationId, platform, null)
            })
        }
    }
}
