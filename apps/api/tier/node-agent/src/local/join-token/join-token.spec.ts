import { describe, expect, it } from 'vitest'

import {
    decodeJoinToken,
    hasJoinTokenSignature,
    joinAdmissionUrl,
    readJoinTokenClaims,
    signJoinToken,
    verifyJoinToken,
} from './join-token'

const SECRET = 'the-swarm-secret'
const claims = {
    jti: 'j1',
    address: 'ws://10.0.0.1:3106/mesh/ws',
    swarmId: 'swarm-1',
    nodeId: null,
    issuedAt: 1_000,
    expiresAt: 10_000,
    kind: 'node' as const,
    scope: [],
    issuer: 'A',
}

describe('join token', () => {
    it('carries no secret: only where to redeem it, for whom, and until when', () => {
        const token = signJoinToken(claims, SECRET)

        expect(token).not.toContain(SECRET)
        expect(readJoinTokenClaims(token)).toEqual({ v: 2, ...claims })
    })

    it('is expired at its expiry, not after', () => {
        const token = signJoinToken(claims, SECRET)

        expect(verifyJoinToken(token, [SECRET], 9_999).ok).toBe(true)
        expect(verifyJoinToken(token, [SECRET], 10_000)).toEqual({
            ok: false,
            reason: 'expired',
        })
    })

    it('refuses a payload that was edited after signing', () => {
        const token = signJoinToken(claims, SECRET)
        const [payload, signature] = token.split('.')
        const edited = Buffer.from(
            JSON.stringify({ v: 2, ...claims, nodeId: 'someone-else' }),
            'utf8'
        ).toString('base64url')

        expect(
            verifyJoinToken(`${edited}.${String(signature)}`, [SECRET], 1_000)
        ).toEqual({ ok: false, reason: 'bad-signature' })
        // The untampered payload still verifies, so the test above changed what it meant to change.
        expect(
            verifyJoinToken(
                `${String(payload)}.${String(signature)}`,
                [SECRET],
                1_000
            ).ok
        ).toBe(true)
    })

    it('refuses a token another swarm signed', () => {
        const token = signJoinToken(claims, 'another-secret')

        expect(hasJoinTokenSignature(token, [SECRET])).toBe(false)
        expect(verifyJoinToken(token, [SECRET], 1_000)).toEqual({
            ok: false,
            reason: 'bad-signature',
        })
    })

    it('accepts a rotation grace: any secret in force may have signed it', () => {
        const token = signJoinToken(claims, 'previous-secret')

        expect(
            verifyJoinToken(token, [SECRET, 'previous-secret'], 1_000).ok
        ).toBe(true)
    })

    it.each([
        ['not base64 json', '%%%'],
        ['not an object', Buffer.from('42').toString('base64url')],
        [
            'another version',
            Buffer.from(JSON.stringify({ ...claims, v: 1 })).toString(
                'base64url'
            ),
        ],
        [
            'a missing id',
            Buffer.from(JSON.stringify({ v: 2, ...claims, jti: '' })).toString(
                'base64url'
            ),
        ],
    ])('rejects %s as malformed', (_name, encoded) => {
        expect(decodeJoinToken(encoded, 0)).toEqual({
            ok: false,
            reason: 'malformed',
        })
    })

    it('redemption happens on the agent the token names, over its HTTP surface', () => {
        expect(joinAdmissionUrl('ws://10.0.0.1:3106/mesh/ws')).toBe(
            'http://10.0.0.1:3106/mesh/join'
        )
        expect(joinAdmissionUrl('wss://agent.example/mesh/ws')).toBe(
            'https://agent.example/mesh/join'
        )
    })
})
