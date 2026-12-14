const encoder = new TextEncoder()

/** WebCrypto's DOM types require an ArrayBuffer-backed view under TS 5.7. */
const buffer = (value: Uint8Array): ArrayBuffer =>
    value.buffer.slice(
        value.byteOffset,
        value.byteOffset + value.byteLength
    ) as ArrayBuffer

/**
 * SHA-256 of a string or bytes, as lowercase hex, via WebCrypto.
 *
 * Isomorphic (browser, Bun, Node) and free of `node:crypto`, so the async
 * path stays usable where Node builtins do not exist. For the synchronous
 * Node form use `@deployer/shared-utils/hash-node`.
 */
export async function sha256HexAsync(
    value: string | Uint8Array
): Promise<string> {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    const digest = new Uint8Array(
        await globalThis.crypto.subtle.digest('SHA-256', buffer(bytes))
    )
    return [...digest]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}
