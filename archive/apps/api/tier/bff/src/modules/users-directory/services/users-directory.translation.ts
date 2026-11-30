import {
    mapScreenFilters,
    type ScreenFilterMapping,
} from '@deployer/orpc-utils'
import type { UsersDirectoryQuery } from '@deployer/bff-contracts'
import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'

const USERS_DIRECTORY_FILTERS: ScreenFilterMapping<
    UsersDirectoryQuery,
    NonNullable<UserListInput['filter']>
> = {
    search: (value) =>
        value.length === 0
            ? undefined
            : {
                  _or: [
                      { name: { operator: 'ilike', value } },
                      { email: { operator: 'ilike', value } },
                  ],
              },
    role: (value) => ({ role: { operator: 'eq', value } }),
    status: (value) => {
        if (value === 'all') return undefined
        if (value === 'banned') {
            return { banned: { operator: 'eq', value: true } }
        }
        // "Active" historically means not banned; the column is nullable.
        return {
            _or: [
                { banned: { operator: 'eq', value: false } },
                { banned: { operator: 'isNull', value: true } },
            ],
        }
    },
}

/** Compile the users screen's input into the identity service's query. */
export function toUserListQuery(input: UsersDirectoryQuery): UserListInput {
    const filter = mapScreenFilters<
        UsersDirectoryQuery,
        NonNullable<UserListInput['filter']>
    >(input, USERS_DIRECTORY_FILTERS)

    return {
        limit: input.limit,
        offset: input.offset,
        sortBy: input.sortBy,
        sortDirection: input.sortDirection,
        ...(filter === undefined ? {} : { filter }),
    }
}
