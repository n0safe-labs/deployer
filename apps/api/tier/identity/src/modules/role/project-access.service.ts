import { Context, Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    permissionsInRoles,
    type Permission,
} from '@deployer/auth/authz'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

/**
 * The project facts identity may READ but never own (`FEAT-112`).
 *
 * A project-scoped custom role needs two answers from the project service: what an actor
 * may do in a project (project manage access) and which project an environment belongs to.
 * Both are read through project's peer read contract, so the rule lives in one place and
 * identity never imports the project tables.
 */
export type ProjectAccessShape = {
    readonly projectPermissions: (
        actorId: string,
        projectId: string
    ) => Effect.Effect<readonly Permission[], never>
    readonly environmentProjectId: (
        environmentId: string
    ) => Effect.Effect<string | null, never>
}

export class ProjectAccessService extends Context.Service<
    ProjectAccessService,
    ProjectAccessShape
>()('identity/ProjectAccessService') {
    static readonly live = class ProjectAccessServiceImpl implements ProjectAccessShape {
        constructor(private readonly peer?: PeerReads) {}

        projectPermissions(
            actorId: string,
            projectId: string
        ): ReturnType<ProjectAccessShape['projectPermissions']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { access } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.projectAccess({ projectId, actorId })
                )
                if (access === null) return []
                const role =
                    access.ownerId === actorId
                        ? 'owner'
                        : access.collaboratorRole
                if (role === null) return []
                return permissionsInRoles(
                    SYSTEM_ROLES_TABLE,
                    role,
                    'project'
                ) as readonly Permission[]
            }).pipe(Effect.orDie)
        }

        environmentProjectId(
            environmentId: string
        ): ReturnType<ProjectAccessShape['environmentProjectId']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { projectId } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.environmentProjectId({ environmentId })
                )
                return projectId ?? null
            }).pipe(Effect.orDie)
        }
    }
}
