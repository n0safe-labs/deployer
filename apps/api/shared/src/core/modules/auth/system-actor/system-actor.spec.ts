import { describe, expect, it } from 'vitest'

import {
    SYSTEM_ACTOR_TTL_SECONDS,
    signSystemActorClaim,
    verifySystemActorClaim,
    verifySystemActorClaimWithReason,
} from './system-actor'

const SECRET = 'a-secret-that-is-long-enough-for-tests'
const NOW = new Date('2026-10-27T12:00:00Z')

describe('system actor claim', () => {
    const token = signSystemActorClaim(
        { source: 'github-push', deliveryId: 'd-1', aud: 'runtime' },
        SECRET,
        NOW
    )

    it('round-trips a valid claim', () => {
        expect(
            verifySystemActorClaim(token, SECRET, 'runtime', NOW)
        ).toMatchObject({
            kind: 'system',
            source: 'github-push',
            deliveryId: 'd-1',
            aud: 'runtime',
        })
    })

    it('carries the subject it was made about, and reads null when it names none', () => {
        const about = signSystemActorClaim(
            { source: 'fleet-secrets', subject: 'session-1', aud: 'identity' },
            SECRET,
            NOW
        )
        expect(
            verifySystemActorClaim(about, SECRET, 'identity', NOW)?.subject
        ).toBe('session-1')
        expect(
            verifySystemActorClaim(token, SECRET, 'runtime', NOW)?.subject
        ).toBeNull()
    })

    it('rejects a different secret', () => {
        expect(
            verifySystemActorClaim(
                token,
                'another-secret-another-secret-1234',
                'runtime',
                NOW
            )
        ).toBeNull()
    })

    it('rejects a claim addressed to another service', () => {
        expect(verifySystemActorClaim(token, SECRET, 'fleet', NOW)).toBeNull()
    })

    it('rejects an expired claim', () => {
        const later = new Date(
            NOW.getTime() + (SYSTEM_ACTOR_TTL_SECONDS + 1) * 1000
        )
        expect(
            verifySystemActorClaim(token, SECRET, 'runtime', later)
        ).toBeNull()
    })

    it('rejects a tampered payload', () => {
        const signature = token.split('.')[1] ?? ''
        const forged = Buffer.from(
            JSON.stringify({
                kind: 'system',
                source: 'evil',
                deliveryId: null,
                aud: 'runtime',
                exp: 9999999999,
            })
        ).toString('base64url')
        expect(
            verifySystemActorClaim(
                `${forged}.${signature}`,
                SECRET,
                'runtime',
                NOW
            )
        ).toBeNull()
    })

    it('rejects malformed input without throwing', () => {
        for (const bad of ['', 'abc', 'a.b.c', '.', 'x.']) {
            expect(
                verifySystemActorClaim(bad, SECRET, 'runtime', NOW)
            ).toBeNull()
        }
    })

    describe('verifySystemActorClaimWithReason', () => {
        const expiry = Math.floor(NOW.getTime() / 1000) + SYSTEM_ACTOR_TTL_SECONDS

        it('reports missing-token for blank or missing tokens', () => {
            for (const bad of ['', '   ']) {
                expect(
                    verifySystemActorClaimWithReason(
                        bad,
                        SECRET,
                        'runtime',
                        NOW
                    )
                ).toEqual({ ok: false, reason: 'missing-token' })
            }
            // Blank token takes precedence over a blank secret.
            expect(
                verifySystemActorClaimWithReason('', '', 'runtime', NOW)
            ).toEqual({ ok: false, reason: 'missing-token' })
        })

        it('reports no-secret for a blank secret, even when the token is malformed', () => {
            expect(
                verifySystemActorClaimWithReason(
                    token,
                    '',
                    'runtime',
                    NOW
                )
            ).toEqual({
                ok: false,
                reason: 'no-secret',
                details: {
                    source: 'github-push',
                    audience: 'runtime',
                    expiresAt: expiry,
                },
            })
            expect(
                verifySystemActorClaimWithReason(
                    token,
                    '   ',
                    'runtime',
                    NOW
                )
            ).toMatchObject({ ok: false, reason: 'no-secret' })
            expect(
                verifySystemActorClaimWithReason(
                    'not-a-valid-token',
                    '',
                    'runtime',
                    NOW
                )
            ).toEqual({ ok: false, reason: 'no-secret' })
        })

        it('reports malformed for bad structure, JSON or schema without details', () => {
            const nonJson = Buffer.from('not json').toString('base64url')
            const wrongShape = Buffer.from(JSON.stringify({ source: 's' })).toString(
                'base64url'
            )
            for (const bad of [
                'abc',
                'a.b.c',
                '.',
                'x.',
                `${nonJson}.signature`,
                `${wrongShape}.signature`,
            ]) {
                expect(
                    verifySystemActorClaimWithReason(
                        bad,
                        SECRET,
                        'runtime',
                        NOW
                    )
                ).toEqual({ ok: false, reason: 'malformed' })
            }
        })

        it('reports bad-signature with parsed claim details', () => {
            expect(
                verifySystemActorClaimWithReason(
                    token,
                    'another-secret-another-secret-1234',
                    'runtime',
                    NOW
                )
            ).toEqual({
                ok: false,
                reason: 'bad-signature',
                details: {
                    source: 'github-push',
                    audience: 'runtime',
                    expiresAt: expiry,
                },
            })
        })

        it('reports wrong-audience with parsed claim details', () => {
            expect(
                verifySystemActorClaimWithReason(
                    token,
                    SECRET,
                    'fleet',
                    NOW
                )
            ).toEqual({
                ok: false,
                reason: 'wrong-audience',
                details: {
                    source: 'github-push',
                    audience: 'runtime',
                    expiresAt: expiry,
                },
            })
        })

        it('reports expired with parsed claim details', () => {
            const later = new Date(
                NOW.getTime() + (SYSTEM_ACTOR_TTL_SECONDS + 1) * 1000
            )
            expect(
                verifySystemActorClaimWithReason(
                    token,
                    SECRET,
                    'runtime',
                    later
                )
            ).toEqual({
                ok: false,
                reason: 'expired',
                details: {
                    source: 'github-push',
                    audience: 'runtime',
                    expiresAt: expiry,
                },
            })
        })

        it('returns ok for a valid claim', () => {
            const result = verifySystemActorClaimWithReason(
                token,
                SECRET,
                'runtime',
                NOW
            )
            expect(result).toMatchObject({ ok: true })
            expect(result.ok && result.claim).toMatchObject({
                kind: 'system',
                source: 'github-push',
                deliveryId: 'd-1',
                aud: 'runtime',
            })
        })
    })
})
