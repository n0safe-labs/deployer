import type {
    OrganizationEffectiveAccess,
    OrganizationEffectiveAccessSource,
    OrganizationPermission,
    OrganizationRole,
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
} from '@deployer/identity-contracts'

import { OrganizationInvalid } from './organization.errors'
import { isOrganizationRole, rankOf } from './organization.rules'

export type {
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
}

/**
 * The org role capability vocabulary. The authz service remains the authority;
 * this map is what the effective-access answer uses to explain a resolved role
 * and what both the BFF and the dashboard display beside it.
 */
export const ORGANIZATION_ROLE_PERMISSIONS: Readonly<
    Record<OrganizationRole, readonly OrganizationPermission[]>
> = {
    owner: [
        'organization:read',
        'organization:update',
        'organization:delete',
        'organization:members:manage',
        'organization:invitations:manage',
        'organization:role-bindings:manage',
        'organization:ownership:transfer',
        'project:read',
        'project:write',
    ],
    admin: [
        'organization:read',
        'organization:update',
        'organization:members:manage',
        'organization:invitations:manage',
        'organization:role-bindings:manage',
        'project:read',
        'project:write',
    ],
    member: ['organization:read', 'project:read', 'project:write'],
    viewer: ['organization:read', 'project:read'],
}

export function permissionsOfOrganizationRole(
    role: string | null | undefined
): OrganizationPermission[] {
    const normalized = role ?? ''
    return isOrganizationRole(normalized)
        ? [...ORGANIZATION_ROLE_PERMISSIONS[normalized]]
        : []
}

export function isOrganizationRoleBindingSubjectType(
    value: string
): value is OrganizationRoleBindingSubjectType {
    return value === 'user' || value === 'group' || value === 'service'
}

export function isOrganizationRoleBindingScopeType(
    value: string
): value is OrganizationRoleBindingScopeType {
    return (
        value === 'organization' ||
        value === 'project' ||
        value === 'environment' ||
        value === 'service'
    )
}

/**
 * A binding must be coherent: organization scope has no scope id, every narrower
 * scope has a non-empty one. Mirrors the contract refine and the SQL check.
 */
export function assertRoleBindingScope(
    scopeType: string,
    scopeId: string | null | undefined
): OrganizationInvalid | null {
    if (!isOrganizationRoleBindingScopeType(scopeType)) {
        return new OrganizationInvalid({
            reason: `unknown role binding scope "${scopeType}"`,
        })
    }
    if (scopeType === 'organization') {
        if (scopeId !== null && scopeId !== undefined) {
            return new OrganizationInvalid({
                reason: 'organization-scoped bindings must not name a scope id',
            })
        }
        return null
    }
    if (scopeId === null || scopeId === undefined || scopeId.trim() === '') {
        return new OrganizationInvalid({
            reason: `a ${scopeType}-scoped binding needs a scope id`,
        })
    }
    return null
}

export function assertRoleBindingSubject(
    subjectType: string,
    subjectId: string
): OrganizationInvalid | null {
    if (!isOrganizationRoleBindingSubjectType(subjectType)) {
        return new OrganizationInvalid({
            reason: `unknown role binding subject "${subjectType}"`,
        })
    }
    const trimmed = subjectId.trim()
    if (trimmed.length === 0 || trimmed.length > 256) {
        return new OrganizationInvalid({
            reason: 'a role binding subject id must be between 1 and 256 characters',
        })
    }
    return null
}

export function assertRoleBindingRole(
    role: string
): OrganizationInvalid | null {
    if (!isOrganizationRole(role)) {
        return new OrganizationInvalid({
            reason: `unknown organization role "${role}"`,
        })
    }
    return null
}

/** `admin` and `owner` may list, create and remove role bindings. */
export function canManageRoleBindings(actorRole: string): boolean {
    return rankOf(actorRole) >= 2
}

/**
 * May an actor with `actorRole` grant `targetRole`?
 *
 * The ceiling is the actor's own rank: an owner may grant every role including
 * `owner`, an admin may grant admin/member/viewer (never owner), and a member
 * or viewer may not mutate bindings at all.
 */
export function canGrantRole(actorRole: string, targetRole: string): boolean {
    if (!isOrganizationRole(targetRole)) return false
    if (!canManageRoleBindings(actorRole)) return false
    return rankOf(targetRole) <= rankOf(actorRole)
}

/** Removing a binding is subject to the same ceiling as granting one. */
export function canRemoveRoleBinding(
    actorRole: string,
    bindingRole: string
): boolean {
    if (!isOrganizationRole(bindingRole)) return false
    if (!canManageRoleBindings(actorRole)) return false
    return rankOf(bindingRole) <= rankOf(actorRole)
}

export type ResolvableRoleBinding = {
    readonly id: string
    readonly organizationId: string
    readonly subjectType: OrganizationRoleBindingSubjectType
    readonly subjectId: string
    readonly role: string
    readonly scopeType: OrganizationRoleBindingScopeType
    readonly scopeId: string | null
}

/** The target being evaluated, with the ancestor project resolved for descendants. */
export type EffectiveAccessTarget = {
    readonly scopeType: OrganizationRoleBindingScopeType
    readonly scopeId: string | null
    /** For project targets: its own id. For environment/service: its parent project id. */
    readonly projectId: string | null
}

export type ResolveEffectiveAccessInput = {
    readonly organizationId: string
    readonly subjectId: string
    /** `user` by default; a `service` subject matches service bindings directly and never via groups. */
    readonly subjectType?: OrganizationRoleBindingSubjectType | undefined
    readonly membershipRole: string | null
    readonly bindings: readonly ResolvableRoleBinding[]
    readonly groupIds: readonly string[]
    readonly target: EffectiveAccessTarget
}

/**
 * Whether a binding's scope covers the evaluated target.
 *
 * - `organization` bindings cover every target in the organization.
 * - `project` bindings cover their project and the environment/service
 *   descendants whose resolved parent project is that project.
 * - `environment` and `service` bindings are exact matches only.
 */
export function bindingCoversTarget(
    binding: Pick<ResolvableRoleBinding, 'scopeType' | 'scopeId'>,
    target: EffectiveAccessTarget
): boolean {
    switch (binding.scopeType) {
        case 'organization':
            return binding.scopeId === null
        case 'project':
            if (binding.scopeId === null) return false
            if (target.scopeType === 'project') {
                return target.scopeId === binding.scopeId
            }
            if (
                target.scopeType === 'environment' ||
                target.scopeType === 'service'
            ) {
                return target.projectId === binding.scopeId
            }
            return false
        case 'environment':
            return (
                binding.scopeId !== null &&
                target.scopeType === 'environment' &&
                target.scopeId === binding.scopeId
            )
        case 'service':
            return (
                binding.scopeId !== null &&
                target.scopeType === 'service' &&
                target.scopeId === binding.scopeId
            )
    }
}

/**
 * Pure effective-access resolver.
 *
 * Combines the membership fallback (organization-wide), direct subject
 * bindings, and for users the bindings of their SCIM groups. Every grant that
 * covers the target contributes a source; the highest rank wins, with a stable
 * tie order (membership first, then the bindings in repository order).
 */
export function resolveEffectiveAccess(
    input: ResolveEffectiveAccessInput
): OrganizationEffectiveAccess {
    const subjectType = input.subjectType ?? 'user'
    const groupIds = new Set(input.groupIds)
    const sources: OrganizationEffectiveAccessSource[] = []
    const membershipRole = input.membershipRole ?? ''

    if (isOrganizationRole(membershipRole)) {
        sources.push({
            kind: 'membership',
            bindingId: null,
            subjectType: 'user',
            subjectId: input.subjectId,
            role: membershipRole,
            scopeType: 'organization',
            scopeId: null,
        })
    }

    for (const binding of input.bindings) {
        if (binding.organizationId !== input.organizationId) continue
        if (!isOrganizationRole(binding.role)) continue
        if (!bindingCoversTarget(binding, input.target)) continue

        const matchesDirectly =
            binding.subjectType === subjectType &&
            binding.subjectId === input.subjectId
        const matchesGroup =
            subjectType === 'user' &&
            binding.subjectType === 'group' &&
            groupIds.has(binding.subjectId)
        if (!matchesDirectly && !matchesGroup) continue

        sources.push({
            kind: 'binding',
            bindingId: binding.id,
            subjectType: binding.subjectType,
            subjectId: binding.subjectId,
            role: binding.role,
            scopeType: binding.scopeType,
            scopeId: binding.scopeId,
        })
    }

    sources.sort((left, right) => {
        const rankDelta = rankOf(right.role) - rankOf(left.role)
        if (rankDelta !== 0) return rankDelta
        if (left.kind === right.kind) return 0
        return left.kind === 'membership' ? -1 : 1
    })

    const best = sources[0]
    const role = best?.role ?? null
    return {
        organizationId: input.organizationId,
        subjectId: input.subjectId,
        role,
        roleRank: rankOf(role),
        scopeType: input.target.scopeType,
        scopeId: input.target.scopeId,
        permissions: permissionsOfOrganizationRole(role),
        sources,
    }
}
