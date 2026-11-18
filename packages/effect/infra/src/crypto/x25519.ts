import { Buffer } from 'node:buffer'

/**
 * The one X25519 path in the platform.
 *
 * WireGuard keys (`wg genkey` / `wg pubkey`, base64 of 32 raw bytes) are Curve25519 scalars, and so are the roster
 * keys peers publish. WebCrypto speaks X25519 natively, so these helpers are all that stands between a stored base64
 * key and an audited key-agreement — no home-grown curve maths, no extra dependency.
 *
 * `importX25519PrivateKey` wraps the raw scalar in the fixed PKCS#8 DER header WebCrypto requires (RFC 8410);
 * `hkdfAesGcmKey` is the same HKDF-SHA256 → AES-256-GCM derivation the at-rest key ring uses (`key-ring.ts`), so a
 * recipient-specific scheme (ECIES) and the symmetric `SecretBox` are built from the same primitives with different
 * inputs, not from two crypto stacks.
 */

export const X25519_KEY_BYTES = 32

/** RFC 8410 PKCS#8 prefix for an X25519 private key: the 32-byte scalar follows it. */
const PKCS8_X25519_PREFIX = Buffer.from(
    '302e020100300506032b656e04220420',
    'hex'
)

/** A base64 key that decodes to exactly 32 bytes, or null. Never throws. */
export function decodeX25519Key(text: string): Buffer | null {
    const bytes = Buffer.from(text, 'base64')
    return bytes.length === X25519_KEY_BYTES ? bytes : null
}

/** Import a raw base64 private key for key agreement. Throws only when the input is not a 32-byte key. */
export async function importX25519PrivateKey(
    privateKey: string
): Promise<CryptoKey> {
    const raw = decodeX25519Key(privateKey)
    if (raw === null)
        throw new RangeError('X25519 private key must be 32 base64 bytes')
    return crypto.subtle.importKey(
        'pkcs8',
        Uint8Array.from(Buffer.concat([PKCS8_X25519_PREFIX, raw])),
        { name: 'X25519' },
        false,
        ['deriveBits']
    )
}

/** Import a raw base64 public key as a key-agreement peer. */
export async function importX25519PublicKey(
    publicKey: string
): Promise<CryptoKey> {
    const raw = decodeX25519Key(publicKey)
    if (raw === null)
        throw new RangeError('X25519 public key must be 32 base64 bytes')
    return crypto.subtle.importKey(
        'raw',
        Uint8Array.from(raw),
        { name: 'X25519' },
        false,
        []
    )
}

/** The 32-byte shared secret between a private key and a peer's public key. */
export async function x25519SharedSecret(
    privateKey: CryptoKey,
    publicKey: CryptoKey
): Promise<ArrayBuffer> {
    return crypto.subtle.deriveBits(
        { name: 'X25519', public: publicKey },
        privateKey,
        256
    )
}

/**
 * HKDF-SHA256 → AES-256-GCM key from a shared secret. Same algorithm and salt discipline as the key ring; the caller
 * supplies the purpose-bound `info` and salt, which is what keeps two uses of one secret apart.
 *
 * The AES key is non-extractable (nothing needs its bytes) and the HKDF base key must be non-extractable in Bun.
 */
export async function hkdfAesGcmKey(input: {
    readonly secret: Uint8Array
    readonly salt: Uint8Array
    readonly info: Uint8Array
}): Promise<CryptoKey> {
    // `Uint8Array.from` yields an ArrayBuffer-backed view, which is what `BufferSource` means under TS 5.7.
    const material = await crypto.subtle.importKey(
        'raw',
        Uint8Array.from(input.secret),
        'HKDF',
        false,
        ['deriveKey']
    )
    return crypto.subtle.deriveKey(
        {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: Uint8Array.from(input.salt),
            info: Uint8Array.from(input.info),
        },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    )
}
