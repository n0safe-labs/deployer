import { createHash, randomBytes, randomUUID } from 'node:crypto'

/**
 * Dev-session token primitives (S082–S084).
 *
 * The token is an opaque random secret. It encodes no claims: the claims
 * `{ sessionId, tokenId, serviceId, projectId, subjectUserId }` are bound to
 * the session row keyed by `tokenId`, and only the SHA-256 hash of the token
 * is persisted. Possession is proven by hashing the presented token and
 * comparing hashes; scope is then checked against the row.
 */
export function hashDevSessionToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

export type GeneratedDevSessionToken = {
    readonly token: string
    readonly tokenId: string
}

export type DevSessionTokenGeneratorShape = {
    readonly generate: () => GeneratedDevSessionToken
}

/** Default generator: 32 bytes of entropy, hex-encoded, with a fresh token id. */
export function generateDevSessionToken(): GeneratedDevSessionToken {
    return {
        token: randomBytes(32).toString('hex'),
        tokenId: randomUUID(),
    }
}

export const defaultDevSessionTokenGenerator: DevSessionTokenGeneratorShape = {
    generate: generateDevSessionToken,
}
