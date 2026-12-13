import { isSystemOnly } from './catalog'
import {
    isPermissionAllowedAtScope,
    normalizeRoleScope,
    roleScopeOfKind,
    type RoleScope,
} from './custom-role-scope/custom-role-scope'
import {
    SYSTEM_ROLES,
    SYSTEM_ROLES_TABLE,
    isPermission,
    type Permission,
    type ScopeKind,
} from './definition'

/**
 * Roles beyond the seeded ones: the subset rule, and the content hash a boot upsert compares.
 *
 * There are no ranks here on purpose. "May this actor hand out, or act on, that capability set" is answered by set
 * inclusion — you may grant only what you hold, and you may act on an account only when its permissions are a STRICT
 * subset of yours. A role name never enters the comparison.
 */

/**
 * The scopes a custom role may target.
 *
 * `platform` and `global` are aliases: the catalogue stores `platform`, the role editor says
 * `global`. `service` stays out of the custom model: FEAT-112 asks for project, environment and
 * node scoping, and a service-scoped role without a service picker is a control that cannot work.
 */
export type CustomRoleScope = 'global' | 'platform' | RoleScope

/** Cap on custom roles per scope, so a tenant cannot turn the grants table into a denial-of-service. */
export const CUSTOM_ROLE_LIMIT = 50

export interface CustomRoleDraft {
    readonly name: string
    readonly scope: CustomRoleScope
    readonly permissions: readonly Permission[]
    readonly label?: string
    readonly description?: string
    readonly color?: string
}

export type CustomRoleRefusal =
    | {
          readonly ok: false
          readonly reason: 'system-role-name'
          readonly name: string
      }
    | {
          readonly ok: false
          readonly reason: 'duplicate-role'
          readonly name: string
      }
    | {
          readonly ok: false
          readonly reason: 'unknown-permission'
          readonly permission: string
      }
    | {
          readonly ok: false
          readonly reason: 'system-only'
          readonly permission: Permission
      }
    | {
          readonly ok: false
          readonly reason: 'not-held'
          readonly permission: Permission
      }
    | {
          readonly ok: false
          readonly reason: 'scope-not-allowed'
          readonly scope: CustomRoleScope
          readonly permission: Permission
      }
    | {
          readonly ok: false
          readonly reason: 'unknown-scope'
          readonly scope: string
      }
    | {
          readonly ok: false
          readonly reason: 'role-limit'
          readonly limit: number
      }

/** Permissions in `granted` that `ceiling` does not hold. */
export const extraPermissions = (
    granted: readonly Permission[],
    ceiling: readonly Permission[]
): readonly Permission[] =>
    granted.filter((permission) => !ceiling.includes(permission))

export interface SubsetVerdict {
    /** The permissions the target holds and the caller does not: a non-empty list is an escalation. */
    readonly extra: readonly Permission[]
    /** Both sets hold the same permissions, so neither outranks the other. */
    readonly equal: boolean
    /** `subset` (target is below the caller), `equal`, or `escalation` (target holds something the caller lacks). */
    readonly relation: 'subset' | 'equal' | 'escalation'
}

/** Compare a TARGET's capabilities with the CALLER's, for `.notAbove()`. */
export function subsetVerdict(
    target: readonly Permission[],
    caller: readonly Permission[]
): SubsetVerdict {
    const extra = extraPermissions(target, caller)
    if (extra.length > 0) return { extra, equal: false, relation: 'escalation' }
    const equal = caller.every((permission) => target.includes(permission))
    return { extra, equal, relation: equal ? 'equal' : 'subset' }
}

/**
 * The subset rule: the caller may act on the target only when the target's permissions are strictly below the caller's.
 *
 * Equal sets are refused deliberately — two `admin`s cannot demote each other, which is what stops an accidental
 * mutual lock-out and makes the hierarchy total without a rank table.
 */
export const notAbove = (
    caller: readonly Permission[],
    target: readonly Permission[]
): boolean => subsetVerdict(target, caller).relation === 'subset'

/**
 * Validate a custom role against the creator's own capabilities.
 *
 * `existing` is the role list at the same scope (name + scope) so a duplicate or the cap is refused with data, not a
 * database error. Permissions a system role alone may hold are refused even when the creator happens to hold them: a
 * platform administrator must not be able to mint a second owner role.
 */
export function checkCustomRole(input: {
    readonly draft: CustomRoleDraft
    readonly actorPermissions: readonly Permission[]
    readonly existing?: readonly {
        readonly name: string
        readonly scopeKind: ScopeKind
    }[]
    readonly limit?: number
}): { readonly ok: true; readonly role: CustomRoleDraft } | CustomRoleRefusal {
    const {
        draft,
        actorPermissions,
        existing = [],
        limit = CUSTOM_ROLE_LIMIT,
    } = input

    if (draft.name in SYSTEM_ROLES)
        return { ok: false, reason: 'system-role-name', name: draft.name }

    // `platform` and `global` are the same level; compare the normalised form so a legacy
    // `platform` role cannot be duplicated by a new `global` one.
    const scope = normalizeRoleScope(draft.scope)
    if (scope === null)
        return { ok: false, reason: 'unknown-scope', scope: draft.scope }

    if (
        existing.some(
            (role) =>
                role.name === draft.name &&
                roleScopeOfKind(role.scopeKind) === scope
        )
    )
        return { ok: false, reason: 'duplicate-role', name: draft.name }

    if (
        existing.filter((role) => roleScopeOfKind(role.scopeKind) === scope)
            .length >= limit
    ) {
        return { ok: false, reason: 'role-limit', limit }
    }

    for (const permission of draft.permissions) {
        if (!isPermission(permission))
            return { ok: false, reason: 'unknown-permission', permission }
        if (isSystemOnly(permission))
            return { ok: false, reason: 'system-only', permission }
        if (!isPermissionAllowedAtScope(permission, scope))
            return {
                ok: false,
                reason: 'scope-not-allowed',
                scope: draft.scope,
                permission,
            }
        if (!actorPermissions.includes(permission))
            return { ok: false, reason: 'not-held', permission }
    }

    return { ok: true, role: draft }
}

/** One row of the `authz_roles` seed: a system role, its permissions, and the hash that makes a change visible. */
export interface SystemRoleSeedRow {
    readonly name: string
    readonly kind: 'system'
    readonly scopeKind: ScopeKind
    readonly permissions: readonly Permission[]
    readonly contentHash: string
    readonly label?: string
    readonly description?: string
    readonly color?: string
}

/**
 * FNV-1a over the role's content.
 *
 * Dependency-free on purpose: this module is imported by the web app, so `node:crypto` is not available. It is a change
 * DETECTOR (does the row differ from code?), not a security hash.
 */
export function contentHash(parts: readonly string[]): string {
    let hash = 0x811c9dc5
    for (const part of parts) {
        for (let index = 0; index < part.length; index += 1) {
            hash ^= part.charCodeAt(index)
            hash = Math.imul(hash, 0x01000193)
        }
        // A separator, so ["ab","c"] and ["a","bc"] do not collide.
        hash ^= 0x1f
        hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0).toString(16).padStart(8, '0')
}

/** The hash of one role definition; a boot upsert compares it with the stored `content_hash`. */
export function roleContentHash(role: {
    readonly name: string
    readonly scopeKind: ScopeKind
    readonly permissions: readonly string[]
}): string {
    return contentHash([
        role.name,
        role.scopeKind,
        ...[...role.permissions].sort(),
    ])
}

/**
 * The system roles as seed rows, sorted by name so a run is deterministic.
 *
 * This is the only place the code-owned roles become data: the boot upsert writes these rows, and a changed hash is what
 * tells an operator that a deploy changed the policy.
 */
export function systemRoleSeedRows(): readonly SystemRoleSeedRow[] {
    return Object.values(SYSTEM_ROLES_TABLE)
        .map((role) => ({
            name: role.name,
            kind: 'system' as const,
            scopeKind: role.scope,
            permissions: role.permissions as readonly Permission[],
            contentHash: roleContentHash({
                name: role.name,
                scopeKind: role.scope,
                permissions: role.permissions,
            }),
            ...(role.label === undefined ? {} : { label: role.label }),
            ...(role.description === undefined
                ? {}
                : { description: role.description }),
            ...(role.color === undefined ? {} : { color: role.color }),
        }))
        .sort((left, right) => left.name.localeCompare(right.name))
}
