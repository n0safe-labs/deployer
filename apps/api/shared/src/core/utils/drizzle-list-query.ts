/**
 * One list declaration, two consumers.
 *
 * The contract (`createFilterConfig(...).buildConfig()`) and this executor both
 * take the SAME `ListQuerySpec` object:
 *
 *   contract:  createFilterConfig(ops).withFiltering({...}).buildSpec()
 *   database:  createListQuery(spec)(db, table, input, { filters, sortColumns })
 *
 * Why this exists
 * ---------------
 * The previous flow restated every filter in the repository (`switch` per
 * field) next to the same fields declared in the contract. The two could drift
 * silently: a contract field with no resolver was accepted and then ignored by
 * the query, and a repository could support an operator the contract never
 * advertised.
 *
 * Here the operator handling is ONE generic implementation, and the field →
 * column map is typed as exhaustive over the spec's filter and sort keys, so
 * adding a field to the contract is a compile error until the persistence side
 * maps it (a column, or a custom resolver for relations).
 */

import {
    and,
    or,
    eq,
    ne,
    like,
    ilike,
    gt,
    gte,
    lt,
    lte,
    inArray,
    notInArray,
    isNull,
    isNotNull,
    sql,
    type AnyColumn,
    type InferSelectModel,
    type SQL,
} from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'

import type {
    FilterOperator,
    FilteringSchemaOutput,
    ListQuerySpec,
} from '@deployer/orpc-utils'
import { AppError } from '@n0safe-labs/errors'

import type { GlobalDatabase as Database } from '../modules/database/services/global-database.service'
import {
    createCommonOperators,
    listBuilder,
    type CommonOperators,
} from './drizzle-filter.utils'

/** The `{ operator, value }` entry for one spec field, enriched with bound helpers. */
export type SpecFilterEntry<
    TSpec extends ListQuerySpec,
    TKey extends keyof TSpec['filters'],
> = NonNullable<FilteringSchemaOutput<TSpec['filters']>[TKey]> & {
    common: CommonOperators
}

/**
 * A filter can be backed by a column (the common case) or by a custom
 * predicate (a relation, a JSON path, a computed expression).
 */
export type SpecFilterTarget<
    TSpec extends ListQuerySpec,
    TKey extends keyof TSpec['filters'],
> =
    | AnyColumn
    | ((entry: SpecFilterEntry<TSpec, TKey>) => SQL | undefined)

/** Exhaustive over the spec's filter fields, by construction. */
export type SpecFilterTargets<TSpec extends ListQuerySpec> = {
    [K in keyof TSpec['filters']]: SpecFilterTarget<TSpec, K>
}

/** Exhaustive over the spec's sortable fields, by construction. */
export type SpecSortColumns<TSpec extends ListQuerySpec> = {
    [K in TSpec['sortFields'][number]]: AnyColumn
}

/** The query input the contract produces, structurally. */
export type ListQueryInput<TSpec extends ListQuerySpec> = {
    filter?: FilteringSchemaOutput<TSpec['filters']>
    sortBy?: TSpec['sortFields'][number]
    sortDirection?: 'asc' | 'desc'
    limit?: number
    offset?: number
}

export type ListQueryMaps<TSpec extends ListQuerySpec> = {
    readonly filters: SpecFilterTargets<TSpec>
    readonly sortColumns: SpecSortColumns<TSpec>
    /** Used when the caller sends no `sortBy` and the spec declares no default. */
    readonly defaultSortColumn?: AnyColumn
}

/**
 * Apply one advertised operator to a column.
 *
 * Exhaustive over `FilterOperator`: a new operator cannot be added to the
 * contract without being implemented here.
 */
export function applyFilterOperator(
    column: AnyColumn,
    operator: FilterOperator,
    value: unknown
): SQL | undefined {
    switch (operator) {
        case 'eq':
            return eq(column, value)
        case 'ne':
            return ne(column, value)
        case 'like':
            return like(column, `%${String(value)}%`)
        case 'ilike':
            return ilike(column, `%${String(value)}%`)
        case 'startsWith':
            return like(column, `${String(value)}%`)
        case 'endsWith':
            return like(column, `%${String(value)}`)
        case 'gt':
            return gt(column, value)
        case 'gte':
            return gte(column, value)
        case 'lt':
            return lt(column, value)
        case 'lte':
            return lte(column, value)
        case 'in':
            return inArray(column, value as readonly unknown[] as never[])
        case 'notIn':
            return notInArray(column, value as readonly unknown[] as never[])
        case 'between': {
            const [from, to] = value as [unknown, unknown]
            const condition = and(gte(column, from), lte(column, to))
            if (!condition) {
                throw new AppError(
                    '[IllogicalState] gte+lte always produce SQL',
                    'INTERNAL_ERROR'
                )
            }
            return condition
        }
        case 'isNull':
            return value ? isNull(column) : isNotNull(column)
        case 'isNotNull':
            return value ? isNotNull(column) : isNull(column)
        case 'contains':
            // Postgres `@>` works for arrays and jsonb; the driver serializes
            // the bound value to the column's wire format.
            return sql`${column} @> ${value}`
    }
}

function resolveSpecFilter<TSpec extends ListQuerySpec>(
    spec: TSpec,
    filter: ListQueryInput<TSpec>['filter'],
    targets: SpecFilterTargets<TSpec>,
    depth = 10
): SQL | undefined {
    if (!filter || depth <= 0) return undefined

    const parts: (SQL | undefined)[] = []
    const record = filter as Record<string, unknown>

    for (const field of Object.keys(spec.filters)) {
        const entry = record[field]
        if (entry == null) continue

        const target = (targets as Record<string, unknown>)[field]
        if (target === undefined) {
            // Compile-time exhaustive, runtime guard for spec/targets produced
            // from different sources (or a stale build).
            throw new AppError(
                `List filter "${field}" has no column or resolver`,
                'INTERNAL_ERROR'
            )
        }

        const { operator, value } = entry as {
            operator: FilterOperator
            value: unknown
        }

        parts.push(
            typeof target === 'function'
                ? (target as (input: unknown) => SQL | undefined)({
                      ...(entry as object),
                      common: createCommonOperators(value),
                  })
                : applyFilterOperator(target as AnyColumn, operator, value)
        )
    }

    for (const logical of ['_and', '_or'] as const) {
        const group = record[logical]
        if (!Array.isArray(group)) continue

        const resolved = group
            .map((child) =>
                resolveSpecFilter(
                    spec,
                    child as ListQueryInput<TSpec>['filter'],
                    targets,
                    depth - 1
                )
            )
            .filter((part): part is SQL => part !== undefined)

        if (resolved.length > 0) {
            parts.push(
                resolved.length === 1
                    ? resolved[0]
                    : logical === '_and'
                      ? and(...resolved)
                      : or(...resolved)
            )
        }
    }

    const defined = parts.filter((part): part is SQL => part !== undefined)
    if (defined.length === 0) return undefined
    return defined.length === 1 ? defined[0] : and(...defined)
}

export type ListQueryResult<TTable extends PgTable> = {
    data: InferSelectModel<TTable>[]
    meta: {
        total: number
        limit: number
        offset: number
        hasMore: boolean
    }
}

/**
 * Bind a spec to a runner.
 *
 * @example
 * ```typescript
 * const runTemplates = createListQuery(templateListSpec)
 *
 * const result = await runTemplates(db, deploymentTemplates, input, {
 *     filters: { id: t.id, kind: t.kind, /* … exhaustive *\/ },
 *     sortColumns: { createdAt: t.createdAt, /* … exhaustive *\/ },
 * })
 * ```
 */
export function createListQuery<TSpec extends ListQuerySpec>(spec: TSpec) {
    return async function run<TTable extends PgTable>(
        db: Database,
        table: TTable,
        input: ListQueryInput<TSpec>,
        maps: ListQueryMaps<TSpec>
    ): Promise<ListQueryResult<TTable>> {
        const sortColumns = maps.sortColumns as Record<string, AnyColumn>
        const sortBy = input.sortBy ?? spec.defaultSortField
        const defaultColumn =
            maps.defaultSortColumn ??
            (sortBy === undefined ? undefined : sortColumns[sortBy]) ??
            Object.values(sortColumns)[0]

        if (defaultColumn === undefined) {
            throw new AppError(
                'List query declares no sortable column',
                'INTERNAL_ERROR'
            )
        }

        const result = await listBuilder(null)
            .where(resolveSpecFilter(spec, input.filter, maps.filters))
            .order(
                sortBy as string | undefined,
                input.sortDirection ?? spec.defaultSortDirection,
                sortColumns,
                defaultColumn
            )
            .pagination({
                limit: input.limit ?? spec.pagination.defaultLimit,
                offset: input.offset ?? 0,
            })
            .execute(db, table)

        return result as unknown as ListQueryResult<TTable>
    }
}
