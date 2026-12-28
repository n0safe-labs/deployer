import { Duration, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DeploymentQueueRepository } from './deployment-queue.repository'

/**
 * A database whose every query records whether another query is already in
 * flight; concurrent statements on one checked-out client show up as max > 1.
 */
const overlappingDatabase = () => {
    let active = 0
    let maxActive = 0
    const makeQuery = () => {
        const query = Effect.suspend(() => {
            active += 1
            maxActive = Math.max(maxActive, active)
            return Effect.sleep(Duration.millis(5)).pipe(
                Effect.as([] as unknown[]),
                Effect.ensuring(
                    Effect.sync(() => {
                        active -= 1
                    })
                )
            )
        }) as Effect.Effect<unknown[], never, never> & {
            from: () => unknown
            where: () => unknown
            orderBy: () => unknown
            limit: () => unknown
            offset: () => unknown
        }
        const same = () => query
        query.from = same
        query.where = same
        query.orderBy = same
        query.limit = same
        query.offset = same
        return query
    }
    return {
        database: { db: { select: () => makeQuery() } } as never,
        maxActive: () => maxActive,
    }
}

describe('DeploymentQueueRepository — serialized reads', () => {
    it('runs list page and count queries sequentially', async () => {
        const fake = overlappingDatabase()
        const repository = new DeploymentQueueRepository.live(fake.database)

        const result = await Effect.runPromise(
            repository.list({ limit: 10, offset: 0 })
        )

        expect(result).toEqual({ items: [], total: 0 })
        expect(fake.maxActive()).toBe(1)
    })

    it('runs listDeadLetters page and count queries sequentially', async () => {
        const fake = overlappingDatabase()
        const repository = new DeploymentQueueRepository.live(fake.database)

        const result = await Effect.runPromise(
            repository.listDeadLetters({ limit: 10, offset: 0 })
        )

        expect(result).toEqual({ items: [], total: 0 })
        expect(fake.maxActive()).toBe(1)
    })
})
