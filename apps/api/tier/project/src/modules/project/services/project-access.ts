import { Effect } from 'effect'

import {
    projectRules,
    type ProjectAccess,
    type ProjectRole,
} from '../domain/project/project.entity'
import { ResourceNotFound } from '../domain/project/project.errors'
import { rule } from '../project-effects'
import { ProjectStore } from '../repositories/project.repository'

/**
 * Load a project and prove the caller may act on it at `access` level.
 *
 * ── WHY THIS IS A LOOKUP AND NOT A ROLE LIST ────────────────────────────
 * The services used to spell `["owner", "admin"]` (or worse) at every call
 * site. `admin` is not a project role — the permission builder defines
 * `maintainer` — so the list matched nobody but the owner. The policy now lives
 * once, in `projectRules`, and this function is the only place that has to load
 * the rows to apply it.
 *
 * Returns the role the caller did it AS, because a membership change has to
 * compare the role being granted against the granter's own (see
 * `projectRules.assertCanGrant`).
 */
export function assertProjectAccessWithRole(
    projectId: string,
    userId: string,
    access: ProjectAccess
) {
    return Effect.gen(function* () {
        const projects = yield* ProjectStore
        const project = yield* projects.findById(projectId)
        if (!project) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Project', id: projectId })
            )
        }

        // The owner is the owner by virtue of the ROW, so a missing collaborator
        // record must not read as "no access" for them.
        const collaborator =
            project.ownerId === userId
                ? null
                : yield* projects.findCollaboratorByUserAndProject(
                      userId,
                      projectId
                  )

        const role: ProjectRole = yield* rule(() =>
            projectRules.assertAccess(project, userId, collaborator, access)
        )
        return { project, role }
    })
}

/** The project, when only its fields are needed. */
export function assertProjectAccess(
    projectId: string,
    userId: string,
    access: ProjectAccess
) {
    return assertProjectAccessWithRole(projectId, userId, access).pipe(
        Effect.map(({ project }) => project)
    )
}
