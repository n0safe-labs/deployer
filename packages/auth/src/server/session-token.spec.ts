import { sign, type KeyObject } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { claimKeyPairFromSecret } from './actor-claim'
import {
    SESSION_TOKEN_AUDIENCE,
    sessionTokenKeyPair,
    sessionTokenRingKeys,
    signSessionToken,
    verifySessionToken,
} from './session-token'

const secret = 'test-session-token-secret'
const baseNow = new Date('2026-01-01T00:00:00.000Z')
const nowSec = Math.floor(baseNow.getTime() / 1000)

const key = sessionTokenKeyPair(secret, 1)
const publicKeys = new Map([[String(key.generation), key.publicKey]])

const input = {
    sub: 'user-1',
    role: 'admin',
    sid: 'session-1',
    sidExpiresAt: nowSec + 3600,
    epoch: 3,
    twoFactorEnabled: true,
    banned: false,
    impersonatedBy: null,
    mfa: { totp: true, passkey: false },
}

const verify = (
    token: string,
    overrides: Partial<Parameters<typeof verifySessionToken>[1]> = {}
) =>
    verifySessionToken(token, {
        audience: SESSION_TOKEN_AUDIENCE,
        publicKeys,
        now: baseNow,
        ...overrides,
    })

describe('session token', () => {
    it('verifies a valid token and returns claims and generation', () => {
        const token = signSessionToken(input, key, { now: baseNow })

        expect(verify(token)).toEqual({
            ok: true,
            claims: {
                v: 1,
                kind: 'session',
                ...input,
                aud: SESSION_TOKEN_AUDIENCE,
                iat: nowSec,
                exp: nowSec + 60,
                apiKey: null,
            },
            generation: 1,
        })
    })

    it('returns apiKey null when minted without a credential ceiling', () => {
        const result = verify(signSessionToken(input, key, { now: baseNow }))

        expect(result.ok).toBe(true)
        if (result.ok) expect(result.claims.apiKey).toBeNull()
    })

    it('round-trips API-key role, scope, and permissions', () => {
        const apiKey = {
            role: 'viewer',
            scope: {
                type: 'environment' as const,
                projectId: 'p-1',
                environmentId: 'e-1',
            },
            permissions: ['project:read', 'deployment:read'],
        }
        const token = signSessionToken(
            { ...input, apiKey },
            key,
            { now: baseNow }
        )

        const result = verify(token)
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.claims.apiKey).toEqual(apiKey)
            expect(result.claims.apiKey).not.toBe(apiKey)
            expect(result.claims.apiKey?.permissions).not.toBe(
                apiKey.permissions
            )
        }
    })

    it('round-trips org and API-key organizationId, omitting null or absent values', () => {
        const apiKey = {
            role: 'viewer',
            scope: { type: 'platform' as const },
            permissions: ['project:read'],
            organizationId: '  org-1  ',
        }
        const token = signSessionToken(
            { ...input, org: '  org-1  ', apiKey },
            key,
            { now: baseNow }
        )
        const result = verify(token)
        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.claims.org).toBe('org-1')
            expect(result.claims.apiKey?.organizationId).toBe('org-1')
        }

        const plain = verify(
            signSessionToken(
                { ...input, org: null, apiKey: null },
                key,
                { now: baseNow }
            )
        )
        expect(plain.ok).toBe(true)
        if (plain.ok) {
            expect(plain.claims).not.toHaveProperty('org')
        }

        const keyWithoutOrg = verify(
            signSessionToken(
                {
                    ...input,
                    org: '   ',
                    apiKey: {
                        role: 'viewer',
                        scope: { type: 'platform' },
                        permissions: [],
                        organizationId: null,
                    },
                },
                key,
                { now: baseNow }
            )
        )
        expect(keyWithoutOrg.ok).toBe(true)
        if (keyWithoutOrg.ok) {
            expect(keyWithoutOrg.claims).not.toHaveProperty('org')
            expect(keyWithoutOrg.claims.apiKey).toEqual({
                role: 'viewer',
                scope: { type: 'platform' },
                permissions: [],
            })
            expect(keyWithoutOrg.claims.apiKey).not.toHaveProperty(
                'organizationId'
            )
        }

        const invalid = verify(
            signSessionToken(
                {
                    ...input,
                    org: 'bad org!',
                    apiKey: {
                        role: 'viewer',
                        scope: { type: 'platform' },
                        permissions: [],
                        organizationId: 'bad org!',
                    },
                },
                key,
                { now: baseNow }
            )
        )
        expect(invalid.ok).toBe(true)
        if (invalid.ok) {
            expect(invalid.claims).not.toHaveProperty('org')
            expect(invalid.claims.apiKey).not.toHaveProperty('organizationId')
        }
    })

    it('rejects a signed token with a malformed API-key scope', () => {
        const token = signSessionToken(input, key, { now: baseNow })
        const [header = '', payload = ''] = token.split('.')
        const claims = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as { apiKey: unknown }
        claims.apiKey = {
            role: 'admin',
            scope: { type: 'environment', projectId: 'p-1' },
            permissions: [],
        }
        const badPayload = Buffer.from(JSON.stringify(claims)).toString(
            'base64url'
        )
        const signingInput = `${header}.${badPayload}`
        const signature = sign(
            null,
            Buffer.from(signingInput, 'utf8'),
            key.privateKey
        ).toString('base64url')

        expect(verify(`${signingInput}.${signature}`)).toEqual({
            ok: false,
            reason: 'malformed',
        })
    })

    it('rejects an expired token without granting clock skew to exp', () => {
        const token = signSessionToken(input, key, { now: baseNow })

        expect(
            verify(token, {
                now: new Date((nowSec + 60) * 1000),
            })
        ).toEqual({ ok: false, reason: 'expired' })
    })

    it('rejects a token whose payload was tampered with', () => {
        const [header = '', payload = '', signature = ''] =
            signSessionToken(input, key, { now: baseNow }).split('.')
        const claims = JSON.parse(
            Buffer.from(payload, 'base64url').toString('utf8')
        ) as { sub: string }
        claims.sub = 'user-2'
        const tampered = Buffer.from(JSON.stringify(claims)).toString(
            'base64url'
        )

        expect(verify(`${header}.${tampered}.${signature}`)).toEqual({
            ok: false,
            reason: 'bad_signature',
        })
    })

    it('rejects a token whose signature was tampered with', () => {
        const [header = '', payload = '', signature = ''] =
            signSessionToken(input, key, { now: baseNow }).split('.')
        const signatureBytes = Buffer.from(signature, 'base64url')
        signatureBytes[0] = signatureBytes.readUInt8(0) ^ 0xff

        expect(
            verify(
                `${header}.${payload}.${signatureBytes.toString('base64url')}`
            )
        ).toEqual({ ok: false, reason: 'bad_signature' })
    })

    it('rejects a token whose kid is absent from the public keys', () => {
        const otherKey = sessionTokenKeyPair(secret, 2)
        const token = signSessionToken(input, otherKey, { now: baseNow })

        expect(verify(token)).toEqual({
            ok: false,
            reason: 'unknown_key',
        })
    })

    it('rejects a token for another audience', () => {
        const token = signSessionToken(input, key, { now: baseNow })

        expect(verify(token, { audience: 'other-service' })).toEqual({
            ok: false,
            reason: 'wrong_audience',
        })
    })

    it('rejects a revoked epoch and accepts the current epoch', () => {
        const token = signSessionToken(input, key, { now: baseNow })

        expect(verify(token, { currentEpoch: 4 })).toEqual({
            ok: false,
            reason: 'revoked',
        })
        expect(verify(token, { currentEpoch: 3 }).ok).toBe(true)
        expect(verify(token, { currentEpoch: null })).toEqual({
            ok: false,
            reason: 'epoch_unavailable',
        })
    })

    it('rejects a token minted without an epoch when an epoch is required', () => {
        const token = signSessionToken(
            { ...input, epoch: null },
            key,
            { now: baseNow }
        )

        expect(verify(token, { currentEpoch: 3 })).toEqual({
            ok: false,
            reason: 'epoch_missing',
        })
    })

    it('accepts rotation-ring tokens from current and previous generations', () => {
        const ring = sessionTokenRingKeys({
            generation: 2,
            current: 'rotation-secret-2',
            previous: [{ generation: 1, key: 'rotation-secret-1' }],
        })
        const gen1 = sessionTokenKeyPair('rotation-secret-1', 1)
        const gen2 = sessionTokenKeyPair('rotation-secret-2', 2)

        const result1 = verify(
            signSessionToken(input, gen1, { now: baseNow }),
            { publicKeys: ring.publicKeys }
        )
        const result2 = verify(
            signSessionToken(input, gen2, { now: baseNow }),
            { publicKeys: ring.publicKeys }
        )

        expect(result1.ok).toBe(true)
        if (result1.ok) expect(result1.generation).toBe(1)
        expect(result2.ok).toBe(true)
        if (result2.ok) expect(result2.generation).toBe(2)
    })

    it('rejects tokens from keys outside the rotation ring', () => {
        const ring = sessionTokenRingKeys({
            generation: 2,
            current: 'rotation-secret-2',
            previous: [{ generation: 1, key: 'rotation-secret-1' }],
        })
        const wrongKeyForKnownKid = sessionTokenKeyPair('unrelated-secret', 1)
        const missingGeneration = sessionTokenKeyPair('unrelated-secret', 3)

        expect(
            verify(
                signSessionToken(input, wrongKeyForKnownKid, {
                    now: baseNow,
                }),
                { publicKeys: ring.publicKeys }
            )
        ).toEqual({ ok: false, reason: 'bad_signature' })
        expect(
            verify(
                signSessionToken(input, missingGeneration, {
                    now: baseNow,
                }),
                { publicKeys: ring.publicKeys }
            )
        ).toEqual({ ok: false, reason: 'unknown_key' })
    })

    it('rejects a token once the session row expires', () => {
        const token = signSessionToken(
            { ...input, sidExpiresAt: nowSec + 10 },
            key,
            { now: baseNow }
        )

        expect(
            verify(token, { now: new Date((nowSec + 10) * 1000) })
        ).toEqual({ ok: false, reason: 'session_expired' })
    })

    it('is deterministic and domain-separated from actor-claim keys', () => {
        const first = sessionTokenKeyPair(secret, 1)
        const second = sessionTokenKeyPair(secret, 1)
        const actorKey = claimKeyPairFromSecret(secret)
        const pem = (pair: { readonly publicKey: KeyObject }) =>
            pair.publicKey.export({ type: 'spki', format: 'pem' })

        expect(pem(first)).toBe(pem(second))
        expect(pem(first)).not.toBe(pem(actorKey))
    })
})
