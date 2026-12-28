import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IncidentPostmortemRepository } from './incident-postmortem.repository'

const dialect = new PgDialect()
const whereSql = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

const postmortemRow = {
    id: '11111111-1111-4111-8111-111111111111',
    incidentId: 'service:22222222-2222-4222-8222-222222222222@1764547200000',
    resourceKey: 'service:22222222-2222-4222-8222-222222222222',
    organizationId: null,
    status: 'draft' as const,
    title: 'API outage',
    summary: 'summary',
    rootCause: 'cause',
    impact: null,
    detection: null,
    contributingFactors: [],
    lessons: [],
    timeline: [],
    createdBy: 'user-1',
    updatedBy: 'user-1',
    approvedBy: null,
    approvedAt: null,
    publishedAt: null,
    rowVersion: 2,
    createdAt: new Date('2026-02-01T00:00:00.000Z'),
    updatedAt: new Date('2026-02-01T00:01:00.000Z'),
}

const runWithDb = <A>(
    effect: Effect.Effect<A, unknown, DatabasePort>,
    db: unknown
) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

const repository = new IncidentPostmortemRepository.live()

describe('IncidentPostmortemRepository', () => {
    it('scopes the versioned update to the expected row version', async () => {
        let set: Record<string, unknown> = {}
        const where: unknown[] = []
        const chain = {
            update: () => chain,
            set: (value: Record<string, unknown>) => {
                set = value
                return chain
            },
            where: (fragment: unknown) => {
                where.push(fragment)
                return chain
            },
            returning: () => Effect.succeed([postmortemRow]),
        }

        const updated = await runWithDb(
            repository.update({
                id: postmortemRow.id,
                expectedRowVersion: 1,
                patch: { title: 'Updated' },
            }),
            chain
        )

        expect(updated?.title).toBe('API outage')
        expect(set.title).toBe('Updated')
        expect(set.updatedAt).toBeInstanceOf(Date)
        const query = whereSql(where[0])
        expect(query.sql).toMatch(/row_version/)
        expect(query.params).toContain(1)
    })

    it('answers null when the versioned update matches no row', async () => {
        const chain = {
            update: () => chain,
            set: () => chain,
            where: () => chain,
            returning: () => Effect.succeed([]),
        }

        await expect(
            runWithDb(
                repository.update({
                    id: postmortemRow.id,
                    expectedRowVersion: 99,
                    patch: { title: 'Stale' },
                }),
                chain
            )
        ).resolves.toBeNull()
    })

    it('reports whether deleting an action matched a row', async () => {
        const deletedChain = {
            delete: () => deletedChain,
            where: () => deletedChain,
            returning: () => Effect.succeed([{ id: 'action-1' }]),
        }
        const missingChain = {
            delete: () => missingChain,
            where: () => missingChain,
            returning: () => Effect.succeed([]),
        }
        const input = { postmortemId: postmortemRow.id, actionId: 'action-1' }

        await expect(
            runWithDb(repository.deleteAction(input), deletedChain)
        ).resolves.toEqual({ deleted: true })
        await expect(
            runWithDb(repository.deleteAction(input), missingChain)
        ).resolves.toEqual({ deleted: false })
    })
})
