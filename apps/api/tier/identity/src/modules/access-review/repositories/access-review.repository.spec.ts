import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AccessReviewRepository } from './access-review.repository'

const runWithDb = <A>(
    effect: Effect.Effect<A, unknown, DatabasePort>,
    db: unknown
) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

const repository = new AccessReviewRepository.live()

const subjectRow = {
    id: '11111111-1111-4111-8111-111111111111',
    campaignId: '22222222-2222-4222-8222-222222222222',
    campaignName: 'Q4 owners',
    campaignStatus: 'active' as const,
    subjectLabel: 'Ada Lovelace',
    grantKind: 'role_grant' as const,
    grantRef: { role: 'admin' },
    grantSnapshot: { role: 'admin' },
    decision: 'keep' as const,
    decidedBy: 'u-admin',
    decidedAt: new Date('2026-12-10T00:00:00.000Z'),
    note: null,
    appliedAt: null,
    applyError: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
}

describe('AccessReviewRepository reads', () => {
    it('returns subject rows with ISO date fields', async () => {
        const chain = {
            select: () => chain,
            from: () => chain,
            innerJoin: () => chain,
            where: () => chain,
            orderBy: () => chain,
            limit: () => Effect.succeed([subjectRow]),
        }

        const result = await runWithDb(
            repository.readSubjectRows({ userId: 'u-1', limit: 500 }),
            chain
        )

        expect(result.rows).toHaveLength(1)
        expect(result.rows[0]).toMatchObject({
            id: subjectRow.id,
            decidedAt: '2026-12-10T00:00:00.000Z',
            appliedAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
        })
    })

    it('reports whether an open review names the subject', async () => {
        const withRow = {
            select: () => withRow,
            from: () => withRow,
            innerJoin: () => withRow,
            where: () => withRow,
            limit: () => Effect.succeed([{ id: subjectRow.id }]),
        }
        const empty = {
            select: () => empty,
            from: () => empty,
            innerJoin: () => empty,
            where: () => empty,
            limit: () => Effect.succeed([]),
        }

        await expect(
            runWithDb(
                repository.openReviewForSubject({ userId: 'u-1' }),
                withRow
            )
        ).resolves.toEqual({ open: true })
        await expect(
            runWithDb(
                repository.openReviewForSubject({ userId: 'u-1' }),
                empty
            )
        ).resolves.toEqual({ open: false })
    })
})
