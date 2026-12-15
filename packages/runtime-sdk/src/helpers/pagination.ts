import { RuntimeAbortError, RuntimeProtocolError } from '../errors'

/** One cursor-paginated response page (`{ items, nextCursor }`). */
export type RuntimePage<T> = {
    readonly items: readonly T[]
    readonly nextCursor?: string | null | undefined
}

export type PaginateParams = {
    readonly cursor?: string | undefined
    readonly limit?: number | undefined
}

export type PaginateOptions = {
    readonly limit?: number | undefined
    readonly cursor?: string | undefined
    readonly maxPages?: number | undefined
    readonly signal?: AbortSignal | undefined
}

export type RuntimePageFetcher<T> = (
    params: PaginateParams
) => Promise<RuntimePage<T>> | RuntimePage<T>

function throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted === true) {
        throw new RuntimeAbortError('The pagination request was aborted.')
    }
}

/**
 * Iterate every item across cursor pages. `nextCursor` is opaque: it is passed
 * back unchanged until it is null/undefined, with a loop guard so a broken
 * server cannot pin the caller forever.
 */
export async function* paginate<T>(
    fetchPage: RuntimePageFetcher<T>,
    options: PaginateOptions = {}
): AsyncIterable<T> {
    if (
        options.maxPages !== undefined &&
        (!Number.isSafeInteger(options.maxPages) || options.maxPages < 1)
    ) {
        throw new TypeError('paginate: maxPages must be a positive integer.')
    }
    let cursor = options.cursor
    const seen = new Set<string>()
    let pageCount = 0
    for (;;) {
        throwIfAborted(options.signal)
        const params: PaginateParams = {
            ...(cursor === undefined ? {} : { cursor }),
            ...(options.limit === undefined ? {} : { limit: options.limit }),
        }
        const page = await fetchPage(params)
        throwIfAborted(options.signal)
        pageCount += 1
        for (const item of page.items) {
            throwIfAborted(options.signal)
            yield item
        }
        const next = page.nextCursor
        if (next === undefined || next === null || next === '') return
        if (next === cursor || seen.has(next)) {
            throw new RuntimeProtocolError({
                expectedVersion: '1',
                reason: 'repeated-cursor',
                message: `Paginate: the server repeated cursor "${next}".`,
            })
        }
        seen.add(next)
        cursor = next
        if (options.maxPages !== undefined && pageCount >= options.maxPages) {
            return
        }
    }
}

/** Collect every item from `paginate` into one array. */
export async function collectPages<T>(
    fetchPage: RuntimePageFetcher<T>,
    options: PaginateOptions = {}
): Promise<T[]> {
    const items: T[] = []
    for await (const item of paginate(fetchPage, options)) {
        items.push(item)
    }
    return items
}
