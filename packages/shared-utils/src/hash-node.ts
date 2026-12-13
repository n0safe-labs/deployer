import { createHash } from 'node:crypto'

/**
 * SHA-256 of a string or bytes, as lowercase hex, synchronously via
 * `node:crypto`.
 *
 * Node/Bun only. Kept on its own subpath so the browser-safe async form
 * (`@deployer/shared-utils/hash`) never pulls in `node:crypto`.
 */
export const sha256Hex = (input: string | Uint8Array): string =>
    createHash('sha256').update(input).digest('hex')
