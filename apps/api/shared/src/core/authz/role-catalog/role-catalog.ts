import {
    SYSTEM_ROLES_TABLE,
    capabilitiesOfRole,
    effectivePermissions,
    evaluateCondition,
    roleGrants,
    type Condition,
    type Facts,
    type Permission,
    type PermissionViolation,
    type Scope,
    type ScopeKind,
    type ScopedRoleGrant,
} from '@deployer/auth/authz'
import {
    declaredCatalogue,
    type CatalogueAssignment,
    type PermissionCatalogue,
} from '@deployer/auth/permissions'

/**
 * The permission snapshot authorization reads (`SEC-055`).
 *
 * Roles are rows now, but a capability check runs inside a SYNCHRONOUS rule and must not become a database round-trip per
 * check. This keeps one snapshot per process — role name → granted permission strings — refreshed when the catalogue's
 * epoch changes (or the TTL lapses), which bounds staleness instead of removing it silently.
 *
 * Until a snapshot exists (boot, or a spec that never loads one) the CODE table answers, so the fallback is the same
 * declaration the seed was written from. That is why an empty cache is safe: it is never "no permissions", it is
 * "ask the declaration".
 *
 * It lives in `shared` because TWO readers need the same view: the identity service's approval guard, and the oRPC authz
 * gate in every service (`SEC-062`). Each process loads it from the `roles` table it can reach; the code is one.
 */
export type CatalogueRole = {
    readonly name: string
    readonly permissions: readonly string[]
    /** The scope the role was declared for; absent means platform (the legacy shape). */
    readonly scope?: ScopeKind
    readonly resourceId?: string | null
}

type SnapshotRole = {
    readonly permissions: ReadonlySet<string>
    readonly scope?: ScopeKind
    readonly resourceId?: string | null
}

type Snapshot = {
    readonly epoch: number
    readonly roles: ReadonlyMap<string, SnapshotRole>
    readonly assignments: readonly CatalogueAssignment[]
    readonly violations: readonly PermissionViolation[]
}

let snapshot: Snapshot | null = null

/**
 * Replace the snapshot with the catalogue as it is now.
 *
 * The assignments are optional so every existing caller (and the code fallback) keeps working:
 * a process that has not read the assignment rows answers exactly as before, with no custom
 * scoped grant.
 */
export function installRoleSnapshot(
    epoch: number,
    roles: readonly CatalogueRole[],
    assignments: readonly CatalogueAssignment[] = [],
    violations: readonly PermissionViolation[] = []
): void {
    snapshot = {
        epoch,
        roles: new Map(
            roles.map((role) => [
                role.name,
                {
                    permissions: new Set(role.permissions),
                    ...(role.scope === undefined ? {} : { scope: role.scope }),
                    resourceId: role.resourceId ?? null,
                },
            ])
        ),
        assignments,
        violations,
    }
}

/** Forget the snapshot; the code table answers until the next install. Used by tests. */
export function clearRoleSnapshot(): void {
    snapshot = null
}

/** The epoch the current snapshot was loaded at, or `null` when it is the code fallback. */
export function roleSnapshotEpoch(): number | null {
    return snapshot?.epoch ?? null
}

/**
 * The snapshot as the `PermissionStore` port carries it (`AUTHZ-019`): the roles the catalogue last published, with the
 * epoch they were read at. Before the first read — or when the table was empty at boot — the declaration answers.
 */
export function roleCatalogueSnapshot(): PermissionCatalogue {
    if (snapshot === null || snapshot.roles.size === 0) {
        return declaredCatalogue(snapshot?.epoch ?? 0)
    }
    return {
        epoch: snapshot.epoch,
        roles: [...snapshot.roles.entries()].map(([name, role]) => ({
            name,
            permissions: [...role.permissions],
            ...(role.scope === undefined ? {} : { scope: role.scope }),
            resourceId: role.resourceId ?? null,
        })),
        assignments: snapshot.assignments,
        ...(snapshot.violations.length === 0
            ? {}
            : { violations: snapshot.violations }),
    }
}

/**
 * Which role NAMES grant a permission.
 *
 * Used to answer "how many people can approve": the snapshot lists the roles, and the caller counts accounts holding
 * them. The code table answers the same question when no snapshot exists.
 */
export function roleNamesWithPermission(permission: Permission): string[] {
    if (snapshot === null || snapshot.roles.size === 0) {
        return Object.values(SYSTEM_ROLES_TABLE)
            .filter((role) => role.permissions.includes(permission))
            .map((role) => role.name)
    }
    return [...snapshot.roles.entries()]
        .filter(([, role]) => role.permissions.has(permission))
        .map(([name]) => name)
}

/**
 * Whether a role grants a permission.
 *
 * A role the catalogue does not list grants NOTHING — including one that was deleted while its holders still carry the
 * name, which is the fail-closed direction and the reason deleting a held role is refused.
 */
export function roleHasPermission(
    role: string | null | undefined,
    permission: Permission
): boolean {
    // An installed-but-EMPTY snapshot means the table had no rows when it was read — boot before the seed. That is "not
    // ready", not "every role grants nothing": falling back keeps sign-in working while the catalogue arrives. A snapshot
    // with rows is authoritative, and a role it does not list grants nothing (fail closed).
    if (snapshot === null || snapshot.roles.size === 0)
        return roleGrants(role ?? '', permission)
    return snapshot.roles.get(role ?? '')?.permissions.has(permission) ?? false
}

/**
 * Every permission a role grants, read the same way `roleHasPermission` answers one: the snapshot when the catalogue is
 * loaded, the code table before that.
 *
 * The gate needs the SET rather than one answer (`PermissionStore.capabilities`), and it must not disagree with the
 * boolean helper — a role that passes one and fails the other is the kind of split-brain an enforcement flip turns into
 * a lockout.
 */
export function permissionsOfRole(
    role: string | null | undefined
): readonly Permission[] {
    if (snapshot === null || snapshot.roles.size === 0)
        return capabilitiesOfRole(role ?? '')
    return [
        ...(snapshot.roles.get(role ?? '')?.permissions ?? []),
    ] as readonly Permission[]
}

/**
 * The custom grants that apply to one actor at one scope, expanded through the role catalogue.
 *
 * The assignments are read from the SAME snapshot as the roles, so a grant and the role it
 * names cannot disagree about what the role holds. A role the snapshot does not list contributes
 * nothing (a deleted role fails closed), and a deny is carried explicitly so the merge can
 * subtract it.
 */
export function scopedRoleGrants(
    actorId: string,
    facts?: Partial<Pick<Facts, 'ownerId' | 'environmentKind' | 'ip' | 'now'>>
): readonly ScopedRoleGrant[] {
    const current = snapshot
    if (current === null) return []
    const resolvedFacts: Facts = {
        actorId,
        ownerId: facts?.ownerId ?? null,
        environmentKind: facts?.environmentKind ?? null,
        ...(facts?.ip === undefined ? {} : { ip: facts.ip }),
        now: facts?.now ?? Date.now(),
    }
    return current.assignments
        .filter(
            (assignment) =>
                assignment.subjectType === 'user' &&
                assignment.subjectId === actorId
        )
        .flatMap((assignment) => {
            const role = current.roles.get(assignment.role)
            if (role === undefined) return []
            if (
                !conditionApplies(
                    assignment.condition,
                    assignment.effect,
                    resolvedFacts
                )
            )
                return []
            const roleScope =
                role.scope === undefined
                    ? undefined
                    : role.scope === 'platform'
                      ? ('global' as const)
                      : role.scope === 'service'
                        ? undefined
                        : role.scope
            return [
                {
                    id: assignment.id,
                    role: assignment.role,
                    ...(roleScope === undefined ? {} : { roleScope }),
                    scope: assignment.scope,
                    effect: assignment.effect,
                    permissions: [...role.permissions],
                },
            ]
        })
}

/**
 * A conditioned allow whose condition cannot be evaluated is omitted (fail closed);
 * a deny whose condition evaluates cleanly to "not met" does not apply, while a
 * deny with an unknown/unevaluable condition stays a fail-closed deny.
 */
function conditionApplies(
    condition: Condition | undefined,
    effect: 'allow' | 'deny',
    facts: Facts
): boolean {
    if (condition === undefined) return true
    // The synchronous gate has no environment fact: a legacy notEnvironment
    // condition cannot prove the environment is outside the list, so it fails
    // closed rather than optimistically allowing.
    if (
        'notEnvironment' in condition &&
        (facts.environmentKind === undefined || facts.environmentKind === null)
    )
        return false
    const verdict = evaluateCondition(condition, facts)
    if (verdict.ok) return true
    if (effect === 'allow') return false
    return verdict.refusal !== 'condition-not-met'
}

/**
 * The least-privilege merge at one scope: built-in capabilities the caller resolved, plus the
 * custom assignments that apply here, intersected with what the scope may hold.
 */
export function effectivePermissionsAtScope(
    actorId: string,
    scope: Scope,
    builtIn: readonly Permission[] = [],
    facts?: Partial<Pick<Facts, 'ownerId' | 'environmentKind' | 'ip' | 'now'>>
) {
    return effectivePermissions({
        requested: scope,
        builtIn,
        grants: scopedRoleGrants(actorId, facts),
    })
}

/**
 * Whether the catalogue knows a role name.
 *
 * Answering "is this a role" from the snapshot rather than a hardcoded list is what lets a CUSTOM role be filtered on,
 * assigned, or counted without a code change. Before the snapshot loads, the declaration answers — the same fallback
 * every other helper here uses.
 */
export function roleExists(role: string): boolean {
    if (snapshot === null || snapshot.roles.size === 0) {
        return Object.hasOwn(SYSTEM_ROLES_TABLE, role)
    }
    return snapshot.roles.has(role)
}
