import type { UsersQuery } from '../_models/users-query'

/** One page of people. Matches the list contract's default limit. */
export const USERS_PAGE_SIZE = 20

/**
 * The `user.list` filter for a query — all server-side.
 *
 * `_or` is the contract's logical composition, so `q` searches name OR email in
 * one request instead of filtering the loaded page.
 */
export function usersListFilter(query: UsersQuery) {
    const term = query.q.trim()
    return {
        ...(term === ''
            ? {}
            : {
                  _or: [
                      {
                          name: {
                              operator: 'ilike' as const,
                              value: `%${term}%`,
                          },
                      },
                      {
                          email: {
                              operator: 'ilike' as const,
                              value: `%${term}%`,
                          },
                      },
                  ],
              }),
        ...(query.role === ''
            ? {}
            : { role: { operator: 'eq' as const, value: query.role } }),
        ...(query.status === 'all'
            ? {}
            : {
                  banned: {
                      operator: 'eq' as const,
                      value: query.status === 'banned',
                  },
              }),
    }
}
