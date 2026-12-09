import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IncidentRepository } from './incident.repository'

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'

const dialect = new PgDialect()
const whereSql = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

/**
 * A stand-in for the Drizzle handle: it records the `.where(...)` fragment and answers the rows the
 * test decides, so the filter can be asserted without a database.
 */
function makeFakeDb(rows: readonly unknown[] = []) {
    const where: unknown[] = []
    const chain = {
        select: () => chain,
        from: () => chain,
        where: (fragment: unknown) => {
            where.push(fragment)
            return chain
        },
        orderBy: () => chain,
        limit: () => Promise.resolve(rows),
    }
    return { db: chain, where }
}

const listRows = (
    input: {
        readonly since: string | null
        readonly serviceIds?: readonly string[]
    },
    db: unknown
) =>
    Effect.runPromise(
        new IncidentRepository.live()
            .listRows(input)
            .pipe(Effect.provideService(DatabasePort, { db } as never))
    )

const campaignRow = (index: number) => ({
    id: `row-${String(index)}`,
    channelId: 'channel-1',
    resourceKey: `service:11111111-1111-4111-8111-111111111111`,
    eventType: 'deployment.failed',
    state: 'open' as const,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    notifyCount: 1,
})

describe('IncidentRepository.listRows tenant scope', () => {
    it('reads no rows at all for a page that publishes no service', async () => {
        const select = vi.fn(() => {
            throw new Error('an empty scope must not query')
        })

        const result = await listRows(
            { since: null, serviceIds: [] },
            { select }
        )

        expect(result).toEqual({ rows: [], truncated: false })
        expect(select).not.toHaveBeenCalled()
    })

    it('keeps only incidents whose resource key names one of the given services', async () => {
        const { db, where } = makeFakeDb()

        await listRows(
            {
                since: '2026-12-01T00:00:00.000Z',
                serviceIds: [SERVICE_A, SERVICE_B],
            },
            db
        )

        const query = whereSql(where[0])
        expect(query.sql).toMatch(/resource_key[\s\S]*\bin\b/i)
        expect(query.params).toEqual(
            expect.arrayContaining([
                `service:${SERVICE_A}`,
                `service:${SERVICE_B}`,
            ])
        )
        // The window is a separate predicate: scoping the page must not widen it.
        expect(query.sql).toMatch(/created_at[\s\S]*>=/i)
    })

    it('says the page was truncated when the store hit its row cap', async () => {
        const { db } = makeFakeDb(
            Array.from({ length: 2_000 }, (_, index) => campaignRow(index))
        )

        const result = await listRows({ since: null }, db)

        expect(result.rows).toHaveLength(2_000)
        expect(result.truncated).toBe(true)
    })

    it('does not claim truncation below the cap', async () => {
        const { db } = makeFakeDb([campaignRow(0)])

        const result = await listRows({ since: null }, db)

        expect(result.rows).toHaveLength(1)
        expect(result.truncated).toBe(false)
    })
})
