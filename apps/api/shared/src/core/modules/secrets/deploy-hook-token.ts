import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * The per-service deploy-hook token (`DEPLOY-081`).
 *
 * ── WHY THE TOKEN IS HASHED, NOT ENCRYPTED ─────────────────────────────────
 * Nobody needs to read it back: it is compared, never displayed. Storing only its
 * SHA-256 means a database dump does not hand out deploy access, and a read path
 * that forgets to mask cannot leak what it does not hold. The raw value exists
 * exactly once, in the response to the create/rotate call.
 *
 * ── WHY `timingSafeEqual` ─────────────────────────────────────────────────
 * A plain `===` on the hash leaks, through timing, how many leading bytes of a
 * guess are right. The comparison below is over fixed-length buffers, which is
 * the one thing `timingSafeEqual` requires.
 */

/** Marks the token as a deploy hook for secret scanners, and gives operators something to recognise. */
export const DEPLOY_HOOK_TOKEN_PREFIX = 'dkh_'

/** How many leading characters are kept for display (`dkh_` + 8). Far too few to be usable as a credential. */
const DISPLAY_PREFIX_LENGTH = DEPLOY_HOOK_TOKEN_PREFIX.length + 8

/** A fresh hook token: `dkh_` + 32 random bytes, base64url. */
export function generateDeployHookToken(): string {
    return `${DEPLOY_HOOK_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

/** What is stored beside the hash: enough to tell hooks apart, nothing that authenticates. */
export function deployHookTokenDisplayPrefix(token: string): string {
    return token.slice(0, DISPLAY_PREFIX_LENGTH)
}

/** The stored form of a raw token. */
export function hashDeployHookToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * Constant-time check of a presented token against a stored hash.
 *
 * A missing/empty stored hash means "no hook configured", never a match: the
 * comparison must not succeed on an empty string.
 */
export function verifyDeployHookToken(
    presented: string,
    storedHash: string | null
): boolean {
    if (storedHash === null || storedHash === '' || presented === '') {
        return false
    }
    const presentedHash = Buffer.from(hashDeployHookToken(presented), 'hex')
    const stored = Buffer.from(storedHash, 'hex')
    // A malformed stored hash would throw in `timingSafeEqual`; a length
    // mismatch is a non-match either way.
    if (presentedHash.length !== stored.length) return false
    return timingSafeEqual(presentedHash, stored)
}
