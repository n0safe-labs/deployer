import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '../modules/auth/system-actor/system-actor'

import {
    runtimeInternalToken,
    runtimeInternalTokenWithSecret,
} from './runtime-internal-token'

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

describe('runtimeInternalToken', () => {
    it('fails closed when the platform secret is null or empty', async () => {
        for (const secret of [null, '']) {
            for (const effect of [
                runtimeInternalToken({ source: 'svc-bff' }).pipe(
                    withPlatformSecret(secret)
                ),
                runtimeInternalTokenWithSecret({
                    secret,
                    source: 'svc-bff',
                }),
            ]) {
                expect(await failureMessage(effect)).toBe(
                    'Error: the platform secret is not configured, so runtime cannot be asked for internal reads'
                )
            }
        }
    })

    it('signs a claim addressed to runtime that carries the asking service', async () => {
        const now = new Date('2026-12-16T12:00:00.000Z')

        const token = await Effect.runPromise(
            runtimeInternalToken({
                source: 'svc-bff',
                now: () => now,
            }).pipe(withPlatformSecret('s3cret'))
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'runtime', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('runtime')
        expect(claim?.source).toBe('svc-bff')
    })

    it('signs a claim another audience or another secret cannot use', async () => {
        const token = await Effect.runPromise(
            runtimeInternalToken({ source: 'svc-bff' }).pipe(
                withPlatformSecret('s3cret')
            )
        )

        expect(verifySystemActorClaim(token, 's3cret', 'project')).toBeNull()
        expect(verifySystemActorClaim(token, 's3cret', 'health')).toBeNull()
        expect(verifySystemActorClaim(token, 'other', 'runtime')).toBeNull()
    })

    it('signs a claim from a secret already in hand through the pure variant', async () => {
        const now = new Date('2026-12-16T12:00:00.000Z')

        const token = await Effect.runPromise(
            runtimeInternalTokenWithSecret({
                secret: 's3cret',
                source: 'svc-bff',
                now: () => now,
            })
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'runtime', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('runtime')
        expect(claim?.source).toBe('svc-bff')
    })
})
