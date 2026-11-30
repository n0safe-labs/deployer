import {
    mapScreenFilters,
    type ScreenFilterMapping,
} from '@deployer/orpc-utils'
import type { ProjectsDirectoryQuery } from '@deployer/bff-contracts'
import type { ProjectListInput } from '@deployer/project-contracts'

const PROJECT_DIRECTORY_FILTERS: ScreenFilterMapping<
    ProjectsDirectoryQuery,
    NonNullable<ProjectListInput['filter']>
> = {
    // The only screen field that becomes a service predicate. `sortBy` /
    // `sortDirection` are carried as sort, not filters, so they are absent here.
    search: (value) =>
        value.length === 0 ? undefined : { name: { operator: 'ilike', value } },
}

/**
 * Compile the projects screen's input into the project service's query.
 *
 * This is the ONE place the screen filter language is translated. The service
 * keeps its richer filter contract; the browser can only reach the fields the
 * screen declares. Pure and exported so the mapping has a unit test.
 */
export function toProjectListQuery(
    input: ProjectsDirectoryQuery
): ProjectListInput {
    const filter = mapScreenFilters<
        ProjectsDirectoryQuery,
        NonNullable<ProjectListInput['filter']>
    >(input, PROJECT_DIRECTORY_FILTERS)

    return {
        limit: input.limit,
        offset: input.offset,
        sortBy: input.sortBy,
        sortDirection: input.sortDirection,
        ...(filter === undefined ? {} : { filter }),
    }
}
