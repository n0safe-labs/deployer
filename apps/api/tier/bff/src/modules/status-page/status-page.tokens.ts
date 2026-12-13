import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Subscription tokens: random once, hashed at rest, compared in constant time.
 *
 * A confirm/unsubscribe link is a bearer credential, so the row stores only its
 * SHA-256 hex digest (`confirm_token_hash` / `unsubscribe_token_hash`). A leaked
 * database dump then yields no usable links, and the lookup hashes the presented
 * token and compares digests with `timingSafeEqual` instead of string equality.
 */

/** How long a confirmation link stays spendable. */
export const SUBSCRIPTION_CONFIRM_TTL_MS = 48 * 60 * 60 * 1000

/** A fresh bearer token: 256 bits, URL-safe, shown to the subscriber exactly once. */
export function generateSubscriptionToken(): string {
    return randomBytes(32).toString('base64url')
}

/** The stored form of a token. SHA-256 hex; the token itself is never persisted. */
export function hashSubscriptionToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * Constant-time digest comparison.
 *
 * Lengths are checked first because `timingSafeEqual` throws on a mismatch, and a
 * malformed stored hash must read as "no match", never as a 500.
 */
export function subscriptionTokenHashesEqual(
    presentedHash: string,
    storedHash: string
): boolean {
    if (presentedHash.length !== storedHash.length) return false
    const presented = Buffer.from(presentedHash, 'utf8')
    const stored = Buffer.from(storedHash, 'utf8')
    if (presented.length !== stored.length) return false
    return timingSafeEqual(presented, stored)
}

/** Is a stored confirm hash the digest of this token? */
export function tokenMatchesHash(token: string, storedHash: string): boolean {
    return subscriptionTokenHashesEqual(
        hashSubscriptionToken(token),
        storedHash
    )
}
