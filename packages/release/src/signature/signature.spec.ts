import { generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { registryManifest } from '../__tests__/fixtures'
import {
    canonicalJson,
    hashManifest,
    signDetachedSignature,
    signManifestSignature,
    signingBytes,
    verifyChannelIndexSignature,
    verifyManifestSignature,
} from './signature'

const keyPair = generateKeyPairSync('ed25519')
const otherKeyPair = generateKeyPairSync('ed25519')

const privatePem = keyPair.privateKey.export({ format: 'pem', type: 'pkcs8' })
const publicPem = keyPair.publicKey.export({ format: 'pem', type: 'spki' })
const otherPublicPem = otherKeyPair.publicKey.export({
    format: 'pem',
    type: 'spki',
})

describe('canonicalJson', () => {
    it('sorts object keys recursively and preserves array order', () => {
        expect(
            canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })
        ).toBe('{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}')
    })

    it('drops undefined object properties and normalizes -0', () => {
        expect(canonicalJson({ b: undefined, a: 1 })).toBe('{"a":1}')
        expect(canonicalJson(-0)).toBe('0')
    })

    it('rejects values that cannot be signed deterministically', () => {
        expect(() => canonicalJson(Number.NaN)).toThrow(/non-finite/)
        expect(() => canonicalJson({ at: new Date() })).toThrow(/plain object/)
        expect(() => canonicalJson(undefined)).toThrow(/type undefined/)
    })
})

describe('manifest signatures', () => {
    it('verifies an embedded Ed25519 signature over canonical bytes', () => {
        const unsigned = registryManifest()
        const signature = signManifestSignature(
            unsigned,
            privatePem,
            'release-2026'
        )
        const signed = registryManifest({ signature })
        const result = verifyManifestSignature(signed, {
            publicKey: publicPem,
        })
        expect(result.valid).toBe(true)
        expect(result.keyId).toBe('release-2026')
    })

    it('rejects a tampered manifest', () => {
        const unsigned = registryManifest()
        const signed = registryManifest({
            signature: signManifestSignature(
                unsigned,
                privatePem,
                'release-2026'
            ),
        })
        const tampered = {
            ...signed,
            release: { ...signed.release, version: '1.4.3' },
        }
        expect(
            verifyManifestSignature(tampered, { publicKey: publicPem }).valid
        ).toBe(false)
    })

    it('verifies a detached signature', () => {
        const unsigned = registryManifest()
        const detached = signDetachedSignature(unsigned, privatePem)
        const result = verifyManifestSignature(unsigned, {
            publicKey: publicPem,
            detachedSignature: detached,
            keyId: 'release-2026',
            requireSignature: true,
        })
        expect(result.valid).toBe(true)
        expect(result.keyId).toBe('release-2026')
    })

    it('fails closed when the signature or key is missing', () => {
        const unsigned = registryManifest()
        expect(
            verifyManifestSignature(unsigned, {
                publicKey: publicPem,
                requireSignature: true,
            }).valid
        ).toBe(false)
        const signed = registryManifest({
            signature: signManifestSignature(
                unsigned,
                privatePem,
                'release-2026'
            ),
        })
        const noKey = verifyManifestSignature(signed, {})
        expect(noKey.valid).toBe(false)
        expect(noKey.reason).toMatch(/No verification key/)
    })

    it('rejects a signature from another key', () => {
        const unsigned = registryManifest()
        const signed = registryManifest({
            signature: signManifestSignature(
                unsigned,
                privatePem,
                'release-2026'
            ),
        })
        expect(
            verifyManifestSignature(signed, { publicKey: otherPublicPem }).valid
        ).toBe(false)
    })

    it('selects a key from a key-id map and rejects an unknown id', () => {
        const unsigned = registryManifest()
        const signed = registryManifest({
            signature: signManifestSignature(
                unsigned,
                privatePem,
                'release-2026'
            ),
        })
        expect(
            verifyManifestSignature(signed, {
                publicKeys: { 'release-2026': publicPem },
            }).valid
        ).toBe(true)
        const unknown = verifyManifestSignature(signed, {
            publicKeys: { 'release-2025': otherPublicPem },
        })
        expect(unknown.valid).toBe(false)
        expect(unknown.reason).toMatch(/No verification key/)
    })

    it('hashes canonical bytes independent of key order', () => {
        const manifest = registryManifest()
        const reordered = {
            signature: manifest.signature,
            artifacts: manifest.artifacts,
            images: manifest.images,
            source: manifest.source,
            release: manifest.release,
            schema: manifest.schema,
        }
        expect(hashManifest(reordered)).toBe(hashManifest(manifest))
        expect(signingBytes(reordered)).toEqual(signingBytes(manifest))
    })
})

describe('channel index signatures', () => {
    const signedIndex = () => {
        const index = {
            schema: 1,
            channel: 'stable',
            generatedAt: '2026-12-03T10:00:00.000Z',
            serial: 7,
            releases: [
                {
                    version: '1.4.2',
                    manifestUrl: 'https://releases.example/1.4.2.json',
                    manifestSha256: 'c'.repeat(64),
                    publishedAt: '2026-12-03T10:00:00.000Z',
                    yanked: false,
                },
            ],
            signature: {
                algorithm: 'ed25519',
                keyId: 'release-2026',
                value: 'placeholder',
            },
        }
        return {
            ...index,
            signature: signManifestSignature(index, privatePem, 'release-2026'),
        }
    }

    it('verifies the required signature', () => {
        const result = verifyChannelIndexSignature(signedIndex(), {
            publicKey: publicPem,
        })
        expect(result.valid).toBe(true)
    })

    it('rejects a tampered channel index', () => {
        const index = signedIndex()
        const tampered = { ...index, serial: 6 }
        expect(
            verifyChannelIndexSignature(tampered, { publicKey: publicPem })
                .valid
        ).toBe(false)
    })
})
