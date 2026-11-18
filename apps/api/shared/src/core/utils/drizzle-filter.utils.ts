/**
 * Type-safe list query builder for Drizzle ORM.
 *
 * Fluent builder that replaces boilerplate filter switches, sort switches,
 * and manual query execution in repository list methods.
 *
 * @example
 * ```typescript
 * return listBuilder(input.filter)
 *     .filter({
 *         // Classic style — destructure operator/value manually
 *         email: ({ operator, value }) => {
 *             switch (operator) {
 *                 case "eq":   return eq(user.email, value);
 *                 case "like": return like(user.email, `%${value}%`);
 *             }
 *         },
 *         // Modern style — use `entry.common` helpers (value is bound from context)
 *         name: (entry) => {
 *             switch (entry.operator) {
 *                 case "eq":    return entry.common.eq(user.name);
 *                 case "like":  return entry.common.like(user.name);
 *                 case "ilike": return entry.common.ilike(user.name);
 *             }
 *         },
 *     })
 *     .order(input.sortBy, input.sortDirection, {
 *         name: user.name, email: user.email, createdAt: user.createdAt,
 *     }, user.createdAt)
 *     .pagination({ limit: input.limit, offset: input.offset })
 *     .execute(db, user);
 * ```
 */
import {
    and,
    or,
    asc,
    desc,
    count,
    eq,
    ne,
    like,
    ilike,
    gt,
    gte,
    lt,
    lte,
    type AnyColumn,
    type SQL,
    type InferSelectModel,
} from 'drizzle-orm'

import { AppError, BadRequestError } from '@n0safe-labs/errors'
import { isRecord } from '@n0safe-labs/type-guards'

import type { GlobalDatabase as Database } from '../modules/database/services/global-database.service'
import type { PgTable } from 'drizzle-orm/pg-core'

/**
 * Constraint for filter objects with recursive _and/_or logical nesting.
 * Uses F-bounded polymorphism to preserve the concrete filter type through recursion.
 */

export type FilterWithLogical = {
    _and?: unknown
    _or?: unknown
}

/**
 * Pre-bound Drizzle operator helpers that close over the current filter entry's `value`.
 * Call with just the column — the value is injected automatically from the filter context.
 *
 * @example
 * ```typescript
 * name: (entry) => {
 *   switch (entry.operator) {
 *     case 'eq':    return entry.common.eq(table.name);
 *     case 'like':  return entry.common.like(table.name);
 *     case 'ilike': return entry.common.ilike(table.name);
 *   }
 * }
 * ```
 */
export type CommonOperators = {
    /** `eq(column, value)` */
    eq(column: AnyColumn): SQL
    /** `ne(column, value)` */
    neq(column: AnyColumn): SQL
    /** `like(column, '%value%')` */
    like(column: AnyColumn): SQL
    /** `ilike(column, '%value%')` */
    ilike(column: AnyColumn): SQL
    /** `like(column, 'value%')` */
    startsWith(column: AnyColumn): SQL
    /** `like(column, '%value')` */
    endsWith(column: AnyColumn): SQL
    /** `gt(column, value)` */
    gt(column: AnyColumn): SQL
    /** `gte(column, value)` */
    gte(column: AnyColumn): SQL
    /** `lt(column, value)` */
    lt(column: AnyColumn): SQL
    /** `lte(column, value)` */
    lte(column: AnyColumn): SQL
    /** `and(gte(column, value[0]), lte(column, value[1]))` — value must be a `[from, to]` tuple */
    between(column: AnyColumn): SQL
}

export function createCommonOperators(value: unknown): CommonOperators {
    return {
        eq: (col) => eq(col, value),
        neq: (col) => ne(col, value),
        like: (col) => like(col, `%${String(value)}%`),
        ilike: (col) => ilike(col, `%${String(value)}%`),
        startsWith: (col) => like(col, `${String(value)}%`),
        endsWith: (col) => like(col, `%${String(value)}`),
        gt: (col) => gt(col, value),
        gte: (col) => gte(col, value),
        lt: (col) => lt(col, value),
        lte: (col) => lte(col, value),
        between: (col) => {
            const [from, to] = value as [unknown, unknown]
            const condition = and(gte(col, from), lte(col, to))
            if (!condition) {
                throw new AppError(
                    '[IllogicalState] condition should never be falsy since it returns a SQL object and as in input two separate conditions',
                    'INTERNAL_ERROR'
                )
            }
            return condition
        },
    }
}

/**
 * Per-field resolver map. Each key maps to a function that receives
 * the fully-typed { operator, value } discriminated union entry for that field,
 * enriched with a `common` helper object for concise column-only calls.
 */
export type FilterResolvers<TFilter> = {
    [K in Exclude<keyof TFilter, '_and' | '_or'>]?: (
        entry: NonNullable<TFilter[K]> & { common: CommonOperators }
    ) => SQL | undefined
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function resolveFilter<TFilter extends Record<string, unknown>>(
    filter: TFilter | undefined | null,
    resolvers: FilterResolvers<TFilter>,
    maxDepth = 10
): SQL | undefined {
    if (!filter || maxDepth <= 0) return undefined

    const parts: (SQL | undefined)[] = []

    const resolverEntries = Object.entries(resolvers) as [
        string,
        (entry: never) => SQL | undefined,
    ][]
    const filterRecord: Record<string, unknown> = isRecord(filter) ? filter : {}
    for (const [key, resolver] of resolverEntries) {
        const entry = filterRecord[key]
        if (entry != null) {
            const entryValue = Reflect.get(entry, 'value')
            const enriched = Object.assign({}, entry, {
                common: createCommonOperators(entryValue),
            })
            parts.push(resolver(enriched as never))
        }
    }

    const logicalFilter = filter as FilterWithLogical
    const andGroup: unknown = logicalFilter._and
    if (Array.isArray(andGroup)) {
        const andParts = andGroup
            .map((child) =>
                resolveFilter(child as TFilter, resolvers, maxDepth - 1)
            )
            .filter((x): x is SQL => x !== undefined)
        if (andParts.length > 0) {
            parts.push(andParts.length === 1 ? andParts[0] : and(...andParts))
        }
    }

    const orGroup: unknown = logicalFilter._or
    if (Array.isArray(orGroup)) {
        const orParts = orGroup
            .map((child) =>
                resolveFilter(child as TFilter, resolvers, maxDepth - 1)
            )
            .filter((x): x is SQL => x !== undefined)
        if (orParts.length > 0) {
            parts.push(orParts.length === 1 ? orParts[0] : or(...orParts))
        }
    }

    const defined = parts.filter((x): x is SQL => x !== undefined)
    if (defined.length === 0) return undefined
    if (defined.length === 1) return defined[0]
    return and(...defined)
}

function resolveSort<TField extends string>(
    sortBy: TField | undefined,
    sortDirection: 'asc' | 'desc' | undefined,
    columns: Record<TField, AnyColumn>,
    defaultColumn: AnyColumn
): SQL {
    const dirFn = sortDirection === 'asc' ? asc : desc
    if (!sortBy) return dirFn(defaultColumn)
    if (!(sortBy in columns)) {
        throw new AppError(
            `Unsupported sort field: ${sortBy}`,
            `INTERNAL_ERROR`
        )
    }
    return dirFn(columns[sortBy])
}

/**
 * Type-safe bypass for Drizzle's `from()` conditional type.
 *
 * `TableLikeHasEmptySelection<PgTable>` is always `false`
 * (it only checks `Subquery`), but TypeScript cannot evaluate
 * the conditional with a generic `TTable extends PgTable`.
 */
type FromParam = Parameters<ReturnType<Database['select']>['from']>[0]

type DynamicCapableQuery = {
    $dynamic?: () => DynamicCapableQuery
}

type QueryChain<TResult> = {
    where(condition: SQL): QueryChain<TResult>
    orderBy(order: SQL): QueryChain<TResult>
    limit(limit: number): QueryChain<TResult>
    offset(offset: number): QueryChain<TResult>
} & DynamicCapableQuery &
    PromiseLike<TResult>

function ensureDynamic<TQuery extends DynamicCapableQuery>(
    query: TQuery
): TQuery {
    if (typeof query.$dynamic === 'function') {
        return query.$dynamic() as TQuery
    }
    return query
}

/**
 * Pagination input types - supports offset, cursor, and page-based pagination
 */
export type PaginationInput =
    | { limit: number; offset: number; page?: never; cursor?: never } // offset-based
    | {
          limit: number
          page: number
          pageSize?: number
          offset?: never
          cursor?: never
      } // page-based
    | { limit: number; cursor?: string; offset?: never; page?: never } // cursor-based
    | { limit: number; offset: number; page: number; cursor?: never } // combined offset+page

/**
 * Ceiling for a caller-supplied page size. Matches the oRPC pagination builder's default
 * `maxLimit`, so a contract that forgot to bound `limit` cannot ask this helper for the table.
 */
export const PAGINATION_MAX_LIMIT = 100

/** A page size is a positive safe integer; anything above the ceiling is clamped, never interpolated. */
function validateLimit(value: number, field = 'limit'): number {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new BadRequestError(
            `Invalid pagination ${field}: expected a positive integer`,
            { field, value }
        )
    }
    return Math.min(value, PAGINATION_MAX_LIMIT)
}

/** An offset is a non-negative safe integer; a negative one is a 400, not a Postgres `2201X`. */
function validateOffset(value: number, field = 'offset'): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new BadRequestError(
            `Invalid pagination ${field}: expected a non-negative integer`,
            { field, value }
        )
    }
    return value
}

/** A page is 1-based; page 0 would produce a negative `OFFSET`. */
function validatePage(value: number): number {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new BadRequestError(
            'Invalid pagination page: expected an integer greater than or equal to 1',
            { field: 'page', value }
        )
    }
    return value
}

/**
 * Pagination metadata output - varies based on input type
 */
export type PaginationMeta<TInput extends PaginationInput> = TInput extends {
    page: number
}
    ? {
          total: number
          limit: number
          offset: number
          page: number
          pageSize: number
          totalPages: number
          hasMore: boolean
      }
    : TInput extends { cursor?: string }
      ? {
            limit: number
            hasMore: boolean
            nextCursor?: string | null
            prevCursor?: string | null
        }
      : { total: number; limit: number; offset: number; hasMore: boolean }

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

/**
 * Create a fluent list query builder.
 *
 * Chain `.filter()`, `.order()`, `.pagination()` then `.execute(db, table)`
 * to run both data + count queries in parallel and get `{ data, meta }`.
 */
export function listBuilder<TFilter extends Record<string, unknown>>(
    filterData: TFilter | undefined | null
) {
    let _where: SQL | undefined
    let _orderBy: SQL | undefined
    let _pagination: PaginationInput | undefined

    const self = {
        /**
         * Resolve filter fields via per-field resolver map.
         * Supports recursive _and/_or nesting automatically.
         */
        filter(resolvers: FilterResolvers<TFilter>) {
            _where = resolveFilter(filterData, resolvers)
            return self
        },

        /**
         * Set a pre-resolved WHERE clause.
         *
         * The generic list executor (`runListQuery`) builds the condition from
         * the contract's own spec, then reuses this builder for ordering,
         * pagination and the data+count round trip.
         */
        where(condition: SQL | undefined) {
            _where = condition
            return self
        },

        /**
         * Set ORDER BY from sortBy/sortDirection + column map.
         */
        order<TField extends string>(
            sortBy: TField | undefined,
            sortDirection: 'asc' | 'desc' | undefined,
            columns: Record<TField, AnyColumn>,
            defaultColumn: AnyColumn
        ) {
            _orderBy = resolveSort(
                sortBy,
                sortDirection,
                columns,
                defaultColumn
            )
            return self
        },

        /**
         * Set pagination - supports offset, page, or cursor-based pagination.
         * The input type determines the metadata format returned by execute().
         */
        pagination<TInput extends PaginationInput>(config: TInput) {
            _pagination = config
            return self as Omit<typeof self, 'execute'> & {
                execute<TTable extends PgTable>(
                    db: Database,
                    table: TTable
                ): Promise<{
                    data: InferSelectModel<TTable>[]
                    meta: PaginationMeta<TInput>
                }>
            }
        },

        /**
         * Execute both data + count queries in parallel.
         * Returns `{ data, meta }` where meta format depends on pagination type.
         */
        async execute<TTable extends PgTable>(
            db: Database,
            table: TTable
        ): Promise<{
            data: InferSelectModel<TTable>[]
            meta: PaginationMeta<PaginationInput>
        }> {
            if (!_pagination) {
                throw new AppError(
                    'pagination() must be called before execute()',
                    'INTERNAL_ERROR'
                )
            }

            // Drizzle's table type is a complex generic that can't be narrowed statically.
            const from = table

            // Calculate limit and offset based on pagination type
            let limit: number
            let offset: number
            let cursorValue: string | undefined
            const input = _pagination

            if ('cursor' in input && input.cursor !== undefined) {
                // Cursor-based pagination
                limit = validateLimit(input.limit)
                cursorValue = input.cursor
                // Decode cursor to get offset (simple base64 offset encoding)
                try {
                    const decoded = parseInt(
                        Buffer.from(cursorValue, 'base64').toString('utf-8'),
                        10
                    )
                    offset =
                        Number.isSafeInteger(decoded) && decoded >= 0
                            ? decoded
                            : 0
                } catch {
                    offset = 0
                }
            } else if ('page' in input && input.page !== undefined) {
                // Page-based pagination
                const pageSize =
                    'pageSize' in input && input.pageSize
                        ? input.pageSize
                        : input.limit
                limit = validateLimit(
                    pageSize,
                    'pageSize' in input && input.pageSize ? 'pageSize' : 'limit'
                )
                const page = validatePage(input.page)
                offset = (page - 1) * limit
                if (!Number.isSafeInteger(offset)) {
                    throw new BadRequestError(
                        'Invalid pagination page: page * pageSize overflows',
                        { field: 'page', value: input.page }
                    )
                }
            } else {
                // Offset-based pagination (default)
                limit = validateLimit(input.limit)
                offset = validateOffset(
                    'offset' in input && input.offset ? input.offset : 0
                )
            }

            // Build queries
            // The from() call is inherently dynamic — Drizzle's generic chain
            // types don't compose statically when the table is a type parameter.
            let dataQ = ensureDynamic(
                db.select().from(from as PgTable) as unknown as QueryChain<
                    InferSelectModel<TTable>[]
                >
            )
            let countQ = ensureDynamic(
                db
                    .select({ count: count() })
                    .from(from as PgTable) as unknown as QueryChain<
                    { count: number }[]
                >
            )

            if (_where) {
                dataQ = dataQ.where(_where)
                countQ = countQ.where(_where)
            }

            if (_orderBy) {
                dataQ = dataQ.orderBy(_orderBy)
            }

            dataQ = dataQ.limit(limit).offset(offset)

            // Execute queries
            const isCursorBased =
                'cursor' in _pagination && _pagination.cursor !== undefined
            const [data, totalResult] = await Promise.all([
                dataQ,
                isCursorBased ? Promise.resolve([{ count: 0 }]) : countQ, // Skip count for cursor-based
            ])

            const total = totalResult[0]?.count ?? 0
            const hasMore = data.length === limit

            // Build metadata based on pagination type
            if ('cursor' in _pagination) {
                // Cursor-based pagination metadata
                const nextOffset = offset + limit
                const prevOffset = Math.max(0, offset - limit)

                return {
                    data: data,
                    meta: {
                        limit,
                        hasMore,
                        nextCursor: hasMore
                            ? Buffer.from(nextOffset.toString()).toString(
                                  'base64'
                              )
                            : null,
                        prevCursor:
                            offset > 0
                                ? Buffer.from(prevOffset.toString()).toString(
                                      'base64'
                                  )
                                : null,
                    } as PaginationMeta<typeof _pagination>,
                }
            } else if (
                'page' in _pagination &&
                _pagination.page !== undefined
            ) {
                // Page-based pagination metadata
                const input = _pagination
                const page = input.page
                const totalPages = Math.ceil(total / limit)

                return {
                    data: data,
                    meta: {
                        total,
                        limit,
                        offset,
                        page,
                        pageSize: limit,
                        totalPages,
                        hasMore: page < totalPages,
                    },
                }
            } else {
                // Offset-based pagination metadata
                return {
                    data: data,
                    meta: {
                        total,
                        limit,
                        offset,
                        hasMore: offset + limit < total,
                    } as PaginationMeta<typeof _pagination>,
                }
            }
        },
    }

    return self
}
