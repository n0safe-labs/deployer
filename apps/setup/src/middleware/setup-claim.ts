import * as crypto from 'node:crypto'

import type { Request, Response, NextFunction, RequestHandler } from 'express'

/**
 * The one-time operator claim gate (SETUP-003).
 *
 * The wizard mints the first super-admin and drives the Docker socket on the
 * operator's behalf, and it is reachable through the bootstrap ingress. Until
 * now the only protection was binding that ingress to loopback: anyone who
 * reached the port owned the platform.
 *
 * ── WHAT THIS IS, AND WHAT IT IS NOT ─────────────────────────────────────────
 * This is an EDGE guard, not application auth: it has no user, no session and
 * no database. It compares one bearer value printed once (installer output /
 * setup log) against `SETUP_CLAIM_TOKEN`. The wizard's own contract stays
 * opaque — every `/setup/*` call is still forwarded byte-for-byte.
 *
 * A claim URL (`/?claim=<token>`) is exchanged for an HttpOnly cookie so the
 * token does not stay in the address bar, history or Referer. The LINK is
 * single-use: redeeming it once (or a successful `/setup/trigger`) refuses every
 * later exchange, so a leaked URL cannot re-claim a run that is already going.
 * The exchanged cookie keeps working until the run finishes, because a retry
 * after a failed stage is legitimate — it is a bearer for THIS run, not a second
 * way to claim.
 *
 * The claim also EXPIRES (`CLAIM_TTL_MS` after this process issued it). Setup
 * keeps no state, so the window is anchored to the process that printed the URL:
 * a claim link is not a permanent key to a node that was never configured.
 *
 * ── WHAT IT GUARDS ─────────────────────────────────────────────────────────
 * Only the operations that mutate or probe: `trigger`, the probes, the mesh
 * join/token calls and the hint dismissal. `state`, `health`, `node-status` and
 * `stream` stay anonymous: the page needs them before it can show a claim
 * prompt, and they read only. This is the same split SETUP-002 makes server-side;
 * the gate here stops a caller before the request ever reaches the orchestrator.
 */

/** The header CLI/CI callers use instead of a browser cookie. */
export const SETUP_CLAIM_HEADER = 'x-setup-claim'

/** The cookie the claim URL is exchanged for. */
export const SETUP_CLAIM_COOKIE = 'deployer_setup_claim'

/** How long the exchanged cookie lives. Long enough for a full onboarding run plus retries. */
const CLAIM_COOKIE_MAX_AGE_SECONDS = 8 * 60 * 60

/**
 * How long a claim stays usable after this process issues it.
 *
 * Setup is stateless, so the only honest anchor is the process that minted (or
 * logged) the claim URL: a restart mints/logs a new window, and a long-dead
 * link cannot be replayed against a node that is still unconfigured.
 */
export const CLAIM_TTL_MS = 24 * 60 * 60 * 1000

/**
 * The facts this middleware tracks for the run.
 *
 * `completed` — a successful `/setup/trigger` ended the run, so no new claim.
 * `exchanged` — the claim LINK was redeemed once; the cookie stays valid.
 * `expiresAt` — absolute deadline (epoch ms); defaults to `CLAIM_TTL_MS` from
 * guard construction when the caller does not pin it.
 */
export interface SetupClaimState {
    completed: boolean
    exchanged?: boolean
    expiresAt?: number
}

/**
 * Paths that need the claim.
 *
 * Deliberately a short, explicit list rather than "everything except reads": a
 * new read-only procedure added to the contract must not be locked out by
 * accident, while a new MUTATION must be added here in the same change.
 */
const CLAIMED_PATHS = [
    /^\/setup\/trigger\/?$/,
    /^\/setup\/probe(?:\/|$)/,
    /^\/setup\/mesh(?:\/|$)/,
    /^\/setup\/post-setup\/hints\/dismiss\/?$/,
]

const isClaimedPath = (path: string): boolean =>
    CLAIMED_PATHS.some((pattern) => pattern.test(path))

const timingSafeEqual = (left: string, right: string): boolean => {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    // `timingSafeEqual` throws on a length mismatch, which would itself leak the
    // length difference through the thrown error.
    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Read one cookie without adding `cookie-parser` as a dependency: this is the
 * whole of what the app needs, and the `cookie` header is a simple `;`-joined
 * list (the value is URL-safe, so no decoding is required).
 */
const readCookie = (
    header: string | undefined,
    name: string
): string | undefined => {
    if (header === undefined) return undefined
    for (const part of header.split(';')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        if (part.slice(0, separator).trim() === name) {
            return part.slice(separator + 1).trim()
        }
    }
    return undefined
}

/** The claim presented by the request: explicit header first, then the exchanged cookie. */
const presentedClaim = (req: Request): string | undefined => {
    const header = req.headers[SETUP_CLAIM_HEADER]
    if (typeof header === 'string' && header.length > 0) return header
    const cookie = readCookie(req.headers.cookie, SETUP_CLAIM_COOKIE)
    return cookie !== undefined && cookie.length > 0 ? cookie : undefined
}

/** The token to require. A value shorter than this cannot be the operator-issued one. */
export const isUsableClaimToken = (
    value: string | undefined
): value is string => value !== undefined && value.length >= 16

/** A URL-safe token, for the case where no `SETUP_CLAIM_TOKEN` was supplied. */
export const generateClaimToken = (): string =>
    crypto.randomBytes(32).toString('base64url')

/**
 * Build the guard.
 *
 * `state` carries what this middleware tracks: the claim link was redeemed
 * (`exchanged`), a successful `/setup/trigger` ended the run (`completed`), and
 * the absolute deadline for the whole claim.
 */
export function createSetupClaimGuard(
    token: string,
    state: SetupClaimState = { completed: false }
): RequestHandler {
    if (!isUsableClaimToken(token)) {
        throw new Error(
            'SETUP_CLAIM_TOKEN must be at least 16 characters, or omitted so the app can generate one'
        )
    }

    const expiresAt = state.expiresAt ?? Date.now() + CLAIM_TTL_MS
    const expired = (): boolean => Date.now() >= expiresAt

    /** One refusal for both the link and the mutating paths, so the reason is identical. */
    const refuseExpired = (res: Response): void => {
        res.status(410).json({
            message:
                'The setup claim has expired — restart the setup service to mint a new claim URL',
        })
    }

    return (req: Request, res: Response, next: NextFunction): void => {
        const path = req.path

        // ── Claim-link exchange ────────────────────────────────────────────
        // `?claim=` can arrive on any path; the wizard's page is `/`, but a
        // bookmark may carry it elsewhere. A match sets the cookie and redirects
        // to the same path WITHOUT the token.
        const query = req.query.claim
        if (typeof query === 'string' && query.length > 0) {
            if (expired()) {
                refuseExpired(res)
                return
            }
            if (state.completed) {
                res.status(410).json({
                    message:
                        'Setup already completed on this node; the claim link is no longer usable',
                })
                return
            }
            // Single-use: one redemption per run. The cookie set by the first
            // exchange keeps working for retries, so this never locks the
            // operator out of the run they are watching.
            if (state.exchanged === true) {
                res.status(410).json({
                    message:
                        'This setup claim link was already used — keep the wizard open on this origin (its claim cookie is still valid for this run)',
                })
                return
            }
            if (!timingSafeEqual(query, token)) {
                res.status(401).json({ message: 'Invalid setup claim token' })
                return
            }
            state.exchanged = true
            res.cookie(SETUP_CLAIM_COOKIE, token, {
                httpOnly: true,
                sameSite: 'strict',
                secure: req.secure,
                path: '/',
                // Never outlive the claim itself.
                maxAge: Math.min(
                    CLAIM_COOKIE_MAX_AGE_SECONDS * 1000,
                    Math.max(1_000, expiresAt - Date.now())
                ),
            })
            res.redirect(302, path)
            return
        }

        if (!isClaimedPath(path)) {
            next()
            return
        }

        if (expired()) {
            refuseExpired(res)
            return
        }

        const presented = presentedClaim(req)
        if (presented === undefined || !timingSafeEqual(presented, token)) {
            res.status(401).json({
                message: `A setup claim token is required — open the claim URL printed by the installer (${SETUP_CLAIM_HEADER} header or claim cookie)`,
            })
            return
        }

        // A successful trigger ends the RUN: the link stays retired and a retry is
        // still possible through the cookie. The response is still the
        // orchestrator's; only its status is observed.
        if (path === '/setup/trigger' || path === '/setup/trigger/') {
            res.on('finish', () => {
                if (res.statusCode < 400) state.completed = true
            })
        }

        next()
    }
}
