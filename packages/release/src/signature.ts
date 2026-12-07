import {
    createHash,
    createPrivateKey,
    createPublicKey,
    sign,
    verify,
    type KeyObject,
} from 'node:crypto'

import type { ReleaseSignature } from './manifest'

const textEncoder = new TextEncoder()

/**
 * RFC 8785-style canonical JSON: object keys sorted by UTF-16 code unit, no insignificant
 * whitespace, arrays in order. The signature is computed over these bytes, never over the
 * pretty-printed file, so a reformat cannot invalidate a release.
 */
export const canonicalJson = (value: unknown): string => {
    const encode = (input: unknown): string => {
        if (input === null) return 'null'
        switch (typeof input) {
            case 'boolean':
                return input ? 'true' : 'false'
            case 'number': {
                if (!Number.isFinite(input))
                    throw new TypeError(
                        'Cannot canonicalize a non-finite number'
                    )
                if (Object.is(input, -0)) return '0'
                return JSON.stringify(input)
            }
            case 'string':
                return JSON.stringify(input)
            case 'object': {
                if (Array.isArray(input))
                    return `[${input.map(encode).join(',')}]`
                const prototype = Object.getPrototypeOf(input) as unknown
                if (prototype !== null && prototype !== Object.prototype)
                    throw new TypeError(
                        'Cannot canonicalize a non-plain object (Date, Map, class instance)'
                    )
                const record = input as Record<string, unknown>
                const entries = Object.keys(record)
                    .filter((key) => record[key] !== undefined)
                    .sort()
                    .map(
                        (key) => `${JSON.stringify(key)}:${encode(record[key])}`
                    )
                return `{${entries.join(',')}}`
            }
            default:
                throw new TypeError(
                    `Cannot canonicalize a value of type ${typeof input}`
                )
        }
    }
    return encode(value)
}

const unsigned = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return value
    const copy: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (key !== 'signature') copy[key] = entry
    }
    return copy
}

/** The exact UTF-8 bytes a manifest/channel-index signature covers (signature removed). */
export const signingBytes = (value: unknown): Uint8Array =>
    textEncoder.encode(canonicalJson(unsigned(value)))

/** SHA-256 of a manifest's signing bytes, independent of file formatting. */
export const hashManifest = (manifest: unknown): string =>
    sha256Hex(signingBytes(manifest))

export const sha256Hex = (input: string | Uint8Array): string =>
    createHash('sha256').update(input).digest('hex')

export type Ed25519Key = string | Buffer | KeyObject

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

const isKeyObject = (key: Ed25519Key): key is KeyObject =>
    typeof key === 'object' && !Buffer.isBuffer(key)

const keyText = (key: string | Buffer): string =>
    Buffer.isBuffer(key) ? key.toString('utf8') : key

const loadPublicKey = (key: Ed25519Key): KeyObject => {
    if (isKeyObject(key)) return key
    const text = keyText(key).trim()
    if (text.includes('BEGIN')) return createPublicKey(text)
    const der = Buffer.from(text.replace(/\s+/g, ''), 'base64')
    if (der.length === 32)
        return createPublicKey({
            key: Buffer.concat([SPKI_ED25519_PREFIX, der]),
            format: 'der',
            type: 'spki',
        })
    return createPublicKey({ key: der, format: 'der', type: 'spki' })
}

const loadPrivateKey = (key: Ed25519Key): KeyObject => {
    if (isKeyObject(key)) return key
    const text = keyText(key).trim()
    if (text.includes('BEGIN')) return createPrivateKey(text)
    return createPrivateKey({
        key: Buffer.from(text.replace(/\s+/g, ''), 'base64'),
        format: 'der',
        type: 'pkcs8',
    })
}

const decodeSignature = (value: string | Uint8Array): Buffer => {
    if (typeof value !== 'string') return Buffer.from(value)
    const trimmed = value.trim()
    if (
        /^[0-9a-f]+$/i.test(trimmed) &&
        (trimmed.length === 128 || trimmed.length === 64)
    )
        return Buffer.from(trimmed, 'hex')
    return Buffer.from(trimmed.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

type RawSignature = {
    readonly algorithm: string
    readonly keyId: string
    readonly value: string
}

const asSignature = (value: unknown): RawSignature | null => {
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    if (typeof record.algorithm !== 'string') return null
    if (typeof record.keyId !== 'string' || record.keyId.length === 0)
        return null
    if (typeof record.value !== 'string' || record.value.length === 0)
        return null
    return {
        algorithm: record.algorithm,
        keyId: record.keyId,
        value: record.value,
    }
}

export type SignatureVerification = {
    readonly valid: boolean
    readonly keyId: string | null
    readonly reason: string | null
    /** The signature value that was checked (embedded or detached). */
    readonly signature: string | null
}

export type VerifySignatureOptions = {
    /** One key for every release, or a fallback when `publicKeys` has no matching id. */
    readonly publicKey?: Ed25519Key
    /** Keys by key id. A key id that is not in the map is a hard failure. */
    readonly publicKeys?: Readonly<Record<string, Ed25519Key>>
    /** Overrides the embedded signature value. */
    readonly detachedSignature?: string | Uint8Array
    /** Assumed key id for a detached-only signature. */
    readonly keyId?: string
    /** Rejects an embedded signature that names another key. */
    readonly expectedKeyId?: string
    /** A missing signature is a failure. Production always sets this. */
    readonly requireSignature?: boolean
}

const resolveKey = (
    requestedKeyId: string | undefined,
    options: VerifySignatureOptions
): { readonly keyId: string; readonly key: Ed25519Key } | null => {
    const publicKeys = options.publicKeys
    if (publicKeys !== undefined) {
        if (requestedKeyId !== undefined) {
            const matching = publicKeys[requestedKeyId]
            if (matching !== undefined)
                return { keyId: requestedKeyId, key: matching }
        }
        const entries = Object.entries(publicKeys)
        if (entries.length === 1 && entries[0] !== undefined) {
            const only = entries[0]
            if (requestedKeyId === undefined || requestedKeyId === 'detached')
                return { keyId: only[0], key: only[1] }
        }
        if (requestedKeyId !== undefined) return null
    }
    if (options.publicKey !== undefined)
        return {
            keyId: requestedKeyId ?? options.keyId ?? 'configured',
            key: options.publicKey,
        }
    return null
}

const verifySignatureValue = (
    value: unknown,
    signature: { readonly keyId: string; readonly value: string },
    options: VerifySignatureOptions
): SignatureVerification => {
    if (
        options.expectedKeyId !== undefined &&
        signature.keyId !== options.expectedKeyId
    ) {
        return {
            valid: false,
            keyId: signature.keyId,
            reason: `Manifest is signed by key '${signature.keyId}', expected '${options.expectedKeyId}'`,
            signature: signature.value,
        }
    }
    const resolved = resolveKey(signature.keyId, options)
    if (resolved === null) {
        return {
            valid: false,
            keyId: signature.keyId,
            reason: `No verification key configured for key id '${signature.keyId}'`,
            signature: signature.value,
        }
    }
    try {
        const valid = verify(
            null,
            signingBytes(value),
            loadPublicKey(resolved.key),
            decodeSignature(signature.value)
        )
        return {
            valid,
            keyId: resolved.keyId,
            reason: valid
                ? null
                : `Manifest signature does not verify with key '${resolved.keyId}'`,
            signature: signature.value,
        }
    } catch (cause) {
        return {
            valid: false,
            keyId: resolved.keyId,
            reason: `Signature verification failed: ${cause instanceof Error ? cause.message : String(cause)}`,
            signature: signature.value,
        }
    }
}

/** Verifies an embedded or detached signature over the canonical manifest bytes. */
export const verifyManifestSignature = (
    manifest: unknown,
    options: VerifySignatureOptions
): SignatureVerification => {
    const record =
        typeof manifest === 'object' && manifest !== null
            ? (manifest as Record<string, unknown>)
            : {}
    const embedded = asSignature(record.signature)
    const detached = options.detachedSignature
    const value = detached ?? embedded?.value
    const keyId = options.keyId ?? embedded?.keyId ?? 'detached'

    if (value === undefined) {
        if (options.requireSignature === true) {
            return {
                valid: false,
                keyId: null,
                reason: 'Release manifest has no signature',
                signature: null,
            }
        }
        return {
            valid: true,
            keyId: null,
            reason: null,
            signature: null,
        }
    }
    if (embedded !== null && embedded.algorithm !== 'ed25519') {
        return {
            valid: false,
            keyId: embedded.keyId,
            reason: `Unsupported signature algorithm '${embedded.algorithm}'`,
            signature: embedded.value,
        }
    }
    const signature: RawSignature = {
        algorithm: 'ed25519',
        keyId,
        value:
            typeof value === 'string'
                ? value
                : Buffer.from(value).toString('base64'),
    }
    return verifySignatureValue(manifest, signature, options)
}

/** Verifies the mandatory signature on a channel index. */
export const verifyChannelIndexSignature = (
    index: unknown,
    options: VerifySignatureOptions
): SignatureVerification => {
    const record =
        typeof index === 'object' && index !== null
            ? (index as Record<string, unknown>)
            : {}
    const signature = asSignature(record.signature)
    if (signature === null) {
        return {
            valid: false,
            keyId: null,
            reason: 'Channel index has no signature',
            signature: null,
        }
    }
    if (signature.algorithm !== 'ed25519') {
        return {
            valid: false,
            keyId: signature.keyId,
            reason: `Unsupported signature algorithm '${signature.algorithm}'`,
            signature: signature.value,
        }
    }
    return verifySignatureValue(index, signature, options)
}

/** Signs canonical manifest bytes; used by the release workflow and by specs. */
export const signManifestSignature = (
    manifest: unknown,
    privateKey: Ed25519Key,
    keyId: string
): ReleaseSignature => ({
    algorithm: 'ed25519',
    keyId,
    value: sign(
        null,
        signingBytes(manifest),
        loadPrivateKey(privateKey)
    ).toString('base64'),
})

/** A detached `.sig` file contains exactly this base64 value. */
export const signDetachedSignature = (
    value: unknown,
    privateKey: Ed25519Key
): string =>
    sign(null, signingBytes(value), loadPrivateKey(privateKey)).toString(
        'base64'
    )
