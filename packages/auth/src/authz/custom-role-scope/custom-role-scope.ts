import {
    PERMISSIONS,
    isPermission,
    type Permission,
    type ScopeKind,
} from '../definition'

/**
 * The scopes a CUSTOM role may be defined and assigned at (`FEAT-112`).
 *
 * `global` is the platform scope under a product name: it applies everywhere and is stored as
 * `platform` in the catalogue, because that is the vocabulary the gate, the tokens and the
 * seeded roles already use. The other four are resource scopes; a role declared for one is
 * assignable at that kind of resource and nowhere else.
 */
export type RoleScope = 'global' | 'project' | 'group' | 'environment' | 'node'

/** Every scope, weakest (narrowest) last: the order the picker renders. */
export const ROLE_SCOPES: readonly RoleScope[] = [
    'global',
    'project',
    'group',
    'environment',
    'node',
]

export function isRoleScope(value: string): value is RoleScope {
    return (ROLE_SCOPES as readonly string[]).includes(value)
}

/**
 * `platform` and `global` name the same level. The catalogue calls it `platform`; the role
 * editor calls it `global`. Normalising in one place keeps the two from disagreeing in a
 * permission check.
 */
export function normalizeRoleScope(
    value: string | null | undefined
): RoleScope | null {
    if (value === null || value === undefined) return null
    if (value === 'platform') return 'global'
    return isRoleScope(value) ? value : null
}

/** The stored scope kind for a product scope. */
export function scopeKindOfRoleScope(scope: RoleScope): ScopeKind {
    return scope === 'global' ? 'platform' : scope
}

/** The product scope for a stored scope kind. */
export function roleScopeOfKind(
    kind: string | null | undefined
): RoleScope | null {
    return normalizeRoleScope(kind)
}

/**
 * The capabilities a resource scope can meaningfully hold.
 *
 * This is the LEAST-PRIVILEGE intersection (`FEAT-112`): a project (or group) assignment can
 * never grant `user:delete`, an environment assignment can never administer the project, and a
 * node assignment can never reveal a platform secret. A group holds the same resource set as a
 * project while the two models run side by side. The check runs twice on purpose — when a role is
 * written (so the editor refuses what it cannot assign) and when capabilities are resolved (so a
 * row that predates a rule change still cannot widen).
 */
const PROJECT_RESOURCES: ReadonlySet<string> = new Set([
    'project',
    'member',
    'env.var',
    'secret',
    'domain',
    'dns.record',
    'template',
    'webhook',
    'service',
    'service.ingress',
    'deployment',
    'container',
])

const ENVIRONMENT_PERMISSIONS: ReadonlySet<string> = new Set([
    'project:read',
    'member:read',
    'env.var:read',
    'env.var:write',
    'secret:reveal',
    'service:read',
    'service:create',
    'service:update',
    'service:deploy',
    'service:delete',
    'service:settings:manage',
    'service.ingress:read',
    'service.ingress:write',
    'deployment:read',
    'deployment:create',
    'deployment:cancel',
    'deployment:rollback',
    'deployment:logs:read',
    'container:read',
    'container:write',
    'container:exec',
    'container:files:write',
])

const NODE_PERMISSIONS: ReadonlySet<string> = new Set([
    'node:read',
    'node:operate',
    'node:revoke',
    'cluster:read',
    'cluster:operate',
    'cluster:join-token:reveal',
    'registry:read',
    'registry:write',
    'mesh:read',
    'mesh:operate',
])

/** Whether a permission can be granted by a role declared at `scope`. */
export function isPermissionAllowedAtScope(
    permission: string,
    scope: RoleScope
): boolean {
    if (scope === 'global') return true
    if (!isPermission(permission)) return false
    if (scope === 'project' || scope === 'group') {
        const separator = permission.indexOf(':')
        const resource =
            separator < 0 ? permission : permission.slice(0, separator)
        return PROJECT_RESOURCES.has(resource)
    }
    return scope === 'environment'
        ? ENVIRONMENT_PERMISSIONS.has(permission)
        : NODE_PERMISSIONS.has(permission)
}

/** Every permission of `permissions` that the scope may hold, in declaration order. */
export function permissionsAllowedAtScope(
    permissions: readonly string[],
    scope: RoleScope
): Permission[] {
    const declared = new Set(permissions)
    return (Object.keys(PERMISSIONS) as Permission[]).filter(
        (permission) =>
            declared.has(permission) &&
            isPermissionAllowedAtScope(permission, scope)
    )
}

/** The permissions a scope refuses, as the editor names them. */
export function permissionsRefusedAtScope(
    permissions: readonly string[],
    scope: RoleScope
): Permission[] {
    if (scope === 'global') return []
    return (Object.keys(PERMISSIONS) as Permission[]).filter(
        (permission) =>
            permissions.includes(permission) &&
            !isPermissionAllowedAtScope(permission, scope)
    )
}

/** A scope reference, as the resolver and the grant rows carry it. */
export interface AssignmentScope {
    readonly kind: ScopeKind
    readonly id?: string
}

/**
 * Whether an assignment at `assigned` contributes at `requested`.
 *
 * A global assignment applies everywhere; every other assignment applies to its own kind and
 * id. Ancestry between kinds (`environment -> project`) is the lineage walk's job in
 * `@deployer/nest-effect`; this predicate must not guess a parent it was not given.
 */
export function assignmentScopeApplies(
    assigned: AssignmentScope,
    requested: AssignmentScope
): boolean {
    if (assigned.kind === 'platform') return true
    if (requested.kind === 'platform') return false
    if (assigned.kind !== requested.kind) return false
    return assigned.id === undefined || assigned.id === requested.id
}

/** One custom grant, already expanded to the role's permissions. */
export interface ScopedRoleGrant {
    readonly id?: string
    readonly role: string
    /** The scope the role was declared for; defaults to the assignment's scope. */
    readonly roleScope?: RoleScope | null
    readonly scope: AssignmentScope
    readonly effect: 'allow' | 'deny'
    readonly permissions: readonly string[]
}

export interface EffectivePermissions {
    /** Built-in grants that already apply at the requested scope (the caller resolves those). */
    readonly builtIn: readonly Permission[]
    /** The custom permissions that applied, after the scope intersection. */
    readonly custom: readonly Permission[]
    /** `builtIn ∪ custom`, with denies removed. */
    readonly permissions: readonly Permission[]
    /** Explicit denies that removed a permission. */
    readonly denied: readonly Permission[]
    /** Which role/scope pairs contributed, for the explain output. */
    readonly sources: readonly string[]
}

/**
 * Merge built-in and custom grants at one scope (`FEAT-112`).
 *
 * Every custom grant is INTERSECTED with what its declared scope can hold before it is merged,
 * then denies subtract. That is the least-privilege rule: a row saying "this project role grants
 * `user:delete`" cannot become a platform capability just because a check ran at a project.
 */
export function effectivePermissions(input: {
    readonly requested: AssignmentScope
    readonly builtIn?: readonly string[]
    readonly grants: readonly ScopedRoleGrant[]
}): EffectivePermissions {
    const { requested, builtIn = [], grants } = input
    const targetScope = normalizeRoleScope(requested.kind)
    const allowed = new Set<string>()
    const custom = new Set<string>()
    const denied = new Set<string>()
    const sources = new Set<string>()

    for (const grant of grants) {
        if (!assignmentScopeApplies(grant.scope, requested)) continue
        const roleScope =
            grant.roleScope ??
            targetScope ??
            normalizeRoleScope(grant.scope.kind)
        // A global role is checked against the scope it is being used at: its platform
        // permissions do not become project permissions merely by being global.
        const intersectionScope =
            targetScope !== null && targetScope !== 'global'
                ? targetScope
                : roleScope
        const contribution =
            intersectionScope === null
                ? []
                : permissionsAllowedAtScope(
                      grant.permissions,
                      intersectionScope
                  )
        if (contribution.length === 0 && grant.effect === 'deny') continue
        const target = grant.effect === 'deny' ? denied : custom
        for (const permission of contribution) {
            if (grant.effect === 'deny') {
                target.add(permission)
            } else {
                target.add(permission)
                allowed.add(permission)
            }
        }
        if (contribution.length > 0) {
            const scope =
                grant.scope.kind === 'platform'
                    ? 'global'
                    : `${grant.scope.kind}${grant.scope.id === undefined ? '' : `:${grant.scope.id}`}`
            sources.add(`${grant.role}@${scope}`)
        }
    }

    const builtInSet = new Set(
        builtIn.filter((permission): permission is Permission =>
            isPermission(permission)
        )
    )
    const customPermissions = [...allowed].filter(
        (permission) => !denied.has(permission)
    ) as Permission[]
    const permissions = [
        ...new Set([
            ...[...builtInSet].filter((permission) => !denied.has(permission)),
            ...customPermissions,
        ]),
    ]
    return {
        builtIn: [...builtInSet],
        custom: customPermissions,
        permissions,
        denied: [...denied] as Permission[],
        sources: [...sources].sort(),
    }
}
