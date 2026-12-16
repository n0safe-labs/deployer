import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { AccessDirectoryService } from './access-directory.service'

function makeService(revokeSessions: ReturnType<typeof vi.fn>) {
    const service = new AccessDirectoryService.live()
    const provide = <A, E>(effect: Effect.Effect<A, E, IdentityReadsPort>) =>
        effect.pipe(
            Effect.provideService(IdentityReadsPort, {
                effect: { user: { revokeSessions } },
            } as unknown as IdentityReadsPort['Service'])
        )
    return { service, provide }
}

describe('AccessDirectoryService.revokeAllSessions', () => {
    it('forwards the revoke-all call to identity and returns the contract shape', async () => {
        const revokeSessions = vi.fn(() => Effect.succeed({ revoked: true }))
        const { service, provide } = makeService(revokeSessions)

        const answer = await Effect.runPromise(
            provide(service.revokeAllSessions('user-2'))
        )

        expect(revokeSessions).toHaveBeenCalledWith({
            params: { id: 'user-2' },
        })
        expect(answer).toEqual({ revoked: true })
    })

    it('propagates identity refusals (rank/step-up) instead of swallowing them', async () => {
        const refusal = new Error('step-up required')
        const revokeSessions = vi.fn(() => Effect.fail(refusal))
        const { service, provide } = makeService(revokeSessions)

        await expect(
            Effect.runPromise(
                Effect.flip(provide(service.revokeAllSessions('user-2')))
            )
        ).resolves.toBe(refusal)
    })
})
