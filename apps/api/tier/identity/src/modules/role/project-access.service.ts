import { Context, Effect } from 'effect'

import type { Permission } from '@deployer/auth/authz'
import { ProjectScopeCapabilitySource } from '@deployer/shared/core/authz/project-scope-capability/project-scope-capability.source'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

/**
 * The project facts identity may READ but never own (`FEAT-112`).
 *
 * A project-scoped custom role needs two answers from the project service's rows: what an actor
 * may do in a project (project manage access) and which project an environment belongs to. The
 * shared `ProjectScopeCapabilitySource` already owns both reads for the authorization gate; this
 * port narrows it to the two methods the role writer uses, so identity never imports the project
 * tables and the rule lives in one place.
 */
export type ProjectAccessShape = {
    readonly projectPermissions: (
        actorId: string,
        projectId: string
    ) => Effect.Effect<readonly Permission[], never, DatabasePort>
    readonly environmentProjectId: (
        environmentId: string
    ) => Effect.Effect<string | null, never, DatabasePort>
}

export class ProjectAccessService extends Context.Service<
    ProjectAccessService,
    ProjectAccessShape
>()('identity/ProjectAccessService') {
    static readonly live = class ProjectAccessServiceImpl implements ProjectAccessShape {
        projectPermissions(
            actorId: string,
            projectId: string
        ): ReturnType<ProjectAccessShape['projectPermissions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const source = new ProjectScopeCapabilitySource.live(database)
                const capabilities = yield* Effect.promise(() =>
                    source.projectCapabilities(actorId, projectId)
                )
                return capabilities?.permissions ?? []
            })
        }

        environmentProjectId(
            environmentId: string
        ): ReturnType<ProjectAccessShape['environmentProjectId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const source = new ProjectScopeCapabilitySource.live(database)
                return yield* Effect.promise(() =>
                    source.environmentProjectId(environmentId)
                )
            })
        }
    }
}
