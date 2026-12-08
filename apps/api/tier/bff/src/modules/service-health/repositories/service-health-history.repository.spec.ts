import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { ServiceHealthHistoryRepository } from './service-health-history.repository'

const SERVICE_ID = 'ea51d504-a0c0-46a7-a855-3a96ce52b854'
const NOW = new Date('2026-12-08T12:00:00.000Z')

const UNKNOWN_WINDOW = {
    percentage: null,
    samples: 0,
    state: 'unknown' as const,
}

/**
 * A query builder whose every read resolves to no rows.
 *
 * The repository's queries differ only in their filters and aggregates, so an empty
 * store is the one fake that exercises all of them without pretending to be Drizzle.
 * The point is the mapping and the null-config rule, not SQL generation.
 */
function emptyQuery() {
    const query = {
        from: () => query,
        leftJoin: () => query,
        where: () => query,
        orderBy: () => query,
        limit: () => Promise.resolve([]),
        groupBy: () => Promise.resolve([]),
    }
    return query
}

function provide(db: unknown) {
    return Effect.provideService(DatabasePort, { db } as never)
}

describe('ServiceHealthHistoryRepository', () => {
    it('maps an empty store to an empty series and a null alert block', async () => {
        const select = vi.fn(() => emptyQuery())
        const selectDistinctOn = vi.fn(() => emptyQuery())

        const snapshot = await Effect.runPromise(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID, NOW)
                .pipe(provide({ select, selectDistinctOn }))
        )

        expect(select).toHaveBeenCalled()
        expect(snapshot).toEqual({
            history: {
                windowSeconds: 86_400,
                points: [],
                truncated: false,
            },
            uptime: {
                day: UNKNOWN_WINDOW,
                week: UNKNOWN_WINDOW,
                month: UNKNOWN_WINDOW,
            },
            lastProbe: null,
            alerting: null,
            environments: [],
        })
    })

    it('maps a database rejection to StorageFailure instead of a defect', async () => {
        const database = {
            select: () => {
                throw new Error('connection refused')
            },
        }
        const exit = await Effect.runPromiseExit(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID, NOW)
                .pipe(provide(database))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return

        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})
