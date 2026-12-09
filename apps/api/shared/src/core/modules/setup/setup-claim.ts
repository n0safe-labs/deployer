import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * The setup claim token — proof the caller received the URL the installer
 * printed on the node's console.
 *
 * ── WHY IT IS DERIVED AND NOT A NEW ENV KEY ─────────────────────────────────
 * The only secret setup already has is `AUTH_SECRET`, and it is per-install by
 * construction. Deriving the claim from it needs no extra compose/env wiring and
 * no persisted plaintext row, and the installer can print the same value with
 * one `openssl` call. The trade-off is deliberate and bounded: the token lives
 * as long as `AUTH_SECRET` (no per-run rotation) and anyone who can read
 * `AUTH_SECRET` already owns the install. Rotate `AUTH_SECRET` to rotate it.
 *
 * ── WHAT IT PROVES, AND WHAT IT DOES NOT ────────────────────────────────────
 * It gates the anonymous setup mutations (trigger, probes) against a stranger
 * who can reach the setup hostname during the onboarding window. It is NOT an
 * account, a session, or a replacement for auth: the wizard creates the first
 * account, so there is nothing to authenticate against yet.
 */
const CLAIM_CONTEXT = 'deployer/setup-claim/v1'

/**
 * The header carrying the claim token.
 *
 * Mirrors `SETUP_CLAIM_HEADER` in `@deployer/bff-contracts` (the client-facing
 * constant). Duplicated rather than imported because `shared` must not depend on
 * the contract package; the two strings are trivial and the contract's own JSDoc
 * names this one as the pairing.
 */
export const SETUP_CLAIM_HEADER = 'x-setup-claim'

/** 32 hex characters: enough to be unguessable, short enough to type. */
const CLAIM_LENGTH = 32

/**
 * The token for a deployment, or `null` when the deployment has no secret.
 *
 * A deployment without `AUTH_SECRET` cannot derive one, and claim enforcement is
 * then OFF (a dev box). That is an explicit branch rather than an empty token:
 * an empty expected value must never be compared as if it were a secret.
 */
export function deriveSetupClaimToken(
    authSecret: string | undefined
): string | null {
    if (authSecret === undefined || authSecret.length === 0) return null
    return createHmac('sha256', authSecret)
        .update(CLAIM_CONTEXT)
        .digest('hex')
        .slice(0, CLAIM_LENGTH)
}

/**
 * The token this deployment expects.
 *
 * The installer issues ONE value and the setup app forwards it, so an explicit
 * `SETUP_CLAIM_TOKEN` wins. A bare `docker compose up` (or an older install)
 * has no such value; fall back to the HMAC derived from `AUTH_SECRET` so the
 * historical behaviour keeps working. `null` means claims are off entirely.
 */
export function resolveSetupClaimToken(
    configured: string | undefined,
    authSecret: string | undefined
): string | null {
    const supplied = configured?.trim() ?? ''
    if (supplied.length > 0) return supplied
    return deriveSetupClaimToken(authSecret)
}

/** How a supplied token compares to the deployment's. */
export type SetupClaimVerdict = 'not-configured' | 'ok' | 'refused'

/**
 * Compare a supplied token in constant time.
 *
 * `not-configured` means this deployment does not enforce claims at all, so the
 * caller proceeds (dev). `refused` is the only state that must block.
 */
export function verifySetupClaim(
    supplied: string | null,
    expected: string | null
): SetupClaimVerdict {
    if (expected === null) return 'not-configured'
    if (supplied === null || supplied.length === 0) return 'refused'

    const a = Buffer.from(supplied.trim())
    const b = Buffer.from(expected)
    if (a.length !== b.length) return 'refused'
    return timingSafeEqual(a, b) ? 'ok' : 'refused'
}

/**
 * Read the claim token from an oRPC context's request, whichever transport
 * shape handed it over (web `Headers`, or Node's lower-cased record).
 */
export function setupClaimFromRequest(request: unknown): string | null {
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers instanceof Headers) {
        return headers.get(SETUP_CLAIM_HEADER)
    }
    if (headers === null || typeof headers !== 'object') return null

    const value: unknown =
        Reflect.get(headers, SETUP_CLAIM_HEADER) ??
        Reflect.get(headers, 'X-Setup-Claim')
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
    return null
}
