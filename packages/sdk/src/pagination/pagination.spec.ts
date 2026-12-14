import { describe, expect, it } from 'vitest'

import {
    collectCursor,
    collectOffset,
    iterateCursor,
    paginateCursor,
    paginateOffset,
} from './pagination'

type Row = { readonly id: number }

describe('offset pagination', () => {
    it('walks items/total until the total is reached', async () => {
        const rows: Row[] = [{ id: 1 }, { id: 2 }, { id: 3 }]
        const offsets: number[] = []

        const collected = await collectOffset(
            async (offset, limit) => {
                offsets.push(offset)
                return {
                    items: rows.slice(offset, offset + limit),
                    total: rows.length,
                }
            },
            { pageSize: 2 }
        )

        expect(collected).toEqual(rows)
        expect(offsets).toEqual([0, 2])
    })

    it('understands the services list envelope (data + meta.total)', async () => {
        const rows: Row[] = [{ id: 1 }, { id: 2 }, { id: 3 }]
        const pages: number[] = []

        for await (const page of paginateOffset(
            async (offset, limit) => {
                pages.push(offset)
                return {
                    data: rows.slice(offset, offset + limit),
                    meta: { total: rows.length },
                }
            },
            { pageSize: 2 }
        )) {
            expect(page.data).toHaveLength(offsetZeroOrLast(pages.length))
        }

        expect(pages).toEqual([0, 2])
    })

    it('stops on a short page when the server reports no total', async () => {
        const offsets: number[] = []
        const collected = await collectOffset(
            async (offset, limit) => {
                offsets.push(offset)
                const data = [0, 1, 2, 3, 4]
                    .map((id) => ({ id }))
                    .slice(offset, offset + limit)
                return { items: data }
            },
            { pageSize: 2 }
        )

        expect(collected.map((row) => row.id)).toEqual([0, 1, 2, 3, 4])
        expect(offsets).toEqual([0, 2, 4])
    })

    it('honours maxPages as a safety stop', async () => {
        const pages: number[] = []
        for await (const page of paginateOffset(
            async (offset, _limit) => {
                pages.push(offset)
                return {
                    items: [{ id: offset }],
                    total: 100,
                }
            },
            { pageSize: 1, maxPages: 3 }
        )) {
            expect(page.items).toHaveLength(1)
        }
        expect(pages).toEqual([0, 1, 2])
    })

    it('supports a custom rows accessor and hasMore override', async () => {
        const offsets: number[] = []
        const collected = await collectOffset<
            { runs: Row[]; nextCursor: string | null },
            Row
        >(
            async (offset, limit) => {
                offsets.push(offset)
                return {
                    runs: Array.from({ length: limit }, (_, index) => ({
                        id: offset + index,
                    })),
                    nextCursor: offset === 0 ? 'more' : null,
                }
            },
            {
                pageSize: 2,
                getItems: (page) => page.runs,
                hasMore: (page) => page.nextCursor !== null,
            }
        )

        expect(collected.map((row) => row.id)).toEqual([0, 1, 2, 3])
        expect(offsets).toEqual([0, 2])
    })

    it('requires an accessor when the page has neither items nor data', async () => {
        await expect(
            collectOffset(async () => ({ runs: [{ id: 1 }] }), {
                pageSize: 1,
            })
        ).rejects.toThrow(/no "items" or "data"/u)
    })
})

describe('cursor pagination', () => {
    it('walks nextCursor until it is null', async () => {
        const cursors: (string | undefined)[] = []
        const collected = await collectCursor<
            { runs: Row[]; nextCursor: string | null },
            string,
            Row
        >(
            async (cursor) => {
                cursors.push(cursor)
                if (cursor === undefined) {
                    return {
                        runs: [{ id: 1 }, { id: 2 }],
                        nextCursor: 'page-2',
                    }
                }
                return {
                    runs: [{ id: 3 }],
                    nextCursor: null,
                }
            },
            {
                pageSize: 2,
                getItems: (page) => page.runs,
                getNextCursor: (page) => page.nextCursor,
            }
        )

        expect(collected.map((row) => row.id)).toEqual([1, 2, 3])
        expect(cursors).toEqual([undefined, 'page-2'])
    })

    it('stops when a server repeats the cursor it was given', async () => {
        const pages: number[] = []
        for await (const page of paginateCursor<
            { items: Row[]; nextCursor: string },
            string,
            Row
        >(
            async (cursor) => {
                pages.push(cursor === undefined ? 0 : 1)
                return {
                    items: [{ id: 1 }],
                    nextCursor: cursor ?? 'same',
                }
            },
            { pageSize: 1 }
        )) {
            expect(page.items).toHaveLength(1)
        }

        expect(pages).toEqual([0, 1])
    })

    it('iterates rows lazily and can stop early', async () => {
        const seen: number[] = []
        for await (const row of iterateCursor<
            { items: Row[]; nextCursor: string | null },
            string,
            Row
        >(
            async (cursor) => ({
                items:
                    cursor === undefined ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }],
                nextCursor: cursor === undefined ? 'next' : null,
            }),
            { pageSize: 2 }
        )) {
            seen.push(row.id)
            if (seen.length === 2) break
        }

        expect(seen).toEqual([1, 2])
    })
})

function offsetZeroOrLast(pageNumber: number): number {
    return pageNumber === 1 ? 2 : 1
}
