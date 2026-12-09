import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { StatusPageProjectRepository } from './status-page.repository'

function provide(db: unknown) {
    return Effect.provideService(DatabasePort, { db } as never)
}

describe('StatusPageProjectRepository', () => {
    it('maps a database rejection to StorageFailure instead of a defect', async () => {
        const database = {
            select: () => {
                throw new Error('connection refused')
            },
        }
        const exit = await Effect.runPromiseExit(
            new StatusPageProjectRepository.live()
                .read('status')
                .pipe(provide(database))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return

        // `Effect.promise` used to turn this into a defect (an unhandled 500); the
        // storage wrapper keeps it in the typed error channel.
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })

    it('does not query the store for an empty slug', async () => {
        const select = vi.fn()
        const view = await Effect.runPromise(
            new StatusPageProjectRepository.live()
                .read('   ')
                .pipe(provide({ select }))
        )

        expect(view).toBeNull()
        expect(select).not.toHaveBeenCalled()
    })

    it('reserves nothing for an empty address and never queries for it', async () => {
        const select = vi.fn()
        const taken = await Effect.runPromise(
            new StatusPageProjectRepository.live()
                .slugTaken('   ', '11111111-1111-4111-8111-111111111111')
                .pipe(provide({ select }))
        )

        expect(taken).toBe(false)
        expect(select).not.toHaveBeenCalled()
    })
})
