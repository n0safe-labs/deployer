import type { OrganizationRole } from '@deployer/identity-contracts'

import {
    OrganizationForbidden,
    OrganizationInvalid,
} from './organization.errors'

export type { OrganizationRole }

/** The ladder, highest first. Kept as data so rank and comparisons cannot drift. */
export const ORGANIZATION_ROLE_RANK = {
    owner: 3,
    admin: 2,
    member: 1,
    viewer: 0,
} as const satisfies Record<OrganizationRole, number>

export function isOrganizationRole(value: string): value is OrganizationRole {
    return Object.hasOwn(ORGANIZATION_ROLE_RANK, value)
}

/**
 * Position of a role on the ladder.
 *
 * Unknown (a stale row, a role from another product) ranks BELOW `viewer`, so it can
 * never pass a minimum and never be handed more authority by a typo.
 */
export function rankOf(role: string | null | undefined): number {
    return role !== null && role !== undefined && isOrganizationRole(role)
        ? ORGANIZATION_ROLE_RANK[role]
        : -1
}

/** The minimum-rank guard every mutation starts from. */
export function assertAtLeast(
    actorRole: string,
    minimum: OrganizationRole
): OrganizationForbidden | null {
    if (rankOf(actorRole) >= rankOf(minimum)) return null
    return new OrganizationForbidden({
        reason: `this operation requires the ${minimum} role or higher`,
    })
}

/** `admin` and `owner` may add, remove and re-role members. */
export function canManageMembers(actorRole: string): boolean {
    return rankOf(actorRole) >= ORGANIZATION_ROLE_RANK.admin
}

/** Only `admin` and `owner` may issue invitations. */
export function canInvite(actorRole: string): boolean {
    return canManageMembers(actorRole)
}

/**
 * May `actorRole` set someone to `targetRole`?
 *
 * The target `owner` is ALWAYS false: ownership moves only through
 * `transferOwnership`, which is transactional and demotes the old owner. An
 * administrator may not mint a peer or a superior; nobody may set their own rank.
 */
export function canChangeRole(actorRole: string, targetRole: string): boolean {
    if (!isOrganizationRole(targetRole) || targetRole === 'owner') return false
    const actor = rankOf(actorRole)
    const target = rankOf(targetRole)
    return actor >= ORGANIZATION_ROLE_RANK.admin && actor > target
}

/**
 * May `actorRole` remove a member holding `targetRole`?
 *
 * An owner may remove anyone — including another owner — subject to the last-owner
 * invariant the service applies separately. An administrator may remove only
 * strictly below itself. Nobody may remove themselves here: `leave` is the route.
 */
export function canRemoveMember(
    actorRole: string,
    targetRole: string
): boolean {
    if (!isOrganizationRole(targetRole)) return false
    const actor = rankOf(actorRole)
    if (actor === ORGANIZATION_ROLE_RANK.owner) return true
    if (actor < ORGANIZATION_ROLE_RANK.admin) return false
    return actor > rankOf(targetRole)
}

/** Only an owner may hand the organization to someone else. */
export function canTransferOwnership(actorRole: string): boolean {
    return rankOf(actorRole) >= ORGANIZATION_ROLE_RANK.owner
}

/**
 * Never leave an organization without an owner (`SEC-081` for one tenant).
 *
 * Applied to every removal, role change, leave and transfer. A platform
 * administrator does NOT bypass this: an administrator without a membership may
 * manage members, but may never strand a tenant.
 */
export function assertLastOwnerRemains(
    ownerCount: number,
    targetIsOwner: boolean
): OrganizationForbidden | null {
    if (!targetIsOwner || ownerCount > 1) return null
    return new OrganizationForbidden({
        reason: 'the last owner cannot be removed, demoted or leave; transfer ownership first',
    })
}

/** The slug a name generates: lowercase, hyphenated, bounded to the contract's 2..48. */
export function slugifyOrganizationName(name: string): string {
    const base = name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
        .replace(/-+$/g, '')
    return base.length >= 2 ? base : 'organization'
}

/** Validate an operator-supplied slug, returning the normalized form or null. */
export function normalizeOrganizationSlug(raw: string): string | null {
    const slug = raw.trim().toLowerCase()
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) &&
        slug.length >= 2 &&
        slug.length <= 48
        ? slug
        : null
}

/** A name's shape is a domain rule, not only the contract's schema. */
export function assertOrganizationName(
    name: string
): OrganizationInvalid | null {
    const trimmed = name.trim()
    if (trimmed.length < 1 || trimmed.length > 80) {
        return new OrganizationInvalid({
            reason: 'an organization name must be between 1 and 80 characters',
        })
    }
    return null
}
