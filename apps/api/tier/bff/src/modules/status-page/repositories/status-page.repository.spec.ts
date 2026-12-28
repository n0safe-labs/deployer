import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { StatusPageProjectRepository } from './status-page.repository'

const secret = {
    get: () => Effect.succeed('platform-secret'),
    accepted: () => Effect.succeed([]),
} as unknown as PlatformSecret['Service']

function provide(clients: unknown) {
    return <A, E>(
        effect: Effect.Effect<A, E, ServiceClients | PlatformSecret>
    ) =>
        effect.pipe(
            Effect.provideService(
                ServiceClients,
                clients as unknown as ServiceClients['Service']
            ),
            Effect.provideService(PlatformSecret, secret)
        )
}

describe('StatusPageProjectRepository', () => {
    it('maps a failed project call to StorageFailure instead of a defect', async () => {
        const statusPageResolve = vi.fn(() =>
            Effect.fail(new Error('connection refused'))
        )
        const systemActorEffectFor = vi.fn(() => ({ statusPageResolve }))
        const exit = await Effect.runPromiseExit(
            new StatusPageProjectRepository.live()
                .read('status')
                .pipe(provide({ systemActorEffectFor }))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return

        // The Effect-native call keeps the service failure in the typed error channel.
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })

    it('does not query project for an empty slug', async () => {
        const statusPageResolve = vi.fn()
        const systemActorEffectFor = vi.fn(() => ({ statusPageResolve }))
        const view = await Effect.runPromise(
            new StatusPageProjectRepository.live()
                .read('   ')
                .pipe(provide({ systemActorEffectFor }))
        )

        expect(view).toBeNull()
        expect(systemActorEffectFor).not.toHaveBeenCalled()
        expect(statusPageResolve).not.toHaveBeenCalled()
    })

    it('reserves nothing for an empty address and never queries for it', async () => {
        const statusPageSlugTaken = vi.fn()
        const systemActorEffectFor = vi.fn(() => ({ statusPageSlugTaken }))
        const taken = await Effect.runPromise(
            new StatusPageProjectRepository.live()
                .slugTaken('   ', '11111111-1111-4111-8111-111111111111')
                .pipe(provide({ systemActorEffectFor }))
        )

        expect(taken).toBe(false)
        expect(systemActorEffectFor).not.toHaveBeenCalled()
        expect(statusPageSlugTaken).not.toHaveBeenCalled()
    })
})
