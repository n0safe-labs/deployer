import { and, eq } from 'drizzle-orm'

import {
    SYSTEM_ROLES_TABLE,
    permissionsInRoles,
    type CapabilitySet,
    type Permission,
} from '@deployer/auth/authz'
import type {
    ScopeCapabilityQuery,
    ScopeCapabilitySource,
} from '@deployer/nest-effect'
import {
    projectCollaborators,
    projects,
} from '@deployer/nest-schema/global/project/deployment'

import type { GlobalDatabase } from '../modules/database/global/global-database.service'

const NONE: CapabilitySet = { permissions: [], sources: [] }

/**
 * Project-scope capabilities, read from the rows this service owns (`SEC-059`).
 *
 * The platform store cannot see `project_collaborators`, so a project-scoped decision resolved to `[]` and `enforce`
 * refused the owner and every member. Ownership is `projects.ownerId` (a member may have no collaborator row at all),
 * and a membership row carries the role; both map through the SAME role declaration the platform store reads —
 * `SYSTEM_ROLES_TABLE` + `permissionsInRoles` — so no second role table exists here.
 */
export class ProjectScopeCapabilitySource {
    static readonly live = class ProjectScopeCapabilitySourceImpl implements ScopeCapabilitySource {
        constructor(
            private readonly database: { readonly db: GlobalDatabase }
        ) {}

        async capabilities({
            actorId,
            scope,
        }: ScopeCapabilityQuery): Promise<CapabilitySet | null> {
            // Only this tier's own scope kind; anything else keeps the platform fallback.
            if (scope.kind !== 'project' || scope.id === undefined) return null

            const [row] = await this.database.db
                .select({
                    ownerId: projects.ownerId,
                    role: projectCollaborators.role,
                })
                .from(projects)
                .leftJoin(
                    projectCollaborators,
                    and(
                        eq(projectCollaborators.projectId, projects.id),
                        eq(projectCollaborators.userId, actorId)
                    )
                )
                .where(eq(projects.id, scope.id))
                .limit(1)

            // An id nobody owns is not a member: an explicit empty answer, never a fallback that could widen.
            if (!row) return NONE
            const role = row.ownerId === actorId ? 'owner' : row.role
            if (role === null) return NONE

            return {
                permissions: permissionsInRoles(
                    SYSTEM_ROLES_TABLE,
                    role,
                    'project'
                ) as readonly Permission[],
                sources: [`project ${role}`],
            }
        }
    }
}
