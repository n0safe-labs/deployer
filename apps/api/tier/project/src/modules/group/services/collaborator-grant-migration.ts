import type { GroupRole } from '@deployer/auth'

/**
 * The collaborator → grant backfill as pure data.
 *
 * The SQL migration performs the same mapping; this planner is what the test can
 * replay twice (idempotency) and reverse (rollback) without a database. Keeping the
 * two in step is a reviewed fact, not an accident: both map `deployer` to the group
 * `developer` rank and both skip project `owner` (ownership lives on the project row).
 */

/** Marks the rows the copy created, so a rollback deletes only those. */
export const COLLABORATOR_BACKFILL_ACTOR = 'migration:0108'

export type CollaboratorSeed = {
    readonly projectId: string
    readonly userId: string
    readonly role: string
}

export type ProjectGroupSeed = {
    readonly id: string
    readonly projectId: string | null
}

export type PlannedGrant = {
    readonly groupId: string
    readonly subjectType: 'user'
    readonly subjectId: string
    readonly role: GroupRole
    readonly createdBy: string
}

export type BackfillInput = {
    readonly collaborators: readonly CollaboratorSeed[]
    /** Every group row that backs a project; the copy targets all of them. */
    readonly projectGroups: readonly ProjectGroupSeed[]
    /** Existing grants as `(groupId, subjectType, subjectId)` keys. */
    readonly existing: ReadonlySet<string>
}

export type BackfillPlan = {
    readonly create: PlannedGrant[]
    /** Collaborators with no group, no supported role, or an existing grant. */
    readonly skipped: number
}

/** `maintainer`/`deployer`/`viewer` → the equal or nearest group rank. */
export function collaboratorRoleToGroupRole(role: string): GroupRole | null {
    switch (role) {
        case 'maintainer':
            return 'maintainer'
        case 'deployer':
            return 'developer'
        case 'viewer':
            return 'viewer'
        default:
            return null
    }
}

/** The key the unique grant index sees: group + subject. */
export function grantKey(
    groupId: string,
    subjectType: string,
    subjectId: string
): string {
    return `${groupId}\u0000${subjectType}\u0000${subjectId}`
}

/**
 * Plan the copy. The output is de-duplicated by `(group, subject)` and omits any
 * grant that already exists, so applying a plan twice yields an empty second plan.
 */
export function planCollaboratorGrantBackfill(
    input: BackfillInput
): BackfillPlan {
    const groupsByProject = new Map<string, string[]>()
    for (const group of input.projectGroups) {
        if (group.projectId === null) continue
        groupsByProject.set(group.projectId, [
            ...(groupsByProject.get(group.projectId) ?? []),
            group.id,
        ])
    }

    const create: PlannedGrant[] = []
    const planned = new Set(input.existing)
    let skipped = 0
    for (const collaborator of input.collaborators) {
        const role = collaboratorRoleToGroupRole(collaborator.role)
        const groupIds = groupsByProject.get(collaborator.projectId) ?? []
        if (role === null || groupIds.length === 0) {
            skipped += 1
            continue
        }
        for (const groupId of groupIds) {
            const key = grantKey(groupId, 'user', collaborator.userId)
            if (planned.has(key)) {
                skipped += 1
                continue
            }
            planned.add(key)
            create.push({
                groupId,
                subjectType: 'user',
                subjectId: collaborator.userId,
                role,
                createdBy: COLLABORATOR_BACKFILL_ACTOR,
            })
        }
    }
    return { create, skipped }
}

/** Grants a rollback may delete: only the rows the copy wrote. */
export function planCollaboratorGrantRollback(
    grants: readonly { readonly id: string; readonly createdBy: string }[]
): string[] {
    return grants
        .filter((grant) => grant.createdBy === COLLABORATOR_BACKFILL_ACTOR)
        .map((grant) => grant.id)
}
