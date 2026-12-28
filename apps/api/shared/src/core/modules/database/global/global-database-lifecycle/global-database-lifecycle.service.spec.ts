import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { GlobalDatabasePoolLifecycle } from './global-database-lifecycle.service'

describe('GlobalDatabasePoolLifecycle', () => {
    it('closes both Effect clients', async () => {
        const calls: string[] = []
        const closeMain = vi.fn(() =>
            Effect.sync(() => {
                calls.push('main')
            })
        )
        const closeBackground = vi.fn(() =>
            Effect.sync(() => {
                calls.push('background')
            })
        )

        await Effect.runPromise(
            new GlobalDatabasePoolLifecycle.live(
                closeMain,
                closeBackground
            ).onModuleDestroy()
        )

        expect(closeMain).toHaveBeenCalledTimes(1)
        expect(closeBackground).toHaveBeenCalledTimes(1)
        expect(calls).toEqual(expect.arrayContaining(['main', 'background']))
    })

    it('reports all close failures without throwing', async () => {
        const closeMain = vi.fn(() => Effect.die(new Error('main down')))
        const closeBackground = vi.fn(() => {
            throw new Error('background down')
        })

        await expect(
            Effect.runPromise(
                new GlobalDatabasePoolLifecycle.live(
                    closeMain,
                    closeBackground
                ).onModuleDestroy()
            )
        ).resolves.toBeUndefined()

        expect(closeMain).toHaveBeenCalledTimes(1)
        expect(closeBackground).toHaveBeenCalledTimes(1)
    })

    it('is a no-op when nothing was created', async () => {
        await expect(
            Effect.runPromise(
                new GlobalDatabasePoolLifecycle.live(
                    undefined
                ).onModuleDestroy()
            )
        ).resolves.toBeUndefined()
    })
})
