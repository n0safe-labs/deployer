import { describe, expect, it } from 'vitest'

import {
    codeProofInput,
    deriveSessionKey,
    envelopeAad,
    fingerprint,
    generateX25519KeyPair,
    hmacSha256Base64Url,
    normalizePairingCode,
    openJson,
    sealJson,
} from './crypto'

describe('setup e2e codec', () => {
    it('derives the same key on both sides and round-trips a sealed payload', async () => {
        const sessionId = 'session-1'
        const cli = await generateX25519KeyPair()
        const browser = await generateX25519KeyPair()

        const cliKey = await deriveSessionKey({
            privateKey: cli.privateKey,
            peerPublicKey: browser.publicKey,
            sessionId,
        })
        const browserKey = await deriveSessionKey({
            privateKey: browser.privateKey,
            peerPublicKey: cli.publicKey,
            sessionId,
        })

        const aad = envelopeAad({
            sessionId,
            kind: 'session.command',
            sequence: 1,
            expiresAt: Date.now() + 60_000,
        })
        const sealed = await sealJson(cliKey, { hello: 'world' }, aad)
        await expect(openJson(browserKey, sealed, aad)).resolves.toEqual({
            hello: 'world',
        })
    })

    it('produces a stable, non-secret fingerprint', async () => {
        const pair = await generateX25519KeyPair()
        const first = await fingerprint(pair.publicKey)
        const second = await fingerprint(pair.publicKey)
        expect(first).toBe(second)
        expect(first).toMatch(/^[0-9a-f]{2}(:[0-9a-f]{2}){3}$/)
    })

    it('HMACs the claim proof without exposing the claim', async () => {
        const proof = await hmacSha256Base64Url(
            'claim',
            'hello|session|key|nonce'
        )
        expect(proof.length).toBeGreaterThan(20)
        expect(proof).not.toContain('claim')
    })

    it('normalizes typed pairing codes to the stored Crockford form', () => {
        expect(normalizePairingCode('abcd-efgh')).toBe('ABCDEFGH')
        expect(normalizePairingCode(' O1I-L ')).toBe('0111')
        expect(normalizePairingCode('7H4K-92PD')).toBe('7H4K92PD')
    })

    it('binds the pairing-code proof to the code, key and nonce', async () => {
        const input = {
            sessionId: 'session-1',
            code: '7H4K92PD',
            browserPublicKey: 'browser-key',
            browserNonce: 'browser-nonce',
        }
        const first = await hmacSha256Base64Url(
            input.code,
            codeProofInput(input)
        )
        const second = await hmacSha256Base64Url(
            input.code,
            codeProofInput({ ...input, browserNonce: 'other' })
        )
        expect(first).not.toBe(second)
    })
})
