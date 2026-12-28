import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformControlStore } from '../../platform-control/platform-control.store'
import { CoreEventStreamRepository } from './core-event-stream.repository'

import type { PlatformControlStoreShape } from '../../platform-control/platform-control.store'

const row = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'stream',
    namespace: 'ns',
    description: null,
    isActive: true,
    scope: 'global' as const,
    scopeId: null,
    filters: null,
    replayDefault: true,
    replayLimitDefault: 100,
    createdBy: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

function fakePlatformControlStore() {
    const listCoreEventStreams = vi.fn(() =>
        Effect.succeed({
            data: [row],
            meta: { total: 1, limit: 20, offset: 0, hasMore: false },
        })
    )
    const findCoreEventStreamById = vi.fn(() => Effect.succeed(row))
    const store = {
        listCoreEventStreams,
        findCoreEventStreamById,
    } as unknown as PlatformControlStoreShape
    return { store, listCoreEventStreams, findCoreEventStreamById }
}

describe('CoreEventStreamRepository over PlatformControlStore', () => {
    it('lists and maps streams from the control store', async () => {
        const { store, listCoreEventStreams } = fakePlatformControlStore()
        const repository = new CoreEventStreamRepository.live()
        const input = { limit: 20, offset: 0 }

        const page = await Effect.runPromise(
            repository
                .findMany(input)
                .pipe(Effect.provideService(PlatformControlStore, store))
        )

        expect(page.data).toHaveLength(1)
        expect(page.data[0]?.id).toBe(row.id)
        expect(page.data[0]?.createdAt).toBe('2026-01-01T00:00:00.000Z')
        expect(page.meta).toEqual({
            total: 1,
            limit: 20,
            offset: 0,
            hasMore: false,
        })
        expect(listCoreEventStreams).toHaveBeenCalledWith(input)
    })

    it('finds and maps a stream by id from the control store', async () => {
        const { store, findCoreEventStreamById } = fakePlatformControlStore()
        const repository = new CoreEventStreamRepository.live()

        const stream = await Effect.runPromise(
            repository
                .findById(row.id)
                .pipe(Effect.provideService(PlatformControlStore, store))
        )

        expect(stream?.id).toBe(row.id)
        expect(stream?.updatedAt).toBe('2026-01-01T00:00:00.000Z')
        expect(findCoreEventStreamById).toHaveBeenCalledWith(row.id)
    })
})
