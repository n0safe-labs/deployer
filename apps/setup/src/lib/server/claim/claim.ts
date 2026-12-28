import {
    createHash,
    randomBytes,
    timingSafeEqual as nodeTimingSafeEqual,
} from 'node:crypto'

import { SETUP_CLAIM_COOKIE, SETUP_CLAIM_HEADER } from '../../claim-constants'
import { CLAIM_TOKEN_MIN } from '../../env'

export { SETUP_CLAIM_COOKIE, SETUP_CLAIM_HEADER }

/**
 * The one-time operator claim gate (SETUP-003), as pure decisions.
 *
 * The wizard mints the first super-admin and drives the Docker socket on the operator's behalf,
 * and it is reachable through the bootstrap ingress. The claim is what stands between that
 * ingress and a stranger.
 *
 * ── WHAT THIS IS, AND WHAT IT IS NOT ─────────────────────────────────────────
 * An EDGE guard, not application auth: no user, no session, no database. It compares one bearer
 * value (printed by the installer, held in `SETUP_CLAIM_TOKEN`, or logged masked at boot) against
 * `SETUP_CLAIM_TOKEN`. Every `/setup/*` call is still forwarded byte-for-byte; this only decides
 * whether a request may pass.
 *
 * A claim URL (`/?claim=<token>`) is exchanged for an HttpOnly cookie so the token does not stay
 * in the address bar, history or Referer. The LINK is single-use: redeeming it once, or a
 * successful `/setup/trigger`, refuses every later exchange. The cookie keeps working until the
 * run finishes, because a retry after a failed stage is legitimate: it is a bearer for THIS run,
 * not a second way to claim.
 *
 * The claim also EXPIRES (`CLAIM_TTL_MS` after this process issued it). Setup keeps no state, so
 * the window is anchored to the process that printed the URL.
 *
 * ── WHAT IT GUARDS ───────────────────────────────────────────────────────────
 * Only what mutates or probes: `trigger`, the probes, the mesh calls and the hint dismissal.
 * `state`, `health`, `node-status` and `stream` stay anonymous: the page needs them before it can
 * show a claim prompt, and they only read.
 */

/** How long the exchanged cookie lives. Long enough for a full install plus retries. */
export const CLAIM_COOKIE_MAX_AGE_SECONDS = 8 * 60 * 60

/** How long a claim stays usable after this process issues it. */
export const CLAIM_TTL_MS = 24 * 60 * 60 * 1000

/**
 * Paths that need the claim: a short, explicit list rather than "everything except reads", so a
 * new read-only procedure is not locked out by accident while a new MUTATION must be added here
 * in the same change.
 */
const CLAIMED_PATHS: readonly RegExp[] = [
    /^\/setup\/trigger\/?$/,
    /^\/setup\/probe(?:\/|$)/,
    /^\/setup\/mesh(?:\/|$)/,
    /^\/setup\/session(?:\/|$)/,
    /^\/setup\/handover(?:\/|$)/,
    /^\/setup\/post-setup\/hints\/dismiss\/?$/,
]

export const isClaimedPath = (pathname: string): boolean =>
    CLAIMED_PATHS.some((pattern) => pattern.test(pathname))

export const isTriggerPath = (pathname: string): boolean =>
    /^\/setup\/trigger\/?$/.test(pathname)

/** The token to require. A value shorter than this cannot be the operator-issued one. */
export const isUsableClaimToken = (
    value: string | undefined
): value is string => value !== undefined && value.length >= CLAIM_TOKEN_MIN

/** A URL-safe token, for the case where no `SETUP_CLAIM_TOKEN` was supplied. */
export const generateClaimToken = (): string =>
    randomBytes(32).toString('base64url')

/** Short, non-reversible fingerprint for correlating a claim across logs without revealing it. */
export const claimTokenFingerprint = (token: string): string =>
    createHash('sha256').update(token).digest('hex').slice(0, 8)

/** Constant-time comparison; a length mismatch is refused without leaking through an exception. */
export function claimsMatch(left: string, right: string): boolean {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    return a.length === b.length && nodeTimingSafeEqual(a, b)
}

/**
 * Read one cookie without a cookie-parser dependency: the `cookie` header is a simple `;`-joined
 * list and the value is URL-safe, so no decoding is needed.
 */
export function readCookie(
    header: string | null | undefined,
    name: string
): string | undefined {
    if (header === null || header === undefined) return undefined
    for (const part of header.split(';')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        if (part.slice(0, separator).trim() === name) {
            return part.slice(separator + 1).trim()
        }
    }
    return undefined
}

/** The claim a request presents: the explicit header first, then the exchanged cookie. */
export function presentedClaim(
    headerClaim: string | null | undefined,
    cookieHeader: string | null | undefined
): string | undefined {
    if (typeof headerClaim === 'string' && headerClaim.length > 0) {
        return headerClaim
    }
    const cookie = readCookie(cookieHeader, SETUP_CLAIM_COOKIE)
    return cookie !== undefined && cookie.length > 0 ? cookie : undefined
}

/** The facts the guard tracks for the run. Mutated by `decideClaim` and `markTriggerOutcome`. */
export interface ClaimState {
    /** A successful `/setup/trigger` ended the run: no new claim. */
    completed: boolean
    /** The claim LINK was redeemed once; the cookie it set stays valid. */
    exchanged: boolean
}

export interface ClaimRequest {
    pathname: string
    searchParams: URLSearchParams
    headerClaim: string | null | undefined
    cookieHeader: string | null | undefined
    /** The request reached the browser over https, so the cookie may be `Secure`. */
    secure: boolean
}

export interface ClaimContext {
    token: string
    state: ClaimState
    /** Absolute deadline, epoch ms. */
    expiresAt: number
    now: number
}

export interface ClaimCookie {
    name: string
    value: string
    maxAgeSeconds: number
    secure: boolean
}

export type ClaimRefusalReason =
    | 'expired'
    | 'completed'
    | 'reused'
    | 'invalid_token'
    | 'missing_claim'

export type ClaimDecision =
    | { action: 'pass' }
    | {
          action: 'refuse'
          status: 401 | 410
          reason: ClaimRefusalReason
          message: string
      }
    | { action: 'exchange'; redirectTo: string; cookie: ClaimCookie }

const EXPIRED_MESSAGE =
    'The setup claim has expired. Restart the setup service to mint a new claim URL.'

/**
 * Decide what the edge does with one request.
 *
 * `exchange` flips `state.exchanged`: the link is single-use, so the decision and the state
 * change are one step (the same as the Express guard this replaces).
 */
export function decideClaim(
    request: ClaimRequest,
    context: ClaimContext
): ClaimDecision {
    const { token, state, expiresAt, now } = context
    const expired = now >= expiresAt

    // ── Claim-link exchange ────────────────────────────────────────────────
    // `?claim=` can arrive on any path; a bookmark may carry it anywhere. A match sets the cookie
    // and redirects to the same path WITHOUT the token (other query parameters are kept).
    const link = request.searchParams.get('claim')
    if (link !== null && link.length > 0) {
        if (expired)
            return {
                action: 'refuse',
                status: 410,
                reason: 'expired',
                message: EXPIRED_MESSAGE,
            }
        if (state.completed) {
            return {
                action: 'refuse',
                status: 410,
                reason: 'completed',
                message:
                    'Setup already completed on this node; the claim link is no longer usable.',
            }
        }
        if (state.exchanged) {
            return {
                action: 'refuse',
                status: 410,
                reason: 'reused',
                message:
                    'This setup claim link was already used. Keep the wizard open on this origin: its claim cookie is still valid for this run.',
            }
        }
        if (!claimsMatch(link, token)) {
            return {
                action: 'refuse',
                status: 401,
                reason: 'invalid_token',
                message: 'Invalid setup claim token.',
            }
        }
        state.exchanged = true
        const rest = new URLSearchParams(request.searchParams)
        rest.delete('claim')
        const query = rest.toString()
        return {
            action: 'exchange',
            redirectTo:
                query === ''
                    ? request.pathname
                    : `${request.pathname}?${query}`,
            cookie: {
                name: SETUP_CLAIM_COOKIE,
                value: token,
                // Never outlive the claim itself.
                maxAgeSeconds: Math.max(
                    1,
                    Math.min(
                        CLAIM_COOKIE_MAX_AGE_SECONDS,
                        Math.floor((expiresAt - now) / 1000)
                    )
                ),
                secure: request.secure,
            },
        }
    }

    if (!isClaimedPath(request.pathname)) return { action: 'pass' }

    if (expired)
        return {
            action: 'refuse',
            status: 410,
            reason: 'expired',
            message: EXPIRED_MESSAGE,
        }

    const presented = presentedClaim(request.headerClaim, request.cookieHeader)
    if (presented === undefined) {
        return {
            action: 'refuse',
            status: 401,
            reason: 'missing_claim',
            message: `A setup claim token is required. Open the claim URL printed by the installer (${SETUP_CLAIM_HEADER} header or claim cookie).`,
        }
    }
    if (!claimsMatch(presented, token)) {
        return {
            action: 'refuse',
            status: 401,
            reason: 'invalid_token',
            message: `A setup claim token is required. Open the claim URL printed by the installer (${SETUP_CLAIM_HEADER} header or claim cookie).`,
        }
    }
    return { action: 'pass' }
}

/**
 * Record how `/setup/trigger` ended. A successful trigger ends the RUN: the link stays retired
 * and a retry is still possible through the cookie. Called by the proxy Route Handler, which is
 * the only place that sees the orchestrator's status.
 */
export function markTriggerOutcome(
    pathname: string,
    status: number,
    state: ClaimState
): boolean {
    if (!isTriggerPath(pathname) || status >= 400) return false
    const newlyCompleted = !state.completed
    state.completed = true
    return newlyCompleted
}
