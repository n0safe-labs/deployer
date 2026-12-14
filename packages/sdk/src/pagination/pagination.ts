/**
 * Pagination helpers for the BFF's two list envelopes.
 *
 * The BFF does not have one list shape: `projects.list` returns
 * `{ items, total }`, `services.list` returns `{ data, meta: { total } }`,
 * `serviceBuild.runs` uses `{ runs, nextCursor }`, and the audit log walks
 * backwards with `beforeId`. Rather than wrap every procedure (and duplicate
 * its name), the helpers take the typed call as a callback: the contract still
 * types the input and output, and the helper only owns the loop.
 */

/** A list page that carries rows under `items` or `data`. */
export type PageLike<TItem = unknown> = {
    readonly items?: readonly TItem[] | undefined
    readonly data?: readonly TItem[] | undefined
    readonly total?: number | undefined
    readonly meta?: { readonly total?: number | undefined } | undefined
    readonly hasMore?: boolean | undefined
    readonly nextCursor?: unknown
}

/** The row type a page carries under `items`/`data`, when it carries one. */
export type PageItem<TPage> = TPage extends {
    readonly items?: readonly (infer TItem)[] | undefined
}
    ? TItem
    : TPage extends { readonly data?: readonly (infer TItem)[] | undefined }
      ? TItem
      : never

export type OffsetPaginationOptions<TPage, TItem = PageItem<TPage>> = {
    /** Rows requested per page. @default 100 */
    readonly pageSize?: number
    /** First offset. @default 0 */
    readonly startOffset?: number
    /** Safety stop; the default is unbounded. */
    readonly maxPages?: number
    /** Override when the rows are not under `items`/`data`. */
    readonly getItems?: (page: TPage) => readonly TItem[]
    /** Override the stop rule when the page says nothing the helper understands. */
    readonly hasMore?: (page: TPage, received: number) => boolean | undefined
}

export type CursorPaginationOptions<TPage, TCursor, TItem = PageItem<TPage>> = {
    /** Rows requested per page. @default 100 */
    readonly pageSize?: number
    /** First cursor; omit to let the server start at the newest page. */
    readonly startCursor?: TCursor
    /** Safety stop; the default is unbounded. */
    readonly maxPages?: number
    readonly getItems?: (page: TPage) => readonly TItem[]
    /** Override when the next cursor is not `page.nextCursor`. */
    readonly getNextCursor?: (page: TPage) => TCursor | null | undefined
}

const assertPageSize = (pageSize: number): void => {
    if (!Number.isInteger(pageSize) || pageSize < 1) {
        throw new TypeError('pagination: pageSize must be a positive integer.')
    }
}

function rowsOf<TPage, TItem>(
    page: TPage,
    getItems: ((page: TPage) => readonly TItem[]) | undefined
): readonly TItem[] {
    if (getItems !== undefined) return getItems(page)
    const rows =
        (page as { items?: readonly TItem[] }).items ??
        (page as { data?: readonly TItem[] }).data
    if (rows !== undefined) return rows
    throw new TypeError(
        'pagination: the page has no "items" or "data" rows; pass getItems.'
    )
}

const totalOf = (page: PageLike): number | undefined =>
    page.total ?? page.meta?.total

/**
 * Yield every page of an offset-paginated list.
 *
 * The stop rule is chosen from what the page actually reports, in order:
 * an explicit `hasMore` option, `page.hasMore`, `page.total`/`page.meta.total`,
 * then a short page. A page with no rows always ends the loop.
 */
export async function* paginateOffset<
    TPage extends object,
    TItem = PageItem<TPage>,
>(
    fetchPage: (offset: number, limit: number) => Promise<TPage>,
    options: OffsetPaginationOptions<TPage, TItem> = {}
): AsyncGenerator<TPage, void, undefined> {
    const pageSize = options.pageSize ?? 100
    assertPageSize(pageSize)
    const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY

    let offset = options.startOffset ?? 0
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
        const page = await fetchPage(offset, pageSize)
        yield page

        const received = rowsOf(page, options.getItems).length
        const nextOffset = offset + received
        const total = totalOf(page)
        const explicit = options.hasMore?.(page, received)
        const hasMore =
            explicit ??
            (page as PageLike).hasMore ??
            (total !== undefined ? nextOffset < total : received >= pageSize)

        if (!hasMore || received === 0) return
        offset = nextOffset
    }
}

/** Yield every row of an offset-paginated list. */
export async function* iterateOffset<
    TPage extends object,
    TItem = PageItem<TPage>,
>(
    fetchPage: (offset: number, limit: number) => Promise<TPage>,
    options: OffsetPaginationOptions<TPage, TItem> = {}
): AsyncGenerator<TItem, void, undefined> {
    for await (const page of paginateOffset(fetchPage, options)) {
        yield* rowsOf(page, options.getItems)
    }
}

/** Collect every row of an offset-paginated list. */
export async function collectOffset<
    TPage extends object,
    TItem = PageItem<TPage>,
>(
    fetchPage: (offset: number, limit: number) => Promise<TPage>,
    options: OffsetPaginationOptions<TPage, TItem> = {}
): Promise<TItem[]> {
    const rows: TItem[] = []
    for await (const item of iterateOffset(fetchPage, options)) {
        rows.push(item)
    }
    return rows
}

function nextCursorOf<TPage, TCursor>(
    page: TPage,
    getNextCursor: ((page: TPage) => TCursor | null | undefined) | undefined
): TCursor | null | undefined {
    if (getNextCursor !== undefined) return getNextCursor(page)
    return (page as PageLike).nextCursor as TCursor | null | undefined
}

const isExhaustedCursor = (cursor: unknown): boolean =>
    cursor === undefined ||
    cursor === null ||
    (typeof cursor === 'string' && cursor.length === 0)

/**
 * Yield every page of a cursor-paginated list.
 *
 * The loop ends when the page reports no next cursor, when it returns no rows,
 * or when the server hands back the cursor it was just given (a repeated page
 * would otherwise loop forever).
 */
export async function* paginateCursor<
    TPage extends object,
    TCursor,
    TItem = PageItem<TPage>,
>(
    fetchPage: (cursor: TCursor | undefined, limit: number) => Promise<TPage>,
    options: CursorPaginationOptions<TPage, TCursor, TItem> = {}
): AsyncGenerator<TPage, void, undefined> {
    const pageSize = options.pageSize ?? 100
    assertPageSize(pageSize)
    const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY

    let cursor: TCursor | undefined = options.startCursor
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
        const page = await fetchPage(cursor, pageSize)
        yield page

        const received = rowsOf(page, options.getItems).length
        const next = nextCursorOf(page, options.getNextCursor)
        if (
            received === 0 ||
            isExhaustedCursor(next) ||
            Object.is(next, cursor)
        ) {
            return
        }
        cursor = next as TCursor
    }
}

/** Yield every row of a cursor-paginated list. */
export async function* iterateCursor<
    TPage extends object,
    TCursor,
    TItem = PageItem<TPage>,
>(
    fetchPage: (cursor: TCursor | undefined, limit: number) => Promise<TPage>,
    options: CursorPaginationOptions<TPage, TCursor, TItem> = {}
): AsyncGenerator<TItem, void, undefined> {
    for await (const page of paginateCursor(fetchPage, options)) {
        yield* rowsOf(page, options.getItems)
    }
}

/** Collect every row of a cursor-paginated list. */
export async function collectCursor<
    TPage extends object,
    TCursor,
    TItem = PageItem<TPage>,
>(
    fetchPage: (cursor: TCursor | undefined, limit: number) => Promise<TPage>,
    options: CursorPaginationOptions<TPage, TCursor, TItem> = {}
): Promise<TItem[]> {
    const rows: TItem[] = []
    for await (const item of iterateCursor(fetchPage, options)) {
        rows.push(item)
    }
    return rows
}

/** The pagination helpers exposed on `client.pagination`. */
export const paginationHelpers = {
    offset: paginateOffset,
    cursor: paginateCursor,
    iterateOffset,
    iterateCursor,
    collectOffset,
    collectCursor,
} as const

export type PaginationHelpers = typeof paginationHelpers
