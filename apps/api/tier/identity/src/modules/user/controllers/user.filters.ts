import type {
    OperatorFilter,
    UserFilter,
    UserSortField,
} from '../repositories/user.repository.types'

/** The sortable columns the user contract declares. */
const USER_SORT_FIELDS: ReadonlySet<string> = new Set([
    'createdAt',
    'name',
    'email',
    'updatedAt',
])

/**
 * Translate the contract's operator map into the repository filter.
 *
 * A malformed entry is dropped rather than cast: "no results" and "your filter
 * was ignored" must not look identical to a caller.
 */
export function readFilter(filter: unknown): UserFilter {
    if (typeof filter !== 'object' || filter === null) return {}
    const source = filter as Record<string, unknown>
    // `_or` is the contract's logical composition (search name OR email). Each clause is read by this same function and
    // an empty clause is dropped: it would match every row and widen the result set silently.
    const alternatives = Array.isArray(source._or)
        ? source._or
              .map(readFilter)
              .filter((clause) => Object.keys(clause).length > 0)
        : []
    return {
        ...(toOperatorFilter(source.id) === undefined
            ? {}
            : { id: toOperatorFilter(source.id) }),
        ...(toOperatorFilter(source.email) === undefined
            ? {}
            : { email: toOperatorFilter(source.email) }),
        ...(toOperatorFilter(source.name) === undefined
            ? {}
            : { name: toOperatorFilter(source.name) }),
        // Every filter field reaches the controller as `{ operator, value }`; the raw-boolean form is kept because
        // `count` accepts an untyped filter and a caller may send the plain value.
        ...(toOperatorFilter(source.emailVerified) === undefined
            ? typeof source.emailVerified === 'boolean'
                ? {
                      emailVerified: {
                          operator: 'eq',
                          value: source.emailVerified,
                      },
                  }
                : {}
            : { emailVerified: toOperatorFilter(source.emailVerified) }),
        ...(toOperatorFilter(source.role) === undefined
            ? {}
            : { role: toOperatorFilter(source.role) }),
        ...(toOperatorFilter(source.banned) === undefined
            ? {}
            : { banned: toOperatorFilter(source.banned) }),
        ...(toOperatorFilter(source.createdAt) === undefined
            ? {}
            : { createdAt: toOperatorFilter(source.createdAt) }),
        ...(alternatives.length === 0 ? {} : { or: alternatives }),
    }
}

/** Narrow the contract's `sortBy` into a column the repository can order by. */
export function readSortField(value: string | undefined): UserSortField {
    return value !== undefined && USER_SORT_FIELDS.has(value)
        ? (value as UserSortField)
        : 'createdAt'
}

/** Read one entry of the contract's operator map, or drop a malformed one. */
function toOperatorFilter(value: unknown): OperatorFilter | undefined {
    if (typeof value !== 'object' || value === null) return undefined
    const entry = value as Record<string, unknown>
    if (typeof entry.operator !== 'string') return undefined
    return { operator: entry.operator, value: entry.value }
}
