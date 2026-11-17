'use client'

import type { ProjectRole } from '@deployer/auth'
import { can, capabilitiesOfRole, type Permission } from '@deployer/auth/authz'

import { useProject, useProjectCollaborators } from '@/domains/project/hooks'
import { useSession } from '@/lib/auth'

import { useCan } from './permissions'
import { isReadOnlyProjectRole, resolveProjectRole } from './project-role.rules'

/**
 * Project-role capabilities for the UI.
 *
 * `useCan` answers for the PLATFORM role. A project page must also answer for
 * the caller's role on THAT project (owner / maintainer / deployer / member),
 * which the API resolves from `ownerId` + the collaborator row. This hook
 * derives the same role client-side and expands it through the SAME catalog
 * (`capabilitiesOfRole`) the API enforces — never a local role string table.
 *
 * It is explicitly NOT the boundary: the API refuses on its own. Hiding a
 * control is UX.
 */
export function useProjectRole(projectId: string): ProjectRole | null {
    const { data: session } = useSession()
    const project = useProject(projectId)
    const collaborators = useProjectCollaborators(projectId)

    return resolveProjectRole({
        ownerId: project.data?.ownerId,
        userId: session?.user.id,
        collaborators: collaborators.data?.collaborators,
    })
}

/** Whether the caller may perform `permission` on this project. */
export function useProjectCan(
    projectId: string,
    permission: Permission
): boolean {
    const role = useProjectRole(projectId)
    const platformCan = useCan(permission)
    if (platformCan) return true
    return role !== null && can(capabilitiesOfRole(role), permission)
}

/** True when the caller is a read-only project member (the UI calls it a viewer). */
export function useIsProjectViewer(projectId: string): boolean {
    return isReadOnlyProjectRole(useProjectRole(projectId))
}
