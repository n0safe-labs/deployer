import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '../modules/auth/system-actor/system-actor'

import {
    healthInternalToken,
    healthInternalTokenWithSecret,
} from './health-internal-token'

const withPlatformSecret =
    (secret: string | null) =>
    <A, E>(effect: Effect.Effect<A, E, PlatformSecret>) =>
        Effect.provideService(effect, PlatformSecret, {
            get: () => Effect.succeed(secret),
            accepted: () =>
                Effect.succeed(
                    secret === null || secret === '' ? [] : [secret]
                ),
        })

const failureMessage = async (effect: Effect.Effect<string, Error>) => {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    return Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : ''
}

describe('healthInternalToken', () => {
    it('fails closed when the platform secret is null or empty', async () => {
        for (const secret of [null, '']) {
            for (const effect of [
                healthInternalToken({ source: 'svc-bff' }).pipe(
                    withPlatformSecret(secret)
                ),
                healthInternalTokenWithSecret({
                    secret,
                    source: 'svc-bff',
                }),
            ]) {
                expect(await failureMessage(effect)).toBe(
                    'Error: the platform secret is not configured, so health cannot be asked for probe history'
                )
            }
        }
    })

    it('signs a claim addressed to health that carries either asking service', async () => {
        const now = new Date('2026-12-08T12:00:00.000Z')

        for (const source of ['svc-identity', 'svc-bff'] as const) {
            const token = await Effect.runPromise(
                healthInternalToken({
                    source,
                    now: () => now,
                }).pipe(withPlatformSecret('s3cret'))
            )

            const claim = verifySystemActorClaim(
                token,
                's3cret',
                'health',
                now
            )
            expect(claim).not.toBeNull()
            expect(claim?.aud).toBe('health')
            expect(claim?.source).toBe(source)
        }
    })

    it('signs a claim another audience or another secret cannot use', async () => {
        const token = await Effect.runPromise(
            healthInternalToken({ source: 'svc-bff' }).pipe(
                withPlatformSecret('s3cret')
            )
        )

        expect(verifySystemActorClaim(token, 's3cret', 'identity')).toBeNull()
        expect(verifySystemActorClaim(token, 'other', 'health')).toBeNull()
    })

    it('signs a claim from a secret already in hand through the pure variant', async () => {
        const now = new Date('2026-12-08T12:00:00.000Z')

        const token = await Effect.runPromise(
            healthInternalTokenWithSecret({
                secret: 's3cret',
                source: 'svc-identity',
                now: () => now,
            })
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'health', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('health')
        expect(claim?.source).toBe('svc-identity')
    })
})
