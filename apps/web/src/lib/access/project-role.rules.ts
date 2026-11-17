import { PROJECT_ROLES, type ProjectRole } from '@deployer/auth'

/**
 * Project membership → role, as pure data.
 *
 * Ownership is a property of the project row (`ownerId`), not of a
 * collaborator row, so an owner is resolved before the collaborator list is
 * consulted. No React or auth imports here: the hook that wraps this builds a
 * Better Auth client at module load, which a unit test cannot do.
 */

const PROJECT_ROLE_SET: ReadonlySet<string> = new Set(PROJECT_ROLES)

export function isProjectRole(value: unknown): value is ProjectRole {
    return typeof value === 'string' && PROJECT_ROLE_SET.has(value)
}

export interface ProjectRoleFacts {
    ownerId: string | null | undefined
    userId: string | null | undefined
    collaborators:
        readonly { userId: string; role: string }[] | null | undefined
}

export function resolveProjectRole({
    ownerId,
    userId,
    collaborators,
}: ProjectRoleFacts): ProjectRole | null {
    if (!userId) return null
    if (ownerId && ownerId === userId) return 'owner'

    const membership = collaborators?.find(
        (collaborator) => collaborator.userId === userId
    )
    return membership && isProjectRole(membership.role) ? membership.role : null
}

/** The project role with no write capability: `member` (the UI calls it a viewer). */
export function isReadOnlyProjectRole(role: ProjectRole | null): boolean {
    return role === 'member'
}
