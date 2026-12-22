import { platformRoleRank } from '@deployer/auth/authz'
import {
    roleExists,
    roleCatalogueSnapshot,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'

import {
    ServiceAccountExpired,
    ServiceAccountForbidden,
    ServiceAccountInvalid,
    ServiceAccountRevoked,
} from './service-account.errors'

export const DAY_MS = 24 * 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000
export const MAX_LIFETIME_DAYS = 365
export const DEFAULT_TOKEN_LIFETIME_DAYS = 90
export const DEFAULT_ROTATION_OVERLAP_HOURS = 24
export const MAX_ROTATION_OVERLAP_HOURS = 72

export const SERVICE_ACCOUNT_SCOPE_TYPES = [
    'project',
    'group',
    'environment',
] as const

export type ServiceAccountScopeType =
    (typeof SERVICE_ACCOUNT_SCOPE_TYPES)[number]

export type MembershipInput = {
    readonly scopeType: ServiceAccountScopeType
    readonly scopeId: string
    readonly role: string
}

export type NormalizedMembership = {
    readonly scopeType: ServiceAccountScopeType
    readonly scopeId: string
    readonly role: string
}

export function isServiceAccountScopeType(
    value: string
): value is ServiceAccountScopeType {
    return (SERVICE_ACCOUNT_SCOPE_TYPES as readonly string[]).includes(value)
}

/** Whether a role name exists in the loaded catalogue and applies at platform scope. */
export function isPlatformRole(role: string): boolean {
    if (!roleExists(role)) return false
    const entry = roleCatalogueSnapshot().roles.find(
        (candidate) => candidate.name === role
    )
    if (entry === undefined) return false
    // The catalogue snapshot's scope is optional; absent is the legacy platform shape.
    return entry.scope === undefined || entry.scope === 'platform'
}

/**
 * Role ceiling for service-account identities: the target must be a known platform role ranked
 * strictly below the caller's platform role. Unknown, equal or superior roles are refused with a
 * typed `ServiceAccountForbidden` whose reason names the ceiling.
 */
export function assertRoleBelowCeiling(
    actorRole: string,
    targetRole: string
): ServiceAccountForbidden | null {
    const actorRank = platformRoleRank(actorRole)
    const mintable = roleCatalogueSnapshot().roles.some(
        (role) =>
            (role.scope === undefined || role.scope === 'platform') &&
            platformRoleRank(role.name) < actorRank
    )
    if (!mintable) {
        return new ServiceAccountForbidden({
            reason: `your platform role "${actorRole}" is at or below the role ceiling and cannot mint any service account role`,
        })
    }
    if (!isPlatformRole(targetRole)) {
        return new ServiceAccountForbidden({
            reason: `service account role "${targetRole}" is not a platform role below your role ceiling "${actorRole}"`,
        })
    }
    if (platformRoleRank(targetRole) >= actorRank) {
        return new ServiceAccountForbidden({
            reason: `service account role "${targetRole}" must rank strictly below your role ceiling "${actorRole}"`,
        })
    }
    return null
}

/** Validate and normalize the bounded membership list; duplicate scopes are a typed refusal. */
export function normalizeMemberships(
    input: readonly MembershipInput[] | undefined
):
    | { readonly ok: true; readonly memberships: NormalizedMembership[] }
    | {
          readonly ok: false
          readonly error: ServiceAccountInvalid
      } {
    const memberships: NormalizedMembership[] = []
    const seen = new Set<string>()
    for (const entry of input ?? []) {
        if (!isServiceAccountScopeType(entry.scopeType)) {
            return {
                ok: false,
                error: new ServiceAccountInvalid({
                    reason: `unknown membership scope type "${String(entry.scopeType)}"`,
                }),
            }
        }
        const scopeId = entry.scopeId.trim()
        if (scopeId.length === 0 || scopeId.length > 256) {
            return {
                ok: false,
                error: new ServiceAccountInvalid({
                    reason: 'a membership scope id must be between 1 and 256 characters',
                }),
            }
        }
        const role = entry.role.trim()
        if (role.length === 0 || role.length > 64) {
            return {
                ok: false,
                error: new ServiceAccountInvalid({
                    reason: 'a membership role must be between 1 and 64 characters',
                }),
            }
        }
        if (!roleExists(role)) {
            return {
                ok: false,
                error: new ServiceAccountInvalid({
                    reason: `unknown membership role "${role}"`,
                }),
            }
        }
        const key = `${entry.scopeType}:${scopeId}`
        if (seen.has(key)) {
            return {
                ok: false,
                error: new ServiceAccountInvalid({
                    reason: `duplicate membership scope "${key}"`,
                }),
            }
        }
        seen.add(key)
        memberships.push({ scopeType: entry.scopeType, scopeId, role })
    }
    return { ok: true, memberships }
}

export function validateExpiryDays(
    expiresInDays: number | undefined,
    fallback: number | null
):
    | { readonly ok: true; readonly days: number | null }
    | {
          readonly ok: false
          readonly error: ServiceAccountInvalid
      } {
    if (expiresInDays === undefined) {
        return { ok: true, days: fallback }
    }
    if (
        !Number.isInteger(expiresInDays) ||
        expiresInDays < 1 ||
        expiresInDays > MAX_LIFETIME_DAYS
    ) {
        return {
            ok: false,
            error: new ServiceAccountInvalid({
                reason: `expiry must be between 1 and ${String(MAX_LIFETIME_DAYS)} days`,
            }),
        }
    }
    return { ok: true, days: expiresInDays }
}

export function validateOverlapHours(overlapHours: number | undefined):
    | { readonly ok: true; readonly hours: number }
    | {
          readonly ok: false
          readonly error: ServiceAccountInvalid
      } {
    const hours = overlapHours ?? DEFAULT_ROTATION_OVERLAP_HOURS
    if (
        !Number.isInteger(hours) ||
        hours < 1 ||
        hours > MAX_ROTATION_OVERLAP_HOURS
    ) {
        return {
            ok: false,
            error: new ServiceAccountInvalid({
                reason: `overlapHours must be between 1 and ${String(MAX_ROTATION_OVERLAP_HOURS)} hours`,
            }),
        }
    }
    return { ok: true, hours }
}

export function assertAccountUsable(
    account: {
        readonly status: string
        readonly revokedAt: Date | null
        readonly expiresAt: Date | null
    },
    now: Date
): ServiceAccountRevoked | ServiceAccountExpired | null {
    if (account.status === 'revoked' || account.revokedAt !== null) {
        return new ServiceAccountRevoked({
            reason: 'service account has been revoked',
        })
    }
    if (
        account.expiresAt !== null &&
        account.expiresAt.getTime() <= now.getTime()
    ) {
        return new ServiceAccountExpired({
            reason: 'service account has expired',
        })
    }
    return null
}

export function assertTokenRotatable(
    token: {
        readonly revokedAt: Date | null
        readonly rotatedToId: string | null
        readonly expiresAt: Date
    },
    now: Date
):
    | ServiceAccountRevoked
    | ServiceAccountExpired
    | ServiceAccountInvalid
    | null {
    if (token.revokedAt !== null) {
        return new ServiceAccountRevoked({
            reason: 'service account token has been revoked',
        })
    }
    if (token.rotatedToId !== null) {
        return new ServiceAccountInvalid({
            reason: 'service account token was already rotated; rotate its successor instead',
        })
    }
    if (token.expiresAt.getTime() <= now.getTime()) {
        return new ServiceAccountExpired({
            reason: 'service account token has expired',
        })
    }
    return null
}

export type ServiceAccountAuditAction =
    | 'service-account-created'
    | 'service-account-revoked'
    | 'service-account-token-minted'
    | 'service-account-token-rotated'
    | 'service-account-token-revoked'

export type ServiceAccountApprovalActionType =
    | 'service-account.token.mint'
    | 'service-account.token.rotate'
    | 'service-account.token.revoke'
    | 'service-account.revoke'
