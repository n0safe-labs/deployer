import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { PlatformSecret } from '../modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '../modules/auth/system-actor/system-actor'

import {
    identityInternalToken,
    identityInternalTokenWithSecret,
} from './identity-internal-token'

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

describe('identityInternalToken', () => {
    it('fails closed when the platform secret is null or empty', async () => {
        for (const secret of [null, '']) {
            for (const effect of [
                identityInternalToken({ source: 'svc-fleet' }).pipe(
                    withPlatformSecret(secret)
                ),
                identityInternalTokenWithSecret({
                    secret,
                    source: 'svc-fleet',
                }),
            ]) {
                expect(await failureMessage(effect)).toBe(
                    'Error: the platform secret is not configured, so identity cannot verify a credential'
                )
            }
        }
    })

    it('accepts a caller-specific missing-secret message and audit source', async () => {
        const effect = identityInternalTokenWithSecret({
            secret: null,
            source: 'role-catalogue-refresher',
            missingSecretMessage: 'catalogue secret missing',
        })

        expect(await failureMessage(effect)).toBe(
            'Error: catalogue secret missing'
        )
    })

    it('signs a claim addressed to identity that carries the asking service', async () => {
        const now = new Date('2026-12-14T12:00:00.000Z')

        const token = await Effect.runPromise(
            identityInternalToken({
                source: 'svc-fleet',
                now: () => now,
            }).pipe(withPlatformSecret('s3cret'))
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'identity', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('identity')
        expect(claim?.source).toBe('svc-fleet')
    })

    it('signs a claim neither health nor another secret accepts', async () => {
        const token = await Effect.runPromise(
            identityInternalToken({ source: 'svc-fleet' }).pipe(
                withPlatformSecret('s3cret')
            )
        )

        expect(verifySystemActorClaim(token, 's3cret', 'health')).toBeNull()
        expect(verifySystemActorClaim(token, 'other', 'identity')).toBeNull()
    })

    it('allows the BFF to sign a claim addressed to identity', async () => {
        const now = new Date('2026-12-14T12:00:00.000Z')

        const token = await Effect.runPromise(
            identityInternalToken({
                source: 'svc-bff',
                now: () => now,
            }).pipe(withPlatformSecret('s3cret'))
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'identity', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('identity')
        expect(claim?.source).toBe('svc-bff')
    })

    it('signs a claim from a secret already in hand through the pure variant', async () => {
        const now = new Date('2026-12-14T12:00:00.000Z')

        const token = await Effect.runPromise(
            identityInternalTokenWithSecret({
                secret: 's3cret',
                source: 'svc-bff',
                now: () => now,
            })
        )

        const claim = verifySystemActorClaim(token, 's3cret', 'identity', now)
        expect(claim).not.toBeNull()
        expect(claim?.aud).toBe('identity')
        expect(claim?.source).toBe('svc-bff')
    })
})
