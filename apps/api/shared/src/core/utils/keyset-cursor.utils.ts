/**
 * Keyset ("seek") paging over `(sortValue, id)`.
 *
 * A cursor is the last row already returned, encoded as an opaque token. The `id` is the
 * tie-break that makes the order total: two rows sharing a timestamp (or a status) still have
 * a strict order, so a page boundary between them can neither drop nor repeat a row. Offset
 * paging has no such guarantee — a row inserted or deleted before the offset shifts the page.
 */
export type KeysetCursor = {
    /** The sort field the cursor was minted for; a cursor from another sort is ignored, not misapplied. */
    sortBy: string
    /** The sort value of the last row, as text (ISO for dates). */
    value: string
    /** The row id. */
    id: string
}

export type KeysetPageOptions<T> = {
    sortBy: string
    sortDirection?: 'asc' | 'desc'
    cursor?: string
    getValue: (item: T) => string
    getId: (item: T) => string
}

export type KeysetPage<T> = {
    data: T[]
    meta: {
        total: number
        limit: number
        offset: number
        hasMore: boolean
        nextCursor: string | null
    }
}

export function encodeKeysetCursor(cursor: KeysetCursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

/** A malformed cursor is `null`, never a thrown request: the caller then keeps its offset path. */
export function decodeKeysetCursor(
    raw: string | null | undefined
): KeysetCursor | null {
    if (!raw) return null

    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(raw, 'base64url').toString('utf8')
        )
        if (typeof parsed !== 'object' || parsed === null) return null

        const { sortBy, value, id } = parsed as Record<string, unknown>
        if (
            typeof sortBy !== 'string' ||
            typeof value !== 'string' ||
            typeof id !== 'string' ||
            sortBy === '' ||
            value === '' ||
            id === ''
        ) {
            return null
        }

        return { sortBy, value, id }
    } catch {
        return null
    }
}

/** Whether `(value, id)` sorts strictly after the cursor tuple, in the list's own direction. */
export function isAfterKeysetCursor(
    value: string,
    id: string,
    cursor: KeysetCursor,
    direction: 'asc' | 'desc'
): boolean {
    let order = 0
    if (value === cursor.value) {
        if (id !== cursor.id) order = id > cursor.id ? 1 : -1
    } else {
        order = value > cursor.value ? 1 : -1
    }

    return direction === 'asc' ? order > 0 : order < 0
}

/**
 * The keyset options for a list already sorted by `input.sortBy`: the cursor applies to that
 * same sort field, and `id` breaks ties.
 */
export function keysetPageOptions<T>(
    input: {
        sortBy?: string
        sortDirection?: 'asc' | 'desc'
        cursor?: string
    },
    getValue: (item: T, sortBy: string) => string,
    getId: (item: T) => string,
    defaultSortBy = 'updatedAt'
): KeysetPageOptions<T> {
    const sortBy = input.sortBy ?? defaultSortBy

    return {
        sortBy,
        sortDirection: input.sortDirection,
        cursor: input.cursor,
        getValue: (item) => getValue(item, sortBy),
        getId,
    }
}

/**
 * The page after `options.cursor`, over an already sorted list. Returns `null` when the cursor
 * is absent, malformed, or minted for another sort field — the caller then pages by offset.
 */
export function paginateByKeyset<T>(
    items: T[],
    limit: number,
    offset: number,
    options: KeysetPageOptions<T>
): KeysetPage<T> | null {
    const cursor = decodeKeysetCursor(options.cursor)
    if (!cursor || cursor.sortBy !== options.sortBy) return null

    const direction = options.sortDirection === 'asc' ? 'asc' : 'desc'
    const remaining = items.filter((item) =>
        isAfterKeysetCursor(
            options.getValue(item),
            options.getId(item),
            cursor,
            direction
        )
    )
    const data = remaining.slice(0, limit)
    const last = data[data.length - 1]
    const hasMore = remaining.length > data.length

    return {
        data,
        meta: {
            total: items.length,
            limit,
            offset,
            hasMore,
            nextCursor:
                hasMore && last
                    ? encodeKeysetCursor({
                          sortBy: cursor.sortBy,
                          value: options.getValue(last),
                          id: options.getId(last),
                      })
                    : null,
        },
    }
}
