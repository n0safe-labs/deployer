import {
    mapScreenFilters,
    type ScreenFilterMapping,
} from '@deployer/orpc-utils'
import type { ServicesDirectoryQuery } from '@deployer/bff-contracts'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'

const SERVICES_DIRECTORY_FILTERS: ScreenFilterMapping<
    ServicesDirectoryQuery,
    NonNullable<ServiceListInput['filter']>
> = {
    search: (value) =>
        value.length === 0 ? undefined : { name: { operator: 'ilike', value } },
    projectId: (value) => ({ projectId: { operator: 'eq', value } }),
    activity: (value) =>
        value === 'all'
            ? undefined
            : { isActive: { operator: 'eq', value: value === 'active' } },
}

/**
 * Compile the services screen's input into the project service's query.
 *
 * `activity` becomes an `isActive` predicate — the screen exposes a three-state
 * toggle, not the service's operator language. The translation is pure and
 * unit-tested so a new screen field cannot silently drift.
 */
export function toServiceListQuery(
    input: ServicesDirectoryQuery
): ServiceListInput {
    const filter = mapScreenFilters<
        ServicesDirectoryQuery,
        NonNullable<ServiceListInput['filter']>
    >(input, SERVICES_DIRECTORY_FILTERS)

    return {
        limit: input.limit,
        offset: input.offset,
        sortBy: input.sortBy,
        sortDirection: input.sortDirection,
        ...(filter === undefined ? {} : { filter }),
    }
}
