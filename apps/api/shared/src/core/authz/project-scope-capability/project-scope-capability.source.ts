import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    permissionsInRoles,
    type CapabilitySet,
    type Permission,
} from '@deployer/auth/authz'
import {
    projectCollaborators,
    projects,
} from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'

import { storage, type StorageFailure } from '../../modules/database/storage'

import type { GlobalDatabase } from '../../modules/database/global/global-database/global-database.service'
import type {
    EffectScopeCapabilitySource,
    ScopeCapabilityQuery,
} from '../scope-capability-source'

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
    static readonly live = class ProjectScopeCapabilitySourceImpl implements EffectScopeCapabilitySource {
        constructor(
            private readonly database: { readonly db: GlobalDatabase }
        ) {}

        /**
         * Effect-native capability answer, consumed by the `access-policy` union adapter.
         */
        capabilities({
            actorId,
            scope,
        }: ScopeCapabilityQuery): Effect.Effect<
            CapabilitySet | null,
            StorageFailure
        > {
            // Only this tier's own scope kind; anything else keeps the platform fallback.
            if (scope.kind !== 'project' || scope.id === undefined)
                return Effect.succeed(null)
            return this.projectCapabilitiesEffect(actorId, scope.id)
        }

        /**
         * The project membership answer for one actor and project.
         *
         * Exposed beside `capabilities` because the identity role writer (`FEAT-112`) must ask the
         * SAME authority whether a caller manages a project before it grants a project-scoped role.
         * It reads only the tables this source already owns; it does not become a second membership
         * rule.
         */
        projectCapabilitiesEffect(
            actorId: string,
            projectId: string
        ): Effect.Effect<CapabilitySet | null, StorageFailure> {
            const database = this.database
            return Effect.gen(function* () {
                const [row] = yield* storage(database, (db) =>
                    db
                        .select({
                            ownerId: projects.ownerId,
                            role: projectCollaborators.role,
                        })
                        .from(projects)
                        .leftJoin(
                            projectCollaborators,
                            and(
                                eq(
                                    projectCollaborators.projectId,
                                    projects.id
                                ),
                                eq(
                                    projectCollaborators.userId,
                                    actorId
                                )
                            )
                        )
                        .where(eq(projects.id, projectId))
                        .limit(1)
                )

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
            })
        }

        /** The project an environment belongs to, or null when the environment does not exist. */
        environmentProjectIdEffect(
            environmentId: string
        ): Effect.Effect<string | null, StorageFailure> {
            const database = this.database
            return Effect.gen(function* () {
                const [row] = yield* storage(database, (db) =>
                    db
                        .select({ projectId: environments.projectId })
                        .from(environments)
                        .where(eq(environments.id, environmentId))
                        .limit(1)
                )
                return row?.projectId ?? null
            })
        }
    }
}
