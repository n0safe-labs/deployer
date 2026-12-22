import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import type {
    ServiceAccount,
    ServiceAccountIssuedToken,
    ServiceAccountMembership,
    ServiceAccountRotatedToken,
    ServiceAccountToken,
} from '@deployer/identity-contracts'
import {
    hashServiceAccountToken,
    mintServiceAccountToken,
    tokenPrefixOf,
} from '@deployer/shared/core/authz/service-account-token'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { actionHash } from '@identity/core/utils/action-hash'
import type { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import { AuditService } from '@identity/modules/audit/audit.service'

import { OrganizationRepository } from '../organization/repositories/organization.repository'

import {
    ServiceAccountExpired,
    ServiceAccountForbidden,
    ServiceAccountInvalid,
    ServiceAccountNotFound,
    ServiceAccountRepositoryFailure,
    ServiceAccountRevoked,
    type ServiceAccountFailure,
} from './service-account.errors'
import {
    ServiceAccountRepository,
    type ServiceAccountTokenRecord,
} from './service-account.repository'
import {
    assertAccountUsable,
    assertRoleBelowCeiling,
    assertTokenRotatable,
    DAY_MS,
    DEFAULT_TOKEN_LIFETIME_DAYS,
    HOUR_MS,
    MAX_LIFETIME_DAYS,
    normalizeMemberships,
    validateExpiryDays,
    validateOverlapHours,
    type ServiceAccountApprovalActionType,
} from './service-account.rules'

export type CreateServiceAccountInput = {
    readonly name: string
    readonly description?: string | null | undefined
    readonly role: string
    readonly expiresInDays?: number | undefined
    readonly memberships?:
        | readonly {
              readonly scopeType: 'project' | 'group' | 'environment'
              readonly scopeId: string
              readonly role: string
          }[]
        | undefined
}

export type MintServiceAccountTokenInput = {
    readonly name?: string | null | undefined
    readonly expiresInDays?: number | undefined
}

export type RotateServiceAccountTokenInput = {
    readonly expiresInDays?: number | undefined
    readonly overlapHours?: number | undefined
}

type ReadDeps =
    Ambient | DatabasePort | OrganizationRepository | ServiceAccountRepository

type WriteDeps = ReadDeps | AuditService

type GuardedWriteDeps = WriteDeps | ApprovalService | ApprovalRepository

export type ServiceAccountServiceShape = {
    readonly list: (
        organizationId: string
    ) => Effect.Effect<ServiceAccount[], ServiceAccountFailure, ReadDeps>
    readonly get: (
        organizationId: string,
        accountId: string
    ) => Effect.Effect<ServiceAccount, ServiceAccountFailure, ReadDeps>
    readonly create: (
        organizationId: string,
        input: CreateServiceAccountInput
    ) => Effect.Effect<ServiceAccount, ServiceAccountFailure, WriteDeps>
    readonly revoke: (
        organizationId: string,
        accountId: string
    ) => Effect.Effect<void, ServiceAccountFailure, GuardedWriteDeps>
    readonly mintToken: (
        organizationId: string,
        accountId: string,
        input: MintServiceAccountTokenInput
    ) => Effect.Effect<
        ServiceAccountIssuedToken,
        ServiceAccountFailure,
        GuardedWriteDeps
    >
    readonly rotateToken: (
        organizationId: string,
        accountId: string,
        tokenId: string,
        input: RotateServiceAccountTokenInput
    ) => Effect.Effect<
        ServiceAccountRotatedToken,
        ServiceAccountFailure,
        GuardedWriteDeps
    >
    readonly revokeToken: (
        organizationId: string,
        accountId: string,
        tokenId: string
    ) => Effect.Effect<void, ServiceAccountFailure, GuardedWriteDeps>
}

function toTokenView(token: ServiceAccountTokenRecord): ServiceAccountToken {
    return {
        id: token.id,
        serviceAccountId: token.serviceAccountId,
        name: token.name,
        tokenPrefix: token.tokenPrefix,
        role: token.role,
        expiresAt: token.expiresAt,
        revokedAt: token.revokedAt,
        rotatedFromId: token.rotatedFromId,
        rotatedToId: token.rotatedToId,
        lastUsedAt: token.lastUsedAt,
        createdAt: token.createdAt,
    }
}

function toMembershipView(membership: {
    readonly id: string
    readonly scopeType: 'project' | 'group' | 'environment'
    readonly scopeId: string
    readonly role: string
    readonly createdAt: Date
}): ServiceAccountMembership {
    return {
        id: membership.id,
        scopeType: membership.scopeType,
        scopeId: membership.scopeId,
        role: membership.role,
        createdAt: membership.createdAt,
    }
}

/**
 * Organization-scoped service accounts and their bearer tokens (`H06`).
 *
 * Tenant isolation comes from the caller's membership of the TARGET organization (`owner`/`admin`
 * only) plus organization-scoped repository reads and writes. The account/token role must be a
 * known platform role ranked strictly below the caller's own platform role. Token mint, rotate,
 * revoke and account revoke pass the action-bound approval guard BEFORE any repository mutation or
 * audit entry; raw tokens are returned once and only their digest/prefix are persisted.
 */
export class ServiceAccountService extends Context.Service<
    ServiceAccountService,
    ServiceAccountServiceShape
>()('identity/ServiceAccountService') {
    static readonly live = class ServiceAccountServiceImpl implements ServiceAccountServiceShape {
        private requireManager(
            organizationId: string
        ): Effect.Effect<
            { readonly userId: string; readonly role: string },
            ServiceAccountFailure,
            Ambient | DatabasePort | OrganizationRepository
        > {
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                const organizations = yield* OrganizationRepository
                const membership = yield* organizations
                    .membershipOf(organizationId, actor.userId)
                    .pipe(
                        Effect.mapError(
                            (cause) =>
                                new ServiceAccountRepositoryFailure({ cause })
                        )
                    )
                if (
                    membership === null ||
                    (membership.role !== 'owner' && membership.role !== 'admin')
                ) {
                    return yield* new ServiceAccountForbidden({
                        reason: 'you must be an owner or admin of this organization',
                    })
                }
                return { userId: actor.userId, role: actor.role }
            })
        }

        private requireActionApproval(
            actionType: ServiceAccountApprovalActionType,
            organizationId: string,
            actionId: string,
            permission: 'token:create' | 'token:revoke'
        ): Effect.Effect<
            void,
            ServiceAccountFailure,
            ApprovalService | ApprovalRepository | Ambient | DatabasePort
        > {
            return Effect.gen(function* () {
                const approvals = yield* ApprovalService
                yield* approvals
                    .requireAction({
                        actionType,
                        actionId,
                        resourceHash: actionHash(
                            actionType,
                            organizationId,
                            actionId
                        ),
                        permission,
                    })
                    .pipe(
                        Effect.mapError((error) => {
                            const required = error._tag === 'ApprovalForbidden'
                            return new ServiceAccountForbidden({
                                reason: required
                                    ? 'approval required: ask another admin to approve this exact action'
                                    : 'the approval check failed',
                            })
                        })
                    )
            })
        }

        private assemble(account: {
            readonly id: string
            readonly organizationId: string
            readonly name: string
            readonly description: string | null
            readonly role: string
            readonly status: 'active' | 'revoked'
            readonly createdBy: string | null
            readonly expiresAt: Date | null
            readonly revokedAt: Date | null
            readonly createdAt: Date
            readonly updatedAt: Date
        }): Effect.Effect<
            ServiceAccount,
            ServiceAccountFailure,
            DatabasePort | ServiceAccountRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* ServiceAccountRepository
                const memberships = yield* repository.listMemberships(
                    account.organizationId,
                    account.id
                )
                const tokens = yield* repository.listTokens(
                    account.organizationId,
                    account.id
                )
                return {
                    id: account.id,
                    organizationId: account.organizationId,
                    name: account.name,
                    description: account.description,
                    role: account.role,
                    status: account.status,
                    createdBy: account.createdBy,
                    expiresAt: account.expiresAt,
                    revokedAt: account.revokedAt,
                    createdAt: account.createdAt,
                    updatedAt: account.updatedAt,
                    tokens: tokens.map(toTokenView),
                    memberships: memberships.map(toMembershipView),
                }
            })
        }

        list(
            organizationId: string
        ): ReturnType<ServiceAccountServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const accounts = yield* repository.listAccounts(organizationId)
                const views: ServiceAccount[] = []
                for (const account of accounts) {
                    views.push(yield* this.assemble(account))
                }
                return views
            })
        }

        get(
            organizationId: string,
            accountId: string
        ): ReturnType<ServiceAccountServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const account = yield* repository.findAccount(
                    organizationId,
                    accountId
                )
                if (account === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }
                return yield* this.assemble(account)
            })
        }

        create(
            organizationId: string,
            input: CreateServiceAccountInput
        ): ReturnType<ServiceAccountServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* this.requireManager(organizationId)
                const name = input.name.trim()
                if (name.length === 0 || name.length > 80) {
                    return yield* new ServiceAccountInvalid({
                        reason: 'a service account name must be between 1 and 80 characters',
                    })
                }
                const descriptionInput = input.description?.trim()
                const description =
                    descriptionInput === undefined || descriptionInput === ''
                        ? null
                        : descriptionInput
                if (description !== null && description.length > 500) {
                    return yield* new ServiceAccountInvalid({
                        reason: 'a service account description must be 500 characters or fewer',
                    })
                }
                const role = input.role.trim()
                const ceiling = assertRoleBelowCeiling(actor.role, role)
                if (ceiling !== null) return yield* ceiling

                const expiry = validateExpiryDays(input.expiresInDays, null)
                if (!expiry.ok) return yield* expiry.error

                const normalized = normalizeMemberships(input.memberships)
                if (!normalized.ok) return yield* normalized.error

                const repository = yield* ServiceAccountRepository
                for (const membership of normalized.memberships) {
                    const exists = yield* repository.scopeTargetExists(
                        organizationId,
                        membership.scopeType,
                        membership.scopeId
                    )
                    if (!exists) {
                        return yield* new ServiceAccountForbidden({
                            reason: 'the membership scope target is not part of this organization',
                        })
                    }
                }

                const now = new Date()
                const expiresAt =
                    expiry.days === null
                        ? null
                        : new Date(now.getTime() + expiry.days * DAY_MS)
                const created = yield* repository.insertAccount({
                    organizationId,
                    name,
                    description,
                    role,
                    createdBy: actor.userId,
                    expiresAt,
                    memberships: normalized.memberships,
                })
                if (created === null) {
                    return yield* new ServiceAccountInvalid({
                        reason: 'a live service account with this name already exists',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'service-account-created',
                    actorId: actor.userId,
                    targetId: created.id,
                    detail: {
                        organizationId,
                        serviceAccountId: created.id,
                        name: created.name,
                        role: created.role,
                        expiresAt: created.expiresAt?.toISOString() ?? null,
                        memberships: normalized.memberships.map(
                            (membership) => ({
                                scopeType: membership.scopeType,
                                scopeId: membership.scopeId,
                                role: membership.role,
                            })
                        ),
                    },
                })
                return yield* this.assemble(created)
            })
        }

        revoke(
            organizationId: string,
            accountId: string
        ): ReturnType<ServiceAccountServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const account = yield* repository.findAccount(
                    organizationId,
                    accountId
                )
                if (account === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }
                if (
                    account.status === 'revoked' ||
                    account.revokedAt !== null
                ) {
                    return yield* new ServiceAccountRevoked({
                        reason: 'service account is already revoked',
                    })
                }
                yield* this.requireActionApproval(
                    'service-account.revoke',
                    organizationId,
                    accountId,
                    'token:revoke'
                )
                const revoked = yield* repository.revokeAccount(
                    organizationId,
                    accountId,
                    new Date()
                )
                if (revoked === null) {
                    return yield* new ServiceAccountRevoked({
                        reason: 'service account is already revoked',
                    })
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'service-account-revoked',
                    actorId: actor.userId,
                    targetId: accountId,
                    detail: {
                        organizationId,
                        serviceAccountId: accountId,
                        role: account.role,
                        name: account.name,
                    },
                })
            })
        }

        mintToken(
            organizationId: string,
            accountId: string,
            input: MintServiceAccountTokenInput
        ): ReturnType<ServiceAccountServiceShape['mintToken']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const now = new Date()
                const account = yield* repository.findAccount(
                    organizationId,
                    accountId
                )
                if (account === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }
                const unusable = assertAccountUsable(account, now)
                if (unusable !== null) return yield* unusable
                const ceiling = assertRoleBelowCeiling(actor.role, account.role)
                if (ceiling !== null) return yield* ceiling

                const expiry = validateExpiryDays(
                    input.expiresInDays,
                    DEFAULT_TOKEN_LIFETIME_DAYS
                )
                if (!expiry.ok) return yield* expiry.error
                const days = expiry.days ?? DEFAULT_TOKEN_LIFETIME_DAYS
                const tokenName =
                    input.name === undefined || input.name === null
                        ? null
                        : input.name.trim()
                if (
                    tokenName !== null &&
                    (tokenName.length === 0 || tokenName.length > 100)
                ) {
                    return yield* new ServiceAccountInvalid({
                        reason: 'a token name must be between 1 and 100 characters',
                    })
                }

                yield* this.requireActionApproval(
                    'service-account.token.mint',
                    organizationId,
                    accountId,
                    'token:create'
                )

                const rawToken = mintServiceAccountToken()
                const expiresAt = new Date(now.getTime() + days * DAY_MS)
                const issued = yield* repository.insertToken(
                    organizationId,
                    accountId,
                    {
                        name: tokenName,
                        tokenPrefix: tokenPrefixOf(rawToken),
                        tokenHash: hashServiceAccountToken(rawToken),
                        role: account.role,
                        expiresAt,
                        rotatedFromId: null,
                        createdBy: actor.userId,
                    }
                )
                if (issued === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'service-account-token-minted',
                    actorId: actor.userId,
                    targetId: issued.id,
                    detail: {
                        organizationId,
                        serviceAccountId: accountId,
                        tokenId: issued.id,
                        tokenPrefix: issued.tokenPrefix,
                        role: issued.role,
                        expiresAt: issued.expiresAt.toISOString(),
                        name: issued.name,
                    },
                })
                return {
                    token: rawToken,
                    tokenId: issued.id,
                    tokenPrefix: issued.tokenPrefix,
                    tokenMetadata: toTokenView(issued),
                }
            })
        }

        rotateToken(
            organizationId: string,
            accountId: string,
            tokenId: string,
            input: RotateServiceAccountTokenInput
        ): ReturnType<ServiceAccountServiceShape['rotateToken']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const now = new Date()
                const account = yield* repository.findAccount(
                    organizationId,
                    accountId
                )
                if (account === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }
                const unusable = assertAccountUsable(account, now)
                if (unusable !== null) return yield* unusable
                const current = yield* repository.findToken(
                    organizationId,
                    accountId,
                    tokenId
                )
                if (current === null) {
                    return yield* new ServiceAccountNotFound({
                        id: tokenId,
                        resource: 'token',
                    })
                }
                const refusal = assertTokenRotatable(current, now)
                if (refusal !== null) return yield* refusal
                const ceiling = assertRoleBelowCeiling(actor.role, current.role)
                if (ceiling !== null) return yield* ceiling

                const overlap = validateOverlapHours(input.overlapHours)
                if (!overlap.ok) return yield* overlap.error
                const remainingDays = Math.max(
                    1,
                    Math.ceil(
                        (current.expiresAt.getTime() - now.getTime()) / DAY_MS
                    )
                )
                const expiry = validateExpiryDays(
                    input.expiresInDays,
                    Math.min(MAX_LIFETIME_DAYS, remainingDays)
                )
                if (!expiry.ok) return yield* expiry.error
                const days = expiry.days ?? 1
                const overlapEndsAt = new Date(
                    Math.min(
                        now.getTime() + overlap.hours * HOUR_MS,
                        current.expiresAt.getTime()
                    )
                )
                const replacementExpiresAt = new Date(
                    Math.max(
                        now.getTime() + days * DAY_MS,
                        overlapEndsAt.getTime() + 60_000
                    )
                )

                yield* this.requireActionApproval(
                    'service-account.token.rotate',
                    organizationId,
                    tokenId,
                    'token:create'
                )

                const rawToken = mintServiceAccountToken()
                const result = yield* repository.rotateToken({
                    organizationId,
                    accountId,
                    tokenId,
                    overlapEndsAt,
                    replacement: {
                        name: current.name,
                        tokenPrefix: tokenPrefixOf(rawToken),
                        tokenHash: hashServiceAccountToken(rawToken),
                        role: current.role,
                        expiresAt: replacementExpiresAt,
                        rotatedFromId: current.id,
                        createdBy: actor.userId,
                    },
                })
                if (result === null) {
                    return yield* new ServiceAccountNotFound({
                        id: tokenId,
                        resource: 'token',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'service-account-token-rotated',
                    actorId: actor.userId,
                    targetId: result.issued.id,
                    detail: {
                        organizationId,
                        serviceAccountId: accountId,
                        tokenId: result.issued.id,
                        previousTokenId: tokenId,
                        tokenPrefix: result.issued.tokenPrefix,
                        previousTokenPrefix: result.rotated.tokenPrefix,
                        role: result.issued.role,
                        expiresAt: result.issued.expiresAt.toISOString(),
                        previousExpiresAt:
                            result.rotated.expiresAt.toISOString(),
                        overlapHours: overlap.hours,
                    },
                })
                return {
                    token: rawToken,
                    tokenId: result.issued.id,
                    tokenPrefix: result.issued.tokenPrefix,
                    tokenMetadata: toTokenView(result.issued),
                    rotated: toTokenView(result.rotated),
                }
            })
        }

        revokeToken(
            organizationId: string,
            accountId: string,
            tokenId: string
        ): ReturnType<ServiceAccountServiceShape['revokeToken']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* this.requireManager(organizationId)
                const repository = yield* ServiceAccountRepository
                const now = new Date()
                const account = yield* repository.findAccount(
                    organizationId,
                    accountId
                )
                if (account === null) {
                    return yield* new ServiceAccountNotFound({
                        id: accountId,
                        resource: 'account',
                    })
                }
                const unusable = assertAccountUsable(account, now)
                if (unusable !== null) return yield* unusable
                const token = yield* repository.findToken(
                    organizationId,
                    accountId,
                    tokenId
                )
                if (token === null) {
                    return yield* new ServiceAccountNotFound({
                        id: tokenId,
                        resource: 'token',
                    })
                }
                if (token.revokedAt !== null) {
                    return yield* new ServiceAccountRevoked({
                        reason: 'service account token has been revoked',
                    })
                }
                if (token.expiresAt.getTime() <= now.getTime()) {
                    return yield* new ServiceAccountExpired({
                        reason: 'service account token has expired',
                    })
                }

                yield* this.requireActionApproval(
                    'service-account.token.revoke',
                    organizationId,
                    tokenId,
                    'token:revoke'
                )

                const revoked = yield* repository.revokeToken(
                    organizationId,
                    accountId,
                    tokenId,
                    now
                )
                if (revoked === null) {
                    return yield* new ServiceAccountRevoked({
                        reason: 'service account token has been revoked',
                    })
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'service-account-token-revoked',
                    actorId: actor.userId,
                    targetId: tokenId,
                    detail: {
                        organizationId,
                        serviceAccountId: accountId,
                        tokenId,
                        tokenPrefix: token.tokenPrefix,
                        role: token.role,
                    },
                })
            })
        }
    }
}
