import { ancestorChain, groupById, groupOfNode, servicesBelow } from './path'
import { treeId } from './state'
import { ENV_KINDS, type EnvKind, type TreeState } from './types'

/**
 * Access on the tree, per group.
 *
 * A GRANT gives one person or team one role on one group. By default it reaches everything below
 * the group (the group, its groups and its services), the same way a setting cascades; it can be
 * limited to this group only, and to some environment kinds. Effective access for a node is the
 * UNION of every grant that reaches it: grants only ever add, so nothing here can take access away
 * (the only "deny" is not having a grant).
 *
 * "This group only" covers the group itself and the services placed directly in it, not the groups
 * below. Pure data and functions; nothing in this file reads the network or the browser. Preview:
 * the platform does not store group grants yet (see `access-store.ts`).
 */

// ── types ────────────────────────────────────────────────────────────────────

export interface GrantSubject {
    kind: 'user' | 'team'
    id: string
    /** What the person reads: a name. */
    label: string
    /** The email of a person; for a team, left out. */
    detail?: string
}

export interface GroupGrant {
    id: string
    groupId: string
    subject: GrantSubject
    roleId: string
    /** `true` reaches everything below the group; `false` the group and the services directly in it. */
    applyToSubtree: boolean
    /** Environment kinds the permissions are limited to; null means every environment kind. */
    envKinds: EnvKind[] | null
    createdAt: string
}

/** The part of an identity role this model needs. `scope` is absent when the list does not say. */
export interface AccessRole {
    id: string
    name: string
    label: string
    rank: number
    scope?: string
    permissions: readonly string[]
}

/** What a person fills in to give access. */
export interface GrantDraft {
    groupId: string
    subject: GrantSubject
    roleId: string
    applyToSubtree: boolean
    envKinds: EnvKind[] | null
}

export interface ProvenGrant {
    grant: GroupGrant
    /** The group the grant was set on. */
    fromGroupId: string
    /** `true` when it was set on a group above the node's own group. */
    inherited: boolean
}

export interface PermissionSource {
    grant: ProvenGrant
    roleLabel: string
    /** The grant's own limit: null for every environment kind. */
    envKinds: EnvKind[] | null
}

export interface EffectivePermission {
    permission: string
    /** The part before the colon: `service` for `service:deploy`. */
    resource: string
    sources: PermissionSource[]
    /** Where the permission works: null when some source is unlimited, else the union of the limits. */
    envKinds: EnvKind[] | null
}

export interface EffectiveAccess {
    permissions: EffectivePermission[]
    /** Every grant that reaches the node for this subject, nearest group first. */
    grants: ProvenGrant[]
}

export const ENV_KIND_LABEL: Readonly<Record<EnvKind, string>> = {
    production: 'Production',
    staging: 'Staging',
    development: 'Development',
    custom: 'Custom',
}

// ── environment kinds ────────────────────────────────────────────────────────

/**
 * One canonical form: in declaration order, no repeats, and all four kinds is the same as "every
 * environment kind" (null). An empty list stays empty so a form can refuse it.
 */
export function normalizeEnvKinds(
    kinds: readonly EnvKind[] | null
): EnvKind[] | null {
    if (kinds === null) return null
    const picked = ENV_KINDS.filter((kind) => kinds.includes(kind))
    return picked.length === ENV_KINDS.length ? null : picked
}

function unionEnvKinds(all: readonly (EnvKind[] | null)[]): EnvKind[] | null {
    if (all.some((entry) => entry === null)) return null
    const seen = new Set<EnvKind>()
    for (const entry of all) for (const kind of entry ?? []) seen.add(kind)
    return normalizeEnvKinds([...seen])
}

/** "All environments" or "Staging, Development". */
export function describeEnvKinds(kinds: readonly EnvKind[] | null): string {
    return kinds === null
        ? 'All environments'
        : kinds.map((kind) => ENV_KIND_LABEL[kind]).join(', ')
}

// ── roles ────────────────────────────────────────────────────────────────────

/**
 * Whether a role can be given on a group. Platform and node roles describe the machine or the
 * whole install, and an environment role is what "Only in" is for; the rest (project and service
 * roles, and a future `group` scope) are offered. A role whose scope is not stated is offered.
 */
export function roleOfferedForGroup(role: AccessRole): boolean {
    return (
        role.scope === undefined ||
        role.scope === 'group' ||
        role.scope === 'project' ||
        role.scope === 'service'
    )
}

export function offeredRoles(roles: readonly AccessRole[]): AccessRole[] {
    return roles
        .filter(roleOfferedForGroup)
        .sort((a, b) => b.rank - a.rank || a.label.localeCompare(b.label))
}

export function isOwnerRole(role: AccessRole | undefined): boolean {
    return role?.name === 'owner'
}

export function roleById(
    roles: readonly AccessRole[],
    id: string
): AccessRole | undefined {
    return roles.find((entry) => entry.id === id)
}

export function permissionResource(permission: string): string {
    const at = permission.indexOf(':')
    return at <= 0 ? permission : permission.slice(0, at)
}

/** Permissions grouped by resource, both lists sorted. */
export function permissionsByResource(
    permissions: readonly string[]
): { resource: string; permissions: string[] }[] {
    const map = new Map<string, string[]>()
    for (const permission of [...permissions].sort()) {
        const resource = permissionResource(permission)
        map.set(resource, [...(map.get(resource) ?? []), permission])
    }
    return [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([resource, list]) => ({ resource, permissions: list }))
}

// ── which grants reach a node ────────────────────────────────────────────────

function reaches(
    grant: GroupGrant,
    state: TreeState,
    ownGroupId: string
): boolean {
    if (grant.groupId === ownGroupId) return true
    if (!grant.applyToSubtree) return false
    return ancestorChain(state, ownGroupId).some(
        (group) => group.id === grant.groupId
    )
}

/**
 * The grants that reach a group or a service, nearest group first (set here, then the parent, and
 * so on up), oldest first within a group. A grant on an ancestor reaches only when its subtree
 * flag is on; a grant on the node's own group always does.
 */
export function grantsFor(
    grants: readonly GroupGrant[],
    state: TreeState,
    nodeId: string
): ProvenGrant[] {
    const own = groupOfNode(state, nodeId)
    if (own === null) return []
    const chain = ancestorChain(state, own)
    const depth = (groupId: string) =>
        chain.findIndex((group) => group.id === groupId)
    return grants
        .filter((grant) => reaches(grant, state, own))
        .sort(
            (a, b) =>
                depth(b.groupId) - depth(a.groupId) ||
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id)
        )
        .map((grant) => ({
            grant,
            fromGroupId: grant.groupId,
            inherited: grant.groupId !== own,
        }))
}

function subjectIdsOf(
    subjectIds: string | readonly string[]
): readonly string[] {
    return typeof subjectIds === 'string' ? [subjectIds] : subjectIds
}

/**
 * What a person can do at a node. Pass the person's id, plus the ids of the teams they belong to,
 * to include what those teams were given. Each permission lists every grant that gives it, and the
 * environment kinds it works in.
 */
export function effectiveAccess(
    grants: readonly GroupGrant[],
    roles: readonly AccessRole[],
    state: TreeState,
    nodeId: string,
    subjectIds: string | readonly string[]
): EffectiveAccess {
    const wanted = subjectIdsOf(subjectIds)
    const reaching = grantsFor(grants, state, nodeId).filter((entry) =>
        wanted.includes(entry.grant.subject.id)
    )
    const byPermission = new Map<string, PermissionSource[]>()
    for (const entry of reaching) {
        const role = roleById(roles, entry.grant.roleId)
        if (role === undefined) continue
        for (const permission of role.permissions) {
            byPermission.set(permission, [
                ...(byPermission.get(permission) ?? []),
                {
                    grant: entry,
                    roleLabel: role.label,
                    envKinds: entry.grant.envKinds,
                },
            ])
        }
    }
    const permissions = [...byPermission.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([permission, sources]) => ({
            permission,
            resource: permissionResource(permission),
            sources,
            envKinds: unionEnvKinds(sources.map((source) => source.envKinds)),
        }))
    return { permissions, grants: reaching }
}

/** The grants that give one permission at a node, nearest group first. Empty when it is not given. */
export function explainPermission(
    grants: readonly GroupGrant[],
    roles: readonly AccessRole[],
    state: TreeState,
    nodeId: string,
    subjectIds: string | readonly string[],
    permission: string
): PermissionSource[] {
    return (
        effectiveAccess(
            grants,
            roles,
            state,
            nodeId,
            subjectIds
        ).permissions.find((entry) => entry.permission === permission)
            ?.sources ?? []
    )
}

/** Everyone with at least one grant that reaches the node, as one entry per subject. */
export function subjectsWithAccess(
    grants: readonly GroupGrant[],
    state: TreeState,
    nodeId: string
): GrantSubject[] {
    const seen = new Map<string, GrantSubject>()
    for (const entry of grantsFor(grants, state, nodeId)) {
        const key = `${entry.grant.subject.kind}:${entry.grant.subject.id}`
        if (!seen.has(key)) seen.set(key, entry.grant.subject)
    }
    return [...seen.values()]
}

/** What a grant would reach: how many permissions its role holds and how many services it covers. */
export function grantReach(
    state: TreeState,
    roles: readonly AccessRole[],
    draft: Pick<GrantDraft, 'groupId' | 'roleId' | 'applyToSubtree'>
): { permissions: number; services: number } {
    const role = roleById(roles, draft.roleId)
    const services = draft.applyToSubtree
        ? servicesBelow(state, draft.groupId)
        : state.services.filter((entry) => entry.groupId === draft.groupId)
    return {
        permissions: role === undefined ? 0 : new Set(role.permissions).size,
        services: services.length,
    }
}

// ── problems ─────────────────────────────────────────────────────────────────

/** A top-level group is a company root or a project: the groups directly under it. */
export function isTopLevelGroup(state: TreeState, groupId: string): boolean {
    const group = groupById(state, groupId)
    if (group === undefined) return false
    if (group.parentId === null) return true
    return groupById(state, group.parentId)?.parentId === null
}

function sameSubject(a: GrantSubject, b: GrantSubject): boolean {
    return a.kind === b.kind && a.id === b.id
}

/**
 * Why a grant cannot be given, or null. Whether the person giving it holds a higher role is NOT
 * checked here: that is the platform's call and it needs to know who is acting.
 */
export function grantProblem(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    draft: GrantDraft,
    ignoreId?: string
): string | null {
    if (groupById(state, draft.groupId) === undefined) return 'Choose a group.'
    if (draft.subject.id === '') return 'Choose a person or a team.'
    const role = roleById(roles, draft.roleId)
    if (role === undefined) return 'Choose a role.'
    if (!roleOfferedForGroup(role))
        return `${role.label} cannot be given on a group.`
    if (draft.envKinds !== null && draft.envKinds.length === 0)
        return 'Choose at least one kind of environment, or all environments.'
    const clash = grants.some(
        (entry) =>
            entry.id !== ignoreId &&
            entry.groupId === draft.groupId &&
            entry.roleId === draft.roleId &&
            sameSubject(entry.subject, draft.subject)
    )
    if (clash)
        return `${draft.subject.label} already has this role in this group.`
    return null
}

/**
 * Grants that count as an owner here: the owner role, in every environment, reaching the group
 * itself. A grant inherited from a group above with its subtree flag on leaves the group with an
 * owner, so removing the local one does not lock everyone out.
 */
function ownerGrantsAt(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    groupId: string
): GroupGrant[] {
    return grants.filter(
        (entry) =>
            entry.envKinds === null &&
            isOwnerRole(roleById(roles, entry.roleId)) &&
            reaches(entry, state, groupId)
    )
}

/** Why a grant cannot be removed, or null. A top-level group always keeps one owner. */
export function removeGrantProblem(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    grantId: string
): string | null {
    const grant = grants.find((entry) => entry.id === grantId)
    if (grant === undefined) return 'This grant no longer exists.'
    const owners = ownerGrantsAt(grants, state, roles, grant.groupId)
    if (
        isTopLevelGroup(state, grant.groupId) &&
        owners.length === 1 &&
        owners[0]?.id === grantId
    )
        return 'This is the last owner of the group. Give the owner role to someone else first.'
    return null
}

export interface GrantPatch {
    roleId?: string
    applyToSubtree?: boolean
    envKinds?: EnvKind[] | null
}

function merged(grant: GroupGrant, patch: GrantPatch): GroupGrant {
    return {
        ...grant,
        roleId: patch.roleId ?? grant.roleId,
        applyToSubtree: patch.applyToSubtree ?? grant.applyToSubtree,
        envKinds:
            patch.envKinds === undefined
                ? grant.envKinds
                : normalizeEnvKinds(patch.envKinds),
    }
}

/** Why a change is refused, or null: the same rules as giving it, and the last owner keeps the role. */
export function changeGrantProblem(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    grantId: string,
    patch: GrantPatch
): string | null {
    const grant = grants.find((entry) => entry.id === grantId)
    if (grant === undefined) return 'This grant no longer exists.'
    const next = merged(grant, patch)
    const problem = grantProblem(grants, state, roles, next, grantId)
    if (problem !== null) return problem
    const stillOwner =
        next.envKinds === null && isOwnerRole(roleById(roles, next.roleId))
    return stillOwner ? null : removeGrantProblem(grants, state, roles, grantId)
}

// ── reducers ─────────────────────────────────────────────────────────────────

/** Give access. Returns the same list when it is refused (ask `grantProblem` first to say why). */
export function addGrant(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    draft: GrantDraft,
    now: string = new Date().toISOString()
): GroupGrant[] {
    const clean: GrantDraft = {
        ...draft,
        envKinds: normalizeEnvKinds(draft.envKinds),
    }
    if (grantProblem(grants, state, roles, clean) !== null)
        return grants as GroupGrant[]
    return [...grants, { id: treeId('grant'), createdAt: now, ...clean }]
}

/** Take access away. Returns the same list when it is refused. */
export function removeGrant(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    grantId: string
): GroupGrant[] {
    if (removeGrantProblem(grants, state, roles, grantId) !== null)
        return grants as GroupGrant[]
    return grants.filter((entry) => entry.id !== grantId)
}

/** Change the role, the reach or the environment limit of one grant. Returns the same list when refused. */
export function changeGrant(
    grants: readonly GroupGrant[],
    state: TreeState,
    roles: readonly AccessRole[],
    grantId: string,
    patch: GrantPatch
): GroupGrant[] {
    if (changeGrantProblem(grants, state, roles, grantId, patch) !== null)
        return grants as GroupGrant[]
    return grants.map((entry) =>
        entry.id === grantId ? merged(entry, patch) : entry
    )
}

/** Grants on groups that no longer exist are dropped. */
export function pruneGrants(
    grants: readonly GroupGrant[],
    state: TreeState
): GroupGrant[] {
    return grants.filter(
        (entry) => groupById(state, entry.groupId) !== undefined
    )
}
