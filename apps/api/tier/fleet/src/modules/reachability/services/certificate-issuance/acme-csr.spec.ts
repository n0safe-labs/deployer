import { createHash, createPublicKey, sign, verify } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    base64url,
    buildCsrDer,
    derToJoseSignature,
    dns01TxtValue,
    es256Sign,
    generateAcmeAccountKey,
    generateCertificateKey,
    jwkFromPrivateKey,
    jwkThumbprint,
    keyAuthorization,
} from './acme-csr'

type Element = {
    readonly tag: number
    readonly start: number
    readonly contentStart: number
    readonly contentEnd: number
    readonly end: number
}

function readLength(
    bytes: Buffer,
    offset: number
): { readonly length: number; readonly next: number } {
    const first = bytes[offset]
    if (first === undefined) throw new Error('truncated')
    if ((first & 0x80) === 0) return { length: first, next: offset + 1 }
    const count = first & 0x7f
    let length = 0
    for (let i = 0; i < count; i++) {
        length = length * 256 + (bytes[offset + 1 + i] ?? 0)
    }
    return { length, next: offset + 1 + count }
}

function readElement(bytes: Buffer, offset: number): Element {
    const tag = bytes[offset]
    if (tag === undefined) throw new Error('truncated')
    const { length, next } = readLength(bytes, offset + 1)
    return {
        tag,
        start: offset,
        contentStart: next,
        contentEnd: next + length,
        end: next + length,
    }
}

describe('acme-csr', () => {
    it('derives a deterministic RFC 7638 thumbprint and DNS-01 digest', () => {
        const { privateKeyPem } = generateAcmeAccountKey()
        const jwk = jwkFromPrivateKey(privateKeyPem)
        expect(jwk.kty).toBe('EC')
        expect(jwk.crv).toBe('P-256')
        const canonical = JSON.stringify({
            crv: jwk.crv,
            kty: jwk.kty,
            x: jwk.x,
            y: jwk.y,
        })
        const expectedThumbprint = createHash('sha256')
            .update(canonical, 'utf8')
            .digest('base64url')
        const thumbprint = jwkThumbprint(jwk)
        expect(thumbprint).toBe(expectedThumbprint)
        expect(thumbprint).toMatch(/^[A-Za-z0-9_-]+$/)
        const authorization = keyAuthorization('token-1', thumbprint)
        expect(authorization).toBe(`token-1.${thumbprint}`)
        const expectedTxt = createHash('sha256')
            .update(authorization, 'utf8')
            .digest('base64url')
        expect(dns01TxtValue('token-1', thumbprint)).toBe(expectedTxt)
    })

    it('signs a JWS ES256 input in raw r||s form that verifies', () => {
        const { privateKeyPem, publicKeyPem } = generateAcmeAccountKey()
        const signingInput = 'eyJhbGciOiJFUzI1NiJ9.e30'
        const signatureB64 = es256Sign(signingInput, privateKeyPem)
        const raw = Buffer.from(signatureB64, 'base64url')
        expect(raw).toHaveLength(64)
        const valid = verify(
            'sha256',
            Buffer.from(signingInput, 'utf8'),
            { key: createPublicKey(publicKeyPem), dsaEncoding: 'ieee-p1363' },
            raw
        )
        expect(valid).toBe(true)
        const der = sign(
            'sha256',
            Buffer.from(signingInput, 'utf8'),
            privateKeyPem
        )
        const converted = derToJoseSignature(der)
        expect(converted).toHaveLength(64)
        expect(
            verify(
                'sha256',
                Buffer.from(signingInput, 'utf8'),
                {
                    key: createPublicKey(publicKeyPem),
                    dsaEncoding: 'ieee-p1363',
                },
                converted
            )
        ).toBe(true)
        expect(base64url(raw)).toBe(signatureB64)
    })

    it('builds a PKCS#10 CSR with SAN entries and a verifiable ECDSA signature', () => {
        const privateKeyPem = generateCertificateKey()
        const csr = buildCsrDer({
            domains: ['example.com', '*.example.com'],
            privateKeyPem,
        })
        const outer = readElement(csr, 0)
        expect(outer.tag).toBe(0x30)
        expect(outer.end).toBe(csr.length)
        const info = readElement(csr, outer.contentStart)
        expect(info.tag).toBe(0x30)
        const algorithm = readElement(csr, info.end)
        expect(algorithm.tag).toBe(0x30)
        const signatureBitString = readElement(csr, algorithm.end)
        expect(signatureBitString.tag).toBe(0x03)
        expect(signatureBitString.end).toBe(outer.contentEnd)
        // BIT STRING has one unused-bits byte 0x00 before the DER ECDSA signature.
        expect(csr[signatureBitString.contentStart]).toBe(0)
        const signature = csr.subarray(
            signatureBitString.contentStart + 1,
            signatureBitString.contentEnd
        )
        const requestInfo = csr.subarray(info.start, info.end)
        expect(
            verify(
                'sha256',
                requestInfo,
                createPublicKey(privateKeyPem),
                signature
            )
        ).toBe(true)

        // Structural markers: CN OID, SAN OID (2.5.29.17), extensionRequest OID,
        // ecdsa-with-SHA256 OID and both DNS names.
        expect(csr.includes(Buffer.from('2a864886f70d01090e', 'hex'))).toBe(
            true
        )
        expect(csr.includes(Buffer.from('0603551d11', 'hex'))).toBe(true)
        expect(csr.includes(Buffer.from('06082a8648ce3d040302', 'hex'))).toBe(
            true
        )
        expect(csr.includes(Buffer.from('example.com', 'ascii'))).toBe(true)
        expect(csr.includes(Buffer.from('*.example.com', 'ascii'))).toBe(true)
    })

    it('rejects an empty domain list', () => {
        expect(() =>
            buildCsrDer({
                domains: [],
                privateKeyPem: generateCertificateKey(),
            })
        ).toThrow(/at least one DNS name/)
    })
})
