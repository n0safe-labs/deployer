import { capabilitiesOfRole, type Permission } from '../definition'

/**
 * Effective access on the group tree.
 *
 * Groups form a chain from the group itself to the project root. A grant is held on one group and
 * reaches every group below it, so the answer for one group is the highest role among the grants
 * whose group is in the chain (plus the implicit owner of any group the subject owns). This module
 * is pure: the caller reads the rows and builds the ordered chain; nothing here touches a store.
 *
 * The ladder is monotone — each rank holds everything the rank below holds. Write-side authority
 * is `canAssignGroupRole` (no escalation); the resolver deliberately does not clamp, because a
 * grant written under an earlier policy must still be answered as stored.
 */

/** The group role ladder: each rank holds everything the rank below holds. */
export type GroupRole = 'viewer' | 'developer' | 'maintainer' | 'owner'

/** Every role, lowest to highest: the order a picker renders. */
export const GROUP_ROLE_ORDER: readonly GroupRole[] = [
    'viewer',
    'developer',
    'maintainer',
    'owner',
]

/** The ladder as a number; higher outranks lower. */
export const GROUP_ROLE_RANK: Readonly<Record<GroupRole, number>> = {
    viewer: 0,
    developer: 1,
    maintainer: 2,
    owner: 3,
}

export function isGroupRole(value: string): value is GroupRole {
    return (GROUP_ROLE_ORDER as readonly string[]).includes(value)
}

/** The highest role in `roles`, or `null` when the list is empty. */
export function highestGroupRole(
    roles: readonly GroupRole[]
): GroupRole | null {
    let highest: GroupRole | null = null
    for (const role of roles) {
        if (
            highest === null ||
            GROUP_ROLE_RANK[role] > GROUP_ROLE_RANK[highest]
        ) {
            highest = role
        }
    }
    return highest
}

/**
 * The project role a group role projects onto while both models run.
 *
 * A migrated project keeps its members at the same effective level: the group ladder's `developer`
 * is the project `deployer`, and a group `viewer` is a project `member`.
 */
export function groupRoleToProjectRole(
    role: GroupRole
): 'owner' | 'maintainer' | 'deployer' | 'member' {
    switch (role) {
        case 'owner':
            return 'owner'
        case 'maintainer':
            return 'maintainer'
        case 'developer':
            return 'deployer'
        case 'viewer':
            return 'member'
    }
}

/**
 * The project-role capabilities a group-ladder role maps onto, or `null` when the
 * role is unknown/invalid or yields no catalog permissions. One mapping for explain,
 * live snapshot folding and seeding.
 */
export function groupGrantPermissions(
    role: string
): readonly Permission[] | null {
    if (!isGroupRole(role)) return null
    const permissions = capabilitiesOfRole(groupRoleToProjectRole(role))
    return permissions.length === 0 ? null : permissions
}

export interface GroupGrantChainNode {
    readonly id: string
    readonly parentId: string | null
    readonly projectId: string | null
    readonly organizationId?: string | null
}

export type GroupGrantChainResolution =
    | {
          readonly ok: true
          readonly groupId: string
          readonly chain: readonly GroupGrantChainNode[]
          readonly root: GroupGrantChainNode
          readonly rootGroupId: string
          readonly projectId: string
      }
    | {
          readonly ok: false
          readonly reason:
              | 'missing'
              | 'cycle'
              | 'depth-exceeded'
              | 'unattached'
              | 'project-missing'
              | 'tenant-mismatch'
      }

/**
 * Walk `groups.parent_id` from a grant's group to its project root, failing closed on a
 * missing row, cycle, depth overflow, unattached root or tenant mismatch.
 */
export function resolveGroupGrantChain(input: {
    readonly groupId: string
    readonly lookupGroup: (id: string) => GroupGrantChainNode | null | undefined
    readonly lookupProject?: (
        projectId: string
    ) => { readonly organizationId: string | null } | null | undefined
    readonly maxDepth?: number
}): GroupGrantChainResolution {
    const limit = input.maxDepth ?? 8
    const seen = new Set<string>()
    const chain: GroupGrantChainNode[] = []
    let cursor = input.groupId
    let rootOrganizationId: string | null | undefined

    for (;;) {
        if (seen.has(cursor)) return { ok: false, reason: 'cycle' }
        if (chain.length >= limit)
            return { ok: false, reason: 'depth-exceeded' }
        seen.add(cursor)
        const node = input.lookupGroup(cursor)
        if (node === null || node === undefined)
            return { ok: false, reason: 'missing' }
        if (node.organizationId !== undefined) {
            if (rootOrganizationId === undefined)
                rootOrganizationId = node.organizationId
            else if (
                rootOrganizationId !== null &&
                node.organizationId !== null &&
                rootOrganizationId !== node.organizationId
            )
                return { ok: false, reason: 'tenant-mismatch' }
        }
        chain.push(node)
        if (node.projectId !== null) {
            const rootOrganization = rootOrganizationId ?? null
            if (input.lookupProject !== undefined) {
                const project = input.lookupProject(node.projectId)
                if (project === null || project === undefined)
                    return { ok: false, reason: 'project-missing' }
                if (
                    rootOrganization !== null &&
                    project.organizationId !== null &&
                    project.organizationId !== rootOrganization
                )
                    return { ok: false, reason: 'tenant-mismatch' }
            }
            return {
                ok: true,
                groupId: input.groupId,
                chain,
                root: node,
                rootGroupId: node.id,
                projectId: node.projectId,
            }
        }
        if (node.parentId === null) return { ok: false, reason: 'unattached' }
        cursor = node.parentId
    }
}

/**
 * Whether `actorRole` may hand out `requested`.
 *
 * A grant may never raise its holder: equal and lower ranks are allowed, a higher one is refused,
 * and an actor with no role on the group may assign nothing.
 */
export function canAssignGroupRole(
    actorRole: GroupRole | null,
    requested: GroupRole
): boolean {
    return (
        actorRole !== null &&
        GROUP_ROLE_RANK[requested] <= GROUP_ROLE_RANK[actorRole]
    )
}

/** One grant row, as the group store carries it. */
export interface GroupGrantRecord {
    readonly id: string
    readonly groupId: string
    readonly subjectType: 'user' | 'role'
    readonly subjectId: string
    readonly role: GroupRole
}

/** One node of the chain: the group first, then each ancestor up to the project root. */
export interface GroupChainNode {
    readonly id: string
    readonly ownerId?: string | null
}

/** One reason the subject has access, and where it is held. */
export interface GroupGrantEntry {
    readonly grantId: string
    readonly sourceGroupId: string
    readonly role: GroupRole
    readonly subjectType: 'user' | 'role'
    readonly subjectId: string
    /** True when the grant is held above `groupId` and reaches it through inheritance. */
    readonly inherited: boolean
}

export interface EffectiveGroupAccess {
    /** The highest role among the matching entries, or `null` when nobody has access. */
    readonly role: GroupRole | null
    /** Only the entries that match; nearest first, then strongest first. */
    readonly entries: readonly GroupGrantEntry[]
}

/**
 * Resolve one subject's effective access on `groupId`.
 *
 * A grant counts only when its group is in `chain`, and when its subject is the user or a role the
 * user holds. An owned chain node contributes an implicit `owner` entry, so the account that owns
 * the root group needs no stored owner grant. Grants are additive and inheritance is unconditional
 * for every chain node; `entries` is ordered for the explain view.
 */
export function resolveGroupEffectiveAccess(input: {
    readonly groupId: string
    readonly chain: readonly GroupChainNode[]
    readonly grants: readonly GroupGrantRecord[]
    readonly subject: {
        readonly userId: string
        readonly roleNames?: readonly string[]
    }
}): EffectiveGroupAccess {
    const { groupId, chain, grants, subject } = input
    const roleNames = new Set(subject.roleNames ?? [])
    const positions = new Map<string, number>()
    for (const [index, node] of chain.entries()) {
        if (!positions.has(node.id)) positions.set(node.id, index)
    }

    const entries: GroupGrantEntry[] = []
    for (const node of chain) {
        if (node.ownerId !== subject.userId) continue
        entries.push({
            grantId: `owner:${node.id}`,
            sourceGroupId: node.id,
            role: 'owner',
            subjectType: 'user',
            subjectId: subject.userId,
            inherited: node.id !== groupId,
        })
    }

    for (const grant of grants) {
        if (!positions.has(grant.groupId)) continue
        const matches =
            grant.subjectType === 'user'
                ? grant.subjectId === subject.userId
                : roleNames.has(grant.subjectId)
        if (!matches) continue
        entries.push({
            grantId: grant.id,
            sourceGroupId: grant.groupId,
            role: grant.role,
            subjectType: grant.subjectType,
            subjectId: grant.subjectId,
            inherited: grant.groupId !== groupId,
        })
    }

    entries.sort((left, right) => {
        const distance =
            (positions.get(left.sourceGroupId) ?? 0) -
            (positions.get(right.sourceGroupId) ?? 0)
        if (distance !== 0) return distance
        const rank = GROUP_ROLE_RANK[right.role] - GROUP_ROLE_RANK[left.role]
        if (rank !== 0) return rank
        if (left.grantId === right.grantId) return 0
        return left.grantId < right.grantId ? -1 : 1
    })

    return {
        role: highestGroupRole(entries.map((entry) => entry.role)),
        entries,
    }
}
