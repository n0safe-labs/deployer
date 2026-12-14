import { sql, type SQL } from 'drizzle-orm'

import {
    compileDFilter,
    type ColumnResolver,
} from '../../rules/filter-compiler/filter-compiler'

import type { DFilter } from '../../rules/types'

/**
 * Filter-to-SQL for a viewer's list (`AUTHZ-022`).
 *
 * A list, a stream and its count must all be narrowed by the SAME predicate, in SQL: post-filtering a page gives a
 * wrong total and leaks the ids the caller may not see. This builds `column IN (ids)` through the rule engine's
 * compiler, so the list path and the row-rule path cannot drift.
 *
 * Fail-closed: no ids, or a field the resolver does not know, compiles to `1 = 0` instead of an unfiltered query. A
 * viewer with nothing granted sees nothing, never everything.
 */
export function compileScopeFilter<
    TSchema extends object = Record<string, unknown>,
>(
    field: keyof TSchema & string,
    ids: readonly string[],
    resolver: ColumnResolver<TSchema>
): SQL {
    if (ids.length === 0) return sql`1 = 0`

    const filter = {
        [field]: { _in: [...ids] },
    } as DFilter<TSchema>

    return compileDFilter(filter, resolver) ?? sql`1 = 0`
}
