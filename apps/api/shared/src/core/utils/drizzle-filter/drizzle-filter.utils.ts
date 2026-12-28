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
 *         // Common case: the contract's operator is applied generically.
 *         email: user.email,
 *         // Custom predicate: a relation, a JSON path, a computed expression.
 *         memberId: ({ value }) =>
 *             or(
 *                 eq(project.ownerId, value),
 *                 exists(db.select(...).from(collaborators)...),
 *             ),
 *     })
 *     .order(input.sortBy, input.sortDirection, {
 *         name: user.name, email: user.email, createdAt: user.createdAt,
 *     }, user.createdAt)
 *     .pagination({ limit: input.limit, offset: input.offset })
 *     .execute(db, user)
 * ```
 *
 * Every field of the input filter must appear in the map; adding a filter to
 * the contract breaks the query until it is mapped. A resolver that does not
 * implement the advertised operator throws instead of dropping the condition.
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
    inArray,
    notInArray,
    isNull,
    isNotNull,
    arrayContains,
    exists,
    notExists,
    type AnyColumn,
    type SQL,
    type InferSelectModel,
} from 'drizzle-orm'
import { Effect } from 'effect'

import { AppError, BadRequestError } from '@n0safe-labs/errors'
import { isRecord } from '@n0safe-labs/type-guards'

import type { FilterOperator } from '@deployer/orpc-utils'

import type { GlobalDatabase as Database } from '../../modules/database/services/global-database.service'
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
 * Apply one contract operator to a column — the ONE implementation every
 * filter target shares.
 *
 * Exhaustive over `FilterOperator`: a new operator cannot be added to the
 * contract without being implemented here.
 */
export function applyFilterOperator(
    column: AnyColumn,
    operator: FilterOperator,
    value: unknown
): SQL {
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
            return arrayContains(column, value as never)
        default: {
            const unknownOperator: never = operator
            throw new AppError(
                `Unsupported filter operator: ${String(unknownOperator)}`,
                'INTERNAL_ERROR'
            )
        }
    }
}

/**
 * A correlated EXISTS over another table — a subquery without raw SQL.
 *
 * Use it as a custom filter target when the contract field lives on a relation:
 *
 * ```ts
 * memberId: ({ value }) =>
 *     or(
 *         eq(projects.ownerId, value),
 *         existsIn(db, projectCollaborators, and(
 *             eq(projectCollaborators.projectId, projects.id),
 *             eq(projectCollaborators.userId, value),
 *         )),
 *     )
 * ```
 *
 * The `where` clause receives the outer query's columns, so it stays correlated.
 */
export function existsIn(
    db: Database,
    table: PgTable,
    where: SQL | undefined
): SQL | undefined {
    return where === undefined
        ? undefined
        : exists(db.select().from(table).where(where))
}

/** The inverse of `existsIn`. */
export function notExistsIn(
    db: Database,
    table: PgTable,
    where: SQL | undefined
): SQL | undefined {
    return where === undefined
        ? undefined
        : notExists(db.select().from(table).where(where))
}

/** The `{ operator, value }` entry for one field, enriched with bound helpers. */
export type FilterEntry<TEntry> = TEntry & { common: CommonOperators }

/**
 * A filter field is either a column — the common case, where the contract's own
 * operator is applied generically — or a custom predicate (relation, JSON path,
 * computed expression).
 */
export type FilterTarget<TEntry> =
    AnyColumn | ((entry: FilterEntry<TEntry>) => SQL | undefined)

/**
 * Per-field resolver map.
 *
 * Every non-logical field of the contract's filter is REQUIRED: adding a field
 * to the contract is a compile error until the query maps it to a column or a
 * resolver, so a contract field can no longer be accepted and silently ignored.
 */
export type FilterResolvers<TFilter> = {
    [K in Exclude<keyof TFilter, '_and' | '_or'>]-?: FilterTarget<
        NonNullable<TFilter[K]>
    >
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
        FilterTarget<never>,
    ][]
    const filterRecord: Record<string, unknown> = isRecord(filter) ? filter : {}
    for (const [key, target] of resolverEntries) {
        const entry = filterRecord[key]
        if (entry != null) {
            const entryValue = Reflect.get(entry, 'value') as unknown
            const enriched = Object.assign({}, entry, {
                common: createCommonOperators(entryValue),
            })
            const resolved =
                typeof target === 'function'
                    ? target(enriched as never)
                    : applyFilterOperator(
                          target,
                          (entry as { operator: FilterOperator }).operator,
                          entryValue
                      )
            if (resolved === undefined) {
                // A resolver that does not implement the operator the contract
                // advertised would otherwise drop the condition and widen the
                // result silently.
                throw new AppError(
                    `Filter field "${key}" does not implement operator "${String(
                        (entry as { operator?: unknown }).operator
                    )}"`,
                    'INTERNAL_ERROR'
                )
            }
            parts.push(resolved)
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

/**
 * Resolve a contract filter to a WHERE clause, using the same targets
 * `listBuilder.filter()` would use. For `count`-only reads that do not need a
 * page of rows.
 */
export function buildFilterCondition<TFilter extends Record<string, unknown>>(
    filter: TFilter | undefined | null,
    resolvers: FilterResolvers<TFilter>
): SQL | undefined {
    return resolveFilter(filter, resolvers)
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

type DynamicCapableQuery = {
    $dynamic?: () => DynamicCapableQuery
}

type QueryChain<TResult> = {
    where(condition: SQL): QueryChain<TResult>
    orderBy(order: SQL): QueryChain<TResult>
    limit(limit: number): QueryChain<TResult>
    offset(offset: number): QueryChain<TResult>
} & DynamicCapableQuery &
    Effect.Effect<TResult>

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
function validateLimit(
    value: number,
    field = 'limit'
): Effect.Effect<number, BadRequestError> {
    if (!Number.isSafeInteger(value) || value < 1) {
        return Effect.fail(
            new BadRequestError(
                `Invalid pagination ${field}: expected a positive integer`,
                { field, value }
            )
        )
    }
    return Effect.succeed(Math.min(value, PAGINATION_MAX_LIMIT))
}

/** An offset is a non-negative safe integer; a negative one is a 400, not a Postgres `2201X`. */
function validateOffset(
    value: number,
    field = 'offset'
): Effect.Effect<number, BadRequestError> {
    if (!Number.isSafeInteger(value) || value < 0) {
        return Effect.fail(
            new BadRequestError(
                `Invalid pagination ${field}: expected a non-negative integer`,
                { field, value }
            )
        )
    }
    return Effect.succeed(value)
}

/** A page is 1-based; page 0 would produce a negative `OFFSET`. */
function validatePage(
    value: number
): Effect.Effect<number, BadRequestError> {
    if (!Number.isSafeInteger(value) || value < 1) {
        return Effect.fail(
            new BadRequestError(
                'Invalid pagination page: expected an integer greater than or equal to 1',
                { field: 'page', value }
            )
        )
    }
    return Effect.succeed(value)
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
                ): Effect.Effect<
                    {
                        data: InferSelectModel<TTable>[]
                        meta: PaginationMeta<TInput>
                    },
                    AppError
                >
            }
        },

        /**
         * Execute both data + count queries in parallel.
         * Returns `{ data, meta }` where meta format depends on pagination type.
         */
        execute<TTable extends PgTable>(
            db: Database,
            table: TTable
        ): Effect.Effect<
            {
                data: InferSelectModel<TTable>[]
                meta: PaginationMeta<PaginationInput>
            },
            AppError
        > {
            const pagination = _pagination
            const where = _where
            const orderBy = _orderBy
            return Effect.gen(function* () {
                if (!pagination) {
                    return yield* Effect.fail(
                        new AppError(
                            'pagination() must be called before execute()',
                            'INTERNAL_ERROR'
                        )
                    )
                }

                // Drizzle's table type is a complex generic that can't be narrowed statically.
                const from = table

                // Calculate limit and offset based on pagination type
                let limit: number
                let offset: number
                let cursorValue: string | undefined
                const input = pagination

                if ('cursor' in input && input.cursor !== undefined) {
                    // Cursor-based pagination
                    limit = yield* validateLimit(input.limit)
                    cursorValue = input.cursor
                    // Decode cursor to get offset (simple base64 offset encoding)
                    try {
                        const decoded = parseInt(
                            Buffer.from(cursorValue, 'base64').toString(
                                'utf-8'
                            ),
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
                    limit = yield* validateLimit(
                        pageSize,
                        'pageSize' in input && input.pageSize
                            ? 'pageSize'
                            : 'limit'
                    )
                    const page = yield* validatePage(input.page)
                    offset = (page - 1) * limit
                    if (!Number.isSafeInteger(offset)) {
                        return yield* Effect.fail(
                            new BadRequestError(
                                'Invalid pagination page: page * pageSize overflows',
                                { field: 'page', value: input.page }
                            )
                        )
                    }
                } else {
                    // Offset-based pagination (default)
                    limit = yield* validateLimit(input.limit)
                    offset = yield* validateOffset(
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

                if (where) {
                    dataQ = dataQ.where(where)
                    countQ = countQ.where(where)
                }

                if (orderBy) {
                    dataQ = dataQ.orderBy(orderBy)
                }

                dataQ = dataQ.limit(limit).offset(offset)

                // Execute queries
                const isCursorBased =
                    'cursor' in pagination && pagination.cursor !== undefined
                const [data, totalResult] = yield* Effect.all([
                    dataQ,
                    isCursorBased
                        ? Effect.succeed([{ count: 0 }])
                        : countQ, // Skip count for cursor-based
                ])

                const total = totalResult[0]?.count ?? 0
                const hasMore = data.length === limit

                // Build metadata based on pagination type
                if ('cursor' in pagination) {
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
                        } as PaginationMeta<typeof pagination>,
                    }
                } else if (
                    'page' in pagination &&
                    pagination.page !== undefined
                ) {
                    // Page-based pagination metadata
                    const page = pagination.page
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
                        } as PaginationMeta<typeof pagination>,
                    }
                }
            })
        },
    }

    return self
}
