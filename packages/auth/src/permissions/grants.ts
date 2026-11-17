import { isPermission, platformRoleRank } from '../authz'

import type { Scope } from '../authz'
import type { GrantEffect, GrantTarget } from './evaluate'

/**
 * The no-escalation rule every grant path shares (`SEC-054`, design §3.7/§6.7).
 *
 * One predicate caps role assignment, invites, custom roles and tokens: **the permissions handed out must already be
 * the grantor's at that scope**. Rank is a second, independent cap: a grant names a role, and that role must sit strictly
 * below the grantor's, so "may assign roles" never becomes "may assign my own or a stronger one".
 *
 * Pure on purpose: the four writers (grants, invites, roles, tokens) call the same function, and a property test can
 * enumerate the space without a database (`SEC-093`).
 */
export type GrantSource = 'assign' | 'invite' | 'token' | 'recovery'

/** The role whose grant is the break-glass path's, never an invitation's. */
export const RESERVED_ROLES: ReadonlySet<string> = new Set(['superAdmin'])

export interface GrantRequest {
    readonly effect: GrantEffect
    readonly target: GrantTarget
    /** What the target expands to; the caller resolves roles through the role table. */
    readonly permissions: readonly string[]
    readonly scope: Scope
    readonly source?: GrantSource
    /** A project-owner grant: only an existing owner (or the recovery path) may hand it out. */
    readonly owner?: boolean
    /** The target role's rank, read from the role table. Defaults to the platform rank of the role's name. */
    readonly rank?: number
}

export interface GrantorFacts {
    readonly permissions: readonly string[]
    readonly rank: number
    readonly role?: string | null
    /** Whether the grantor is a project owner in the grant's scope. */
    readonly ownerOf?: boolean
}

export type GrantRefusalCode =
    | 'unknown-permission'
    | 'not-held'
    | 'outranks'
    | 'reserved-role'
    | 'owner-only'
    | 'last-owner'

export interface GrantRefusal {
    readonly code: GrantRefusalCode
    readonly message: string
}

const refuse = (code: GrantRefusalCode, message: string): GrantRefusal => ({
    code,
    message,
})

/**
 * Why this grant may not be made, or `null` when it may.
 *
 * Order is the order the message should name: an undeclared permission first (it is a bug, not a policy refusal), then
 * the capability cap, then rank, then the owner/reserved reservations.
 */
export function assertGrantable(input: {
    readonly grantor: GrantorFacts
    readonly request: GrantRequest
}): GrantRefusal | null {
    const { grantor, request } = input

    // The recovery CLI is the documented exception (`SEC-081`): it exists to restore access when nobody holds it.
    if (request.source === 'recovery') return null

    const unknown = request.permissions.filter(
        (permission) => !isPermission(permission)
    )
    if (unknown.length > 0) {
        return refuse(
            'unknown-permission',
            `"${String(unknown[0])}" is not a permission this platform declares`
        )
    }

    // `perms(new) ⊆ perms(grantor)`: the single rule that makes every other grant path safe.
    const held = new Set(grantor.permissions)
    const missing = request.permissions.filter(
        (permission) => !held.has(permission)
    )
    if (missing.length > 0) {
        return refuse(
            'not-held',
            `you cannot grant "${String(missing[0])}": you do not hold it`
        )
    }

    if (request.target.kind === 'role') {
        const role = request.target.role
        const rank = request.rank ?? platformRoleRank(role)
        const reserved = RESERVED_ROLES.has(role)

        // The root role is only grantable by the root role, and NEVER through an invitation (`SEC-054`).
        if (reserved) {
            if (request.source === 'invite') {
                return refuse(
                    'reserved-role',
                    `${role} is never grantable through an invitation`
                )
            }
            if (grantor.role !== role) {
                return refuse(
                    'reserved-role',
                    `only an existing ${role} may grant the ${role} role`
                )
            }
        }

        // Strictly lower, except that the one role which may hand out the reserved role may also hand out its own.
        if (rank >= grantor.rank && !(reserved && grantor.role === role)) {
            return refuse(
                'outranks',
                'you may only grant a role that ranks strictly below your own'
            )
        }
    }

    if (
        request.owner === true &&
        grantor.role !== 'superAdmin' &&
        grantor.ownerOf !== true
    ) {
        return refuse(
            'owner-only',
            'only an existing owner of this scope may grant ownership'
        )
    }

    return null
}

/**
 * The removal half of the same rule: at least one active subject must keep the authority to grant roles (`SEC-081`).
 *
 * The caller counts the owners the change would leave; zero is a lockout, not a policy preference.
 */
export function assertOwnerRemains(
    activeOwnersAfter: number
): GrantRefusal | null {
    return activeOwnersAfter > 0
        ? null
        : refuse(
              'last-owner',
              'the last active owner cannot lose the authority to grant roles'
          )
}
