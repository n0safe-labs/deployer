import { Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import {
    PeerReads,
    projectInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'
import {
    ProjectAccessQueryFailed,
    type ProjectAccessProject,
    type ProjectAccessRepositoryShape,
} from '@deployer/shared/core/modules/project/repositories/project-access.repository'

/** Owner lookups do not depend on the actor; the peer contract still requires a non-empty actor. */
const ACTOR_INDEPENDENT = '00000000-0000-0000-0000-000000000000'

/**
 * Project access reads over the project peer's internal-reads contract.
 *
 * The runtime holds no project tables, so ownership and collaborator role come
 * from `svc-project` through `PeerReads`. The peer captures its clients, so
 * every method returns an Effect with no requirements.
 */
export class RuntimeProjectAccessRepository
    implements ProjectAccessRepositoryShape
{
    constructor(private readonly peer: PeerReads) {}

    findProjectById(
        projectId: string
    ): Effect.Effect<ProjectAccessProject | null, ProjectAccessQueryFailed> {
        return this.access(projectId, ACTOR_INDEPENDENT).pipe(
            Effect.map((access) =>
                access === null || access.ownerId === null
                    ? null
                    : { id: projectId, ownerId: access.ownerId }
            )
        )
    }

    findCollaboratorByUserAndProject(
        userId: string,
        projectId: string
    ): Effect.Effect<
        { readonly role: ProjectRole } | null,
        ProjectAccessQueryFailed
    > {
        return this.access(projectId, userId).pipe(
            Effect.map((access) =>
                access === null || access.collaboratorRole === null
                    ? null
                    : { role: access.collaboratorRole as ProjectRole }
            )
        )
    }

    private access(projectId: string, actorId: string) {
        return this.peer
            .call('project', projectInternalReadsContract, (client) =>
                client.projectAccess({ projectId, actorId })
            )
            .pipe(
                Effect.map(({ access }) => access),
                Effect.mapError(toProjectAccessQueryFailed)
            )
    }
}

function toProjectAccessQueryFailed(
    cause: unknown
): ProjectAccessQueryFailed {
    const message =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' && cause !== null && '_tag' in cause
              ? String(cause._tag)
              : String(cause)
    return new ProjectAccessQueryFailed({ message, cause })
}
