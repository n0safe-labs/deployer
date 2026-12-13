/**
 * The browser/CLI end-to-end codec for hosted setup.
 *
 * Pure WebCrypto so the SAME implementation runs in the CLI (Bun/Node) and in
 * the static browser artifact. It is not a second crypto stack: X25519,
 * HKDF-SHA256 and AES-256-GCM are the primitives the platform already uses.
 */

import { sha256HexAsync } from '@deployer/shared-utils/hash'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** WebCrypto's DOM types require an ArrayBuffer-backed view under TS 5.7. */
const buffer = (value: Uint8Array): ArrayBuffer =>
    value.buffer.slice(
        value.byteOffset,
        value.byteOffset + value.byteLength
    ) as ArrayBuffer

export type X25519KeyPair = {
    readonly publicKey: string
    /** Kept in memory; never serialized. */
    readonly privateKey: CryptoKey
}

export function base64UrlEncode(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '')
}

export function base64UrlDecode(value: string): Uint8Array {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    return bytes
}

export function randomBytes(length: number): Uint8Array {
    const bytes = new Uint8Array(length)
    crypto.getRandomValues(bytes)
    return bytes
}

export async function generateX25519KeyPair(): Promise<X25519KeyPair> {
    const pair = await crypto.subtle.generateKey({ name: 'X25519' }, true, [
        'deriveBits',
    ])
    const publicKey = new Uint8Array(
        await crypto.subtle.exportKey('raw', pair.publicKey)
    )
    return {
        publicKey: base64UrlEncode(publicKey),
        privateKey: pair.privateKey,
    }
}

export async function importX25519PublicKey(
    publicKey: string
): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        'raw',
        buffer(base64UrlDecode(publicKey)),
        { name: 'X25519' },
        false,
        []
    )
}

/** X25519 → HKDF-SHA256 → AES-256-GCM key, bound to one session. */
export async function deriveSessionKey(input: {
    readonly privateKey: CryptoKey
    readonly peerPublicKey: string
    readonly sessionId: string
}): Promise<CryptoKey> {
    const peer = await importX25519PublicKey(input.peerPublicKey)
    const shared = await crypto.subtle.deriveBits(
        { name: 'X25519', public: peer },
        input.privateKey,
        256
    )
    const material = await crypto.subtle.importKey(
        'raw',
        shared,
        'HKDF',
        false,
        ['deriveKey']
    )
    return crypto.subtle.deriveKey(
        {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: encoder.encode('deployer/setup/e2e/v1'),
            info: encoder.encode(`session:${input.sessionId}`),
        },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    )
}

export async function sealJson(
    key: CryptoKey,
    payload: unknown,
    aad: string
): Promise<{ readonly nonce: string; readonly ciphertext: string }> {
    const nonce = randomBytes(12)
    const ciphertext = await crypto.subtle.encrypt(
        {
            name: 'AES-GCM',
            iv: buffer(nonce),
            additionalData: buffer(encoder.encode(aad)),
        },
        key,
        buffer(encoder.encode(JSON.stringify(payload)))
    )
    return {
        nonce: base64UrlEncode(nonce),
        ciphertext: base64UrlEncode(new Uint8Array(ciphertext)),
    }
}

export async function openJson(
    key: CryptoKey,
    envelope: { readonly nonce: string; readonly ciphertext: string },
    aad: string
): Promise<unknown> {
    const plaintext = await crypto.subtle.decrypt(
        {
            name: 'AES-GCM',
            iv: buffer(base64UrlDecode(envelope.nonce)),
            additionalData: buffer(encoder.encode(aad)),
        },
        key,
        buffer(base64UrlDecode(envelope.ciphertext))
    )
    return JSON.parse(decoder.decode(plaintext)) as unknown
}

export async function hmacSha256Base64Url(
    secret: string,
    value: string
): Promise<string> {
    const key = await crypto.subtle.importKey(
        'raw',
        buffer(encoder.encode(secret)),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    )
    return base64UrlEncode(
        new Uint8Array(
            await crypto.subtle.sign('HMAC', key, buffer(encoder.encode(value)))
        )
    )
}

/**
 * SHA-256 as lowercase hex, via the shared WebCrypto implementation. The
 * `sha256Hex` name is kept so existing callers (the CLI tunnel service,
 * `fingerprint`) are unchanged; the input widens from `string` to
 * `string | Uint8Array`.
 */
export const sha256Hex = sha256HexAsync

/** The browser verifies this with the claim token; the relay only sees the MAC. */
export function keyMacInput(input: {
    readonly sessionId: string
    readonly cliPublicKey: string
    readonly cliNonce: string
}): string {
    return `cli-key|${input.sessionId}|${input.cliPublicKey}|${input.cliNonce}`
}

/** The browser proves the claim without sending it. */
export function claimProofInput(input: {
    readonly sessionId: string
    readonly browserPublicKey: string
    readonly browserNonce: string
}): string {
    return `hello|${input.sessionId}|${input.browserPublicKey}|${input.browserNonce}`
}

/**
 * The pairing-code fallback proof input.
 *
 * A browser that only has the short code proves possession of that code and
 * binds the proof to its ephemeral key and nonce. The CLI verifies the code
 * separately, so the proof input always carries the canonical code value.
 */
export function codeProofInput(input: {
    readonly sessionId: string
    readonly code: string
    readonly browserPublicKey: string
    readonly browserNonce: string
}): string {
    return `code|${input.sessionId}|${input.code}|${input.browserPublicKey}|${input.browserNonce}`
}

/**
 * Canonical Crockford form of a human-entered pairing code.
 *
 * The terminal prints `ABCD-EFGH`; a browser may send lower case, spaces or
 * the ambiguous `O`/`I`/`L` characters. The CLI and the UI normalize with the
 * same function so the HMAC covers exactly the code the CLI stored.
 */
export function normalizePairingCode(value: string): string {
    return value
        .toUpperCase()
        .replace(/[^0-9A-Z]/g, '')
        .replace(/O/g, '0')
        .replace(/[IL]/g, '1')
}

export async function fingerprint(publicKey: string): Promise<string> {
    const hex = await sha256Hex(publicKey)
    return (
        hex
            .slice(0, 8)
            .match(/.{1,2}/g)
            ?.join(':') ?? hex.slice(0, 8)
    )
}

/** AAD binds ciphertext to the outer routing fields, so it cannot be replayed
 *  against another session, kind or sequence. */
export function envelopeAad(input: {
    readonly sessionId: string
    readonly kind: string
    readonly sequence: number
    readonly expiresAt: number
}): string {
    return `${input.sessionId}|${input.kind}|${String(input.sequence)}|${String(input.expiresAt)}`
}
