import {
    generateKeyPairSync,
    sign as cryptoSign,
    type KeyObject,
} from 'node:crypto'

import { beforeAll, describe, expect, it } from 'vitest'

import { isExtensionRefused } from './errors'
import { parseExtensionManifest, type ExtensionManifest } from './manifest'
import {
    canonicalJson,
    manifestDigest,
    MAX_BUNDLE_BYTES,
    sha256Hex,
    verifySignedManifest,
    type SignedManifestInput,
    type TrustStore,
} from './signature'

let privateKey: KeyObject
let trust: TrustStore
let otherPrivateKey: KeyObject

function validManifest(): ExtensionManifest {
    return parseExtensionManifest({
        manifestVersion: 1,
        id: 'deployer.ntfy',
        name: 'ntfy notifications',
        version: '1.0.0',
        publisher: {
            id: 'deployer',
            displayName: 'Deployer',
            homepage: 'https://deployer.dev',
        },
        description: 'Deliver platform notifications to an ntfy topic.',
        license: 'Apache-2.0',
        engines: { platform: '^1.4.0', protocol: 1 },
        kinds: ['notification-channel'],
        runs: {
            class: 'webhook',
            endpoint: 'https://ntfy.sh',
            signingKeyId: 'deployer-first-party',
        },
        access: { permissions: ['settings:manage'] },
        config: { version: 1 },
        contributions: {},
    })
}

function workerManifest(): ExtensionManifest {
    return parseExtensionManifest({
        ...validManifest(),
        kinds: ['notification-channel'],
        runs: {
            class: 'worker',
            image: `ghcr.io/acme/ext@sha256:${'a'.repeat(64)}`,
            healthcheck: { kind: 'tcp', port: 9000 },
            resources: {},
        },
        contributions: {},
    })
}

function signEnvelope(
    manifest: ExtensionManifest,
    options: {
        keyId?: string
        privateKey?: KeyObject
        digest?: string
        signatureValue?: string
        bundle?: { digest: string; bytes: number }
    } = {}
): SignedManifestInput {
    const digest = manifestDigest(manifest)
    const value = cryptoSign(
        null,
        Buffer.from(digest, 'hex'),
        options.privateKey ?? privateKey
    ).toString('hex')
    return {
        manifest,
        digest: options.digest ?? digest,
        signature: {
            alg: 'ed25519',
            keyId: options.keyId ?? 'deployer-release',
            value: options.signatureValue ?? value,
        },
        ...(options.bundle === undefined ? {} : { bundle: options.bundle }),
    }
}

beforeAll(() => {
    const pair = generateKeyPairSync('ed25519')
    privateKey = pair.privateKey
    const pem = pair.publicKey.export({ type: 'spki', format: 'pem' })
    trust = {
        keys: { 'deployer-release': pem },
        platformVersion: '1.4.0',
    }
    otherPrivateKey = generateKeyPairSync('ed25519').privateKey
})

describe('canonicalJson and sha256', () => {
    it('sorts object keys recursively and preserves array order', () => {
        expect(
            canonicalJson({
                z: 1,
                a: { d: undefined, c: [3, 1, 2], b: 'x' },
            })
        ).toBe('{"a":{"b":"x","c":[3,1,2]},"z":1}')
        expect(canonicalJson({ b: 2, a: 1 })).toBe(
            canonicalJson({ a: 1, b: 2 })
        )
    })

    it('omits undefined object properties and serializes array holes/null', () => {
        expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
        expect(canonicalJson({ b: undefined })).toBe('{}')
        expect(canonicalJson([1, undefined, 3])).toBe('[1,null,3]')
        expect(canonicalJson(null)).toBe('null')
    })

    it('rejects non-finite numbers and unsupported values', () => {
        expect(() => canonicalJson({ a: Number.NaN })).toThrow()
        expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow()
        expect(() => canonicalJson(undefined)).toThrow()
        expect(() => canonicalJson(10n)).toThrow()
    })

    it('hashes strings and bytes with sha256', () => {
        expect(sha256Hex('abc')).toBe(
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
        )
        expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(
            sha256Hex('abc')
        )
        expect(manifestDigest({ b: 1, a: 2 })).toBe(sha256Hex('{"a":2,"b":1}'))
    })
})

describe('verifySignedManifest', () => {
    it('verifies an Ed25519 signature over the digest bytes', () => {
        const manifest = validManifest()
        const result = verifySignedManifest(signEnvelope(manifest), trust)

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.manifest).toEqual(manifest)
        expect(result.digest).toBe(manifestDigest(manifest))
        expect(result.keyId).toBe('deployer-release')
    })

    it('rejects a schema-invalid manifest', () => {
        const result = verifySignedManifest(
            {
                manifest: { manifestVersion: 1, id: 'deployer.bad' },
                digest: '0'.repeat(64),
                signature: {
                    alg: 'ed25519',
                    keyId: 'deployer-release',
                    value: '0'.repeat(128),
                },
            },
            trust
        )

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(isExtensionRefused(result.error)).toBe(true)
        expect(result.error.reason).toBe('schema')
    })

    it('rejects a tampered manifest with digest-mismatch', () => {
        const manifest = validManifest()
        const signed = signEnvelope(manifest)
        const tampered = { ...manifest, name: 'Tampered name' }
        const result = verifySignedManifest(
            { ...signed, manifest: tampered },
            trust
        )

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('digest-mismatch')
        expect(result.error.extensionId).toBe('deployer.ntfy')
    })

    it('rejects a mismatched supplied digest', () => {
        const signed = signEnvelope(validManifest())
        const result = verifySignedManifest(
            { ...signed, digest: '0'.repeat(64) },
            trust
        )
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('digest-mismatch')
    })

    it('rejects a signature made by the wrong key', () => {
        const signed = signEnvelope(validManifest(), {
            privateKey: otherPrivateKey,
        })
        const result = verifySignedManifest(signed, trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('bad-signature')
    })

    it('rejects malformed signature values', () => {
        const signed = signEnvelope(validManifest(), {
            signatureValue: 'not-hex',
        })
        const result = verifySignedManifest(signed, trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('bad-signature')
    })

    it('rejects an unknown signer key id', () => {
        const signed = signEnvelope(validManifest(), { keyId: 'unknown-key' })
        const result = verifySignedManifest(signed, trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('unknown-signer')
    })

    it('rejects a publisher namespace mismatch', () => {
        const manifest = parseExtensionManifest({
            ...validManifest(),
            id: 'acme.ntfy',
            publisher: { id: 'deployer', displayName: 'Deployer' },
            runs: { class: 'declarative' },
        })
        const result = verifySignedManifest(signEnvelope(manifest), trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('publisher-mismatch')
    })

    it('rejects the reserved first-party namespace for another publisher', () => {
        const manifest = parseExtensionManifest({
            ...validManifest(),
            id: 'deployer.ntfy',
            publisher: { id: 'acme', displayName: 'Acme' },
            runs: { class: 'declarative' },
        })
        const result = verifySignedManifest(signEnvelope(manifest), trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('publisher-mismatch')
    })

    it('rejects third-party in-process extensions', () => {
        const manifest = parseExtensionManifest({
            ...validManifest(),
            id: 'acme.builder',
            publisher: { id: 'acme', displayName: 'Acme' },
            kinds: ['builder'],
            runs: { class: 'in-process', entry: '@deployer/ext-buildpacks' },
            contributions: {},
        })
        const result = verifySignedManifest(signEnvelope(manifest), trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('third-party-not-allowed')
    })

    it('rejects an incompatible platform range', () => {
        const manifest = parseExtensionManifest({
            ...validManifest(),
            engines: { platform: '^9.0.0', protocol: 1 },
        })
        const result = verifySignedManifest(signEnvelope(manifest), trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('incompatible-platform')
    })

    it('rejects an incompatible protocol', () => {
        const manifest = parseExtensionManifest({
            ...validManifest(),
            engines: { platform: '^1.4.0', protocol: 2 },
        })
        const result = verifySignedManifest(signEnvelope(manifest), trust)
        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.reason).toBe('incompatible-protocol')
    })

    it('accepts a valid worker bundle at the 32 MiB limit', () => {
        const manifest = workerManifest()
        const result = verifySignedManifest(
            signEnvelope(manifest, {
                bundle: {
                    digest: 'a'.repeat(64),
                    bytes: MAX_BUNDLE_BYTES,
                },
            }),
            trust
        )
        expect(result.ok).toBe(true)
    })

    it('rejects an oversized worker bundle and a malformed bundle digest', () => {
        const manifest = workerManifest()
        const oversized = verifySignedManifest(
            signEnvelope(manifest, {
                bundle: {
                    digest: 'a'.repeat(64),
                    bytes: MAX_BUNDLE_BYTES + 1,
                },
            }),
            trust
        )
        expect(oversized.ok).toBe(false)
        if (!oversized.ok) expect(oversized.error.reason).toBe('payload')

        const badDigest = verifySignedManifest(
            signEnvelope(manifest, {
                bundle: { digest: 'not-a-digest', bytes: 10 },
            }),
            trust
        )
        expect(badDigest.ok).toBe(false)
        if (!badDigest.ok) expect(badDigest.error.reason).toBe('payload')
    })
})
