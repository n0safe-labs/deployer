import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    PAGINATION_MAX_LIMIT,
    listBuilder,
    type PaginationInput,
} from './drizzle-filter.utils'

import type { GlobalDatabase as Database } from '../../modules/database/services/global-database.service'

/**
 * Drizzle's chain is only used for its shape here: each terminal Effect resolves to the
 * rows the test supplies, while `limit`/`offset` are captured to prove what would have
 * been interpolated into SQL.
 */
function fakeDatabase(rows: unknown[] = []) {
    const captured: { limit?: number; offset?: number } = {}

    const chain = Object.assign(Effect.succeed(rows), {
        $dynamic: () => chain,
        from: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: (limit: number) => {
            captured.limit = limit
            return chain
        },
        offset: (offset: number) => {
            captured.offset = offset
            return chain
        },
    })

    return {
        db: { select: () => chain } as unknown as Database,
        captured,
    }
}

function executeEffect(
    pagination: PaginationInput,
    rows: unknown[] = []
) {
    const { db, captured } = fakeDatabase(rows)
    const effect = listBuilder(null)
        .pagination(pagination)
        .execute(db, {} as never)
    return { effect, captured }
}

async function execute(
    pagination: PaginationInput,
    rows: unknown[] = []
): Promise<{ meta: unknown; captured: { limit?: number; offset?: number } }> {
    const { effect, captured } = executeEffect(pagination, rows)
    const result = await Effect.runPromise(effect)
    return { meta: result.meta, captured }
}

async function failureOf(pagination: PaginationInput) {
    const { effect } = executeEffect(pagination)
    return Effect.runPromise(Effect.flip(effect))
}

describe('listBuilder filter targets', () => {
    it('refuses a resolver that does not implement the contract operator', () => {
        // Returning `undefined` for an advertised operator used to drop the
        // condition and widen the result silently.
        expect(() =>
            listBuilder({ name: { operator: 'like', value: 'api' } }).filter({
                name: () => undefined,
            })
        ).toThrow(/does not implement operator "like"/)
    })
})

describe('listBuilder pagination validation', () => {
    it('rejects a negative offset with a typed 400 instead of a Postgres 2201X', async () => {
        await expect(
            failureOf({ limit: 10, offset: -1 })
        ).resolves.toMatchObject({
            code: 'BAD_REQUEST',
            httpStatus: 400,
        })
    })

    it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY, 1.5])(
        'rejects an invalid limit (%s) with a typed 400',
        async (limit) => {
            await expect(
                failureOf({ limit, offset: 0 })
            ).resolves.toMatchObject({
                code: 'BAD_REQUEST',
                httpStatus: 400,
            })
        }
    )

    it.each([0, -1, Number.NaN, 2.5])(
        'rejects an invalid page (%s) with a typed 400',
        async (page) => {
            await expect(
                failureOf({ limit: 10, page })
            ).resolves.toMatchObject({
                code: 'BAD_REQUEST',
                httpStatus: 400,
            })
        }
    )

    it('rejects a negative pageSize with a typed 400', async () => {
        await expect(
            failureOf({ limit: 10, page: 2, pageSize: -20 })
        ).resolves.toMatchObject({ code: 'BAD_REQUEST', httpStatus: 400 })
    })

    it('clamps an oversized limit to the configured maximum', async () => {
        const { meta, captured } = await execute({
            limit: PAGINATION_MAX_LIMIT * 50,
            offset: 0,
        })

        expect(captured.limit).toBe(PAGINATION_MAX_LIMIT)
        expect(meta).toMatchObject({ limit: PAGINATION_MAX_LIMIT })
    })

    it('clamps an oversized pageSize and keeps the derived offset consistent', async () => {
        const { meta, captured } = await execute({
            limit: 10,
            page: 3,
            pageSize: PAGINATION_MAX_LIMIT * 10,
        })

        expect(captured).toMatchObject({
            limit: PAGINATION_MAX_LIMIT,
            offset: PAGINATION_MAX_LIMIT * 2,
        })
        expect(meta).toMatchObject({
            limit: PAGINATION_MAX_LIMIT,
            pageSize: PAGINATION_MAX_LIMIT,
            page: 3,
        })
    })

    it('accepts a valid offset window unchanged', async () => {
        const { meta, captured } = await execute({ limit: 25, offset: 50 })

        expect(captured).toMatchObject({ limit: 25, offset: 50 })
        expect(meta).toMatchObject({ limit: 25, offset: 50 })
    })
})
