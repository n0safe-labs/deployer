import { generateKeyPairSync, sign } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { decodeSignedJoinCode, previewSignedJoinCode } from './signed-join-code'

const NOW = new Date('2026-12-22T10:00:00.000Z')
const EXPIRES_AT = '2026-12-22T12:00:00.000Z'

function makeToken(overrides: Record<string, unknown> = {}) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const payload = {
        v: 1,
        kind: 'deployer.join',
        clusterId: 'cluster-1',
        clusterName: 'Acme',
        specRevision: 3,
        founderAddrs: ['10.88.0.1:51820'],
        roleCap: 'worker',
        jti: 'jti-1',
        issuedAt: '2026-12-22T09:00:00.000Z',
        expiresAt: EXPIRES_AT,
        databaseMode: 'managed',
        dashboardEnabled: true,
        publicKeyJwk: publicKey.export({ format: 'jwk' }) as Record<
            string,
            unknown
        >,
        ...overrides,
    }
    const payloadSegment = Buffer.from(
        JSON.stringify(payload),
        'utf8'
    ).toString('base64url')
    const signingInput = `v1.${payloadSegment}`
    const signature = sign(
        null,
        Buffer.from(signingInput, 'utf8'),
        privateKey
    ).toString('base64url')
    return { code: `${signingInput}.${signature}`, payload }
}

describe('signed join code codec', () => {
    it('decodes a valid token and maps the preview', () => {
        const { code, payload } = makeToken()

        const decoded = decodeSignedJoinCode(code, { now: NOW })
        expect(decoded).toEqual({ ok: true, payload })

        expect(previewSignedJoinCode(code, { now: NOW })).toEqual({
            valid: true,
            reasonCode: null,
            preview: {
                clusterId: 'cluster-1',
                clusterName: 'Acme',
                specRevision: 3,
                founderAddrs: ['10.88.0.1:51820'],
                roleCap: 'worker',
                expiresAt: EXPIRES_AT,
                databaseMode: 'managed',
                dashboardEnabled: true,
            },
        })
    })

    it.each([
        '',
        'not-a-token',
        'v1.only-two',
        'v1.!!!.abc',
        'v1.abc.!!!',
        'v2.abc.def',
        `v1.${Buffer.from('not json', 'utf8').toString('base64url')}.abc`,
        `v1.${Buffer.from(JSON.stringify({ v: 1, kind: 'other' }), 'utf8').toString('base64url')}.abc`,
    ])('reports malformed for %j', (code) => {
        expect(decodeSignedJoinCode(code, { now: NOW })).toEqual({
            ok: false,
            reasonCode: 'join_code_malformed',
        })
        expect(previewSignedJoinCode(code, { now: NOW })).toEqual({
            valid: false,
            reasonCode: 'join_code_malformed',
            preview: null,
        })
    })

    it('rejects a payload with the wrong kind or invalid schema as malformed', () => {
        const { code } = makeToken({ kind: 'deployer.other' })
        expect(decodeSignedJoinCode(code, { now: NOW })).toEqual({
            ok: false,
            reasonCode: 'join_code_malformed',
        })

        const { code: badSchema } = makeToken({ roleCap: 'admin' })
        expect(decodeSignedJoinCode(badSchema, { now: NOW })).toEqual({
            ok: false,
            reasonCode: 'join_code_malformed',
        })
    })

    it('rejects a tampered payload as signature invalid', () => {
        const { code } = makeToken()
        const [version, payloadSegment, signature] = code.split('.')
        const payload = JSON.parse(
            Buffer.from(payloadSegment!, 'base64url').toString('utf8')
        ) as Record<string, unknown>
        payload.roleCap = 'manager'
        const tamperedPayload = Buffer.from(
            JSON.stringify(payload),
            'utf8'
        ).toString('base64url')
        const tampered = `${version!}.${tamperedPayload}.${signature!}`

        expect(decodeSignedJoinCode(tampered, { now: NOW })).toEqual({
            ok: false,
            reasonCode: 'join_code_signature_invalid',
        })
    })

    it('rejects a tampered signature as signature invalid', () => {
        const { code } = makeToken()
        const [version, payloadSegment, signature] = code.split('.')
        const flipped =
            (signature!.startsWith('A') ? 'B' : 'A') + signature!.slice(1)

        expect(
            decodeSignedJoinCode(
                `${version!}.${payloadSegment!}.${flipped}`,
                { now: NOW }
            )
        ).toEqual({
            ok: false,
            reasonCode: 'join_code_signature_invalid',
        })
    })

    it('rejects an unverifiable public key as signature invalid', () => {
        const { code } = makeToken({ publicKeyJwk: { kty: 'bad' } })
        expect(decodeSignedJoinCode(code, { now: NOW })).toEqual({
            ok: false,
            reasonCode: 'join_code_signature_invalid',
        })
    })

    it('reports expired at and after expiresAt, but valid before it', () => {
        const { code } = makeToken()
        const expiresAt = new Date(EXPIRES_AT)

        expect(decodeSignedJoinCode(code, { now: expiresAt })).toEqual({
            ok: false,
            reasonCode: 'join_code_expired',
        })
        expect(
            decodeSignedJoinCode(code, {
                now: new Date(expiresAt.getTime() + 1),
            })
        ).toEqual({ ok: false, reasonCode: 'join_code_expired' })
        expect(
            decodeSignedJoinCode(code, {
                now: new Date(expiresAt.getTime() - 1),
            }).ok
        ).toBe(true)
        expect(previewSignedJoinCode(code, { now: expiresAt })).toEqual({
            valid: false,
            reasonCode: 'join_code_expired',
            preview: null,
        })
    })
})
