import { Context, Effect } from 'effect'

import type { ProjectsDirectoryQuery } from '@deployer/bff-contracts'

import { OverviewComposerService } from '@/modules/shared/services/overview-composer.service'

import { toProjectListQuery } from './project-directory.translation'

/**
 * The projects screen's read side.
 *
 * It owns no SQL and no HTTP: it translates the screen input, then reuses the
 * shared overview composer (which fans out to the project and runtime services).
 * A service-to-service read gets the ALREADY TRANSLATED query; the project
 * service never receives the screen's filter shape.
 */
class ProjectsDirectoryServiceImpl {
    list(query: ProjectsDirectoryQuery) {
        return Effect.gen(function* () {
            const composer = yield* OverviewComposerService
            return yield* composer.projectOverviews(toProjectListQuery(query))
        })
    }
}

export type ProjectsDirectoryServiceShape = ProjectsDirectoryServiceImpl

export class ProjectsDirectoryService extends Context.Service<
    ProjectsDirectoryService,
    ProjectsDirectoryServiceShape
>()('bff/ProjectsDirectoryService') {
    static readonly live = ProjectsDirectoryServiceImpl
}
