import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    CLAIM_COOKIE_MAX_AGE_SECONDS,
    claimTokenFingerprint,
    claimsMatch,
    decideClaim,
    generateClaimToken,
    isClaimedPath,
    isUsableClaimToken,
    markTriggerOutcome,
    presentedClaim,
    readCookie,
    SETUP_CLAIM_COOKIE,
    type ClaimContext,
    type ClaimRequest,
    type ClaimState,
} from './claim'
import { createClaimRuntime, recordTriggerOutcome } from './claim-runtime'

/**
 * SETUP-003: the claim is what stands between the internet and a wizard that mints the first
 * super-admin. These pin the contract the installer promises: a claim link exchanges for a
 * cookie, mutating and probing paths refuse an unclaimed caller, reads stay open, and a
 * successful trigger retires the link.
 */
const TOKEN = 'test-claim-token-0123456789'
const NOW = 1_700_000_000_000

const context = (over: Partial<ClaimContext> = {}): ClaimContext => ({
    token: TOKEN,
    state: { completed: false, exchanged: false },
    expiresAt: NOW + 60 * 60 * 1000,
    now: NOW,
    ...over,
})

const request = (
    over: Partial<ClaimRequest> & { query?: string } = {}
): ClaimRequest => {
    const { query, ...rest } = over
    return {
        pathname: '/',
        searchParams: new URLSearchParams(query ?? ''),
        headerClaim: undefined,
        cookieHeader: undefined,
        secure: false,
        ...rest,
    }
}

describe('decideClaim: what stays anonymous', () => {
    it('lets reads and the page through without a claim', () => {
        for (const pathname of [
            '/',
            '/setup/state',
            '/setup/health',
            '/setup/stream',
            '/setup/preflight',
            '/api/auth/get-session',
        ]) {
            expect(
                decideClaim(request({ pathname }), context()),
                pathname
            ).toEqual({ action: 'pass' })
        }
    })
})

describe('decideClaim: what needs the claim', () => {
    const guarded = [
        '/setup/trigger',
        '/setup/trigger/',
        '/setup/probe/database',
        '/setup/mesh/join',
        '/setup/mesh/token',
        '/setup/mesh/status',
        '/setup/session',
        '/setup/session/apply',
        '/setup/session/update',
        '/setup/handover/retry',
        '/setup/post-setup/hints/dismiss',
    ]

    it('refuses each guarded path without a claim', () => {
        for (const pathname of guarded) {
            const decision = decideClaim(request({ pathname }), context())
            expect(decision, pathname).toMatchObject({
                action: 'refuse',
                status: 401,
            })
        }
    })

    it('does not guard look-alike paths', () => {
        expect(isClaimedPath('/setup/triggered')).toBe(false)
        expect(isClaimedPath('/setup/probes')).toBe(false)
        expect(isClaimedPath('/setup/post-setup/hints')).toBe(false)
    })

    it('accepts the claim header and the exchanged cookie', () => {
        expect(
            decideClaim(
                request({ pathname: '/setup/trigger', headerClaim: TOKEN }),
                context()
            )
        ).toEqual({ action: 'pass' })
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    cookieHeader: `other=1; ${SETUP_CLAIM_COOKIE}=${TOKEN}`,
                }),
                context()
            )
        ).toEqual({ action: 'pass' })
    })

    it('refuses a wrong claim instead of downgrading to anonymous', () => {
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    headerClaim: 'not-the-token-000000',
                }),
                context()
            )
        ).toMatchObject({ action: 'refuse', status: 401 })
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    cookieHeader: `${SETUP_CLAIM_COOKIE}=nope`,
                }),
                context()
            )
        ).toMatchObject({ action: 'refuse', status: 401 })
    })

    it('prefers the header over the cookie', () => {
        expect(
            presentedClaim('from-header', `${SETUP_CLAIM_COOKIE}=from-cookie`)
        ).toBe('from-header')
        expect(presentedClaim('', `${SETUP_CLAIM_COOKIE}=from-cookie`)).toBe(
            'from-cookie'
        )
        expect(presentedClaim(undefined, undefined)).toBeUndefined()
    })
})

describe('decideClaim: the claim link', () => {
    it('exchanges the link for a cookie and redirects without the token', () => {
        const ctx = context()
        const decision = decideClaim(request({ query: `claim=${TOKEN}` }), ctx)
        expect(decision).toMatchObject({
            action: 'exchange',
            redirectTo: '/',
            cookie: { name: SETUP_CLAIM_COOKIE, value: TOKEN, secure: false },
        })
        expect(ctx.state.exchanged).toBe(true)
    })

    it('keeps the other query parameters and marks the cookie secure over https', () => {
        const decision = decideClaim(
            request({
                pathname: '/',
                query: `redirectTo=%2Fprojects&claim=${TOKEN}`,
                secure: true,
            }),
            context()
        )
        expect(decision).toMatchObject({
            action: 'exchange',
            redirectTo: '/?redirectTo=%2Fprojects',
            cookie: { secure: true },
        })
    })

    it('redeems the link ONCE: a replay is refused, the cookie stays valid', () => {
        const ctx = context()
        expect(
            decideClaim(request({ query: `claim=${TOKEN}` }), ctx).action
        ).toBe('exchange')
        expect(
            decideClaim(request({ query: `claim=${TOKEN}` }), ctx)
        ).toMatchObject({ action: 'refuse', status: 410 })
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    cookieHeader: `${SETUP_CLAIM_COOKIE}=${TOKEN}`,
                }),
                ctx
            )
        ).toEqual({ action: 'pass' })
    })

    it('refuses a wrong link', () => {
        const ctx = context()
        expect(
            decideClaim(request({ query: 'claim=not-the-token-000000' }), ctx)
        ).toMatchObject({
            action: 'refuse',
            status: 401,
        })
        expect(ctx.state.exchanged).toBe(false)
    })

    it('never lets the cookie outlive the claim', () => {
        const short = decideClaim(
            request({ query: `claim=${TOKEN}` }),
            context({ expiresAt: NOW + 5_000 })
        )
        expect(short).toMatchObject({ cookie: { maxAgeSeconds: 5 } })
        const long = decideClaim(
            request({ query: `claim=${TOKEN}` }),
            context()
        )
        expect(long).toMatchObject({ cookie: { maxAgeSeconds: 60 * 60 } })
        const huge = decideClaim(
            request({ query: `claim=${TOKEN}` }),
            context({ expiresAt: NOW + 72 * 60 * 60 * 1000 })
        )
        expect(huge).toMatchObject({
            cookie: { maxAgeSeconds: CLAIM_COOKIE_MAX_AGE_SECONDS },
        })
    })
})

describe('decideClaim: a finished or expired claim', () => {
    it('retires the link after a successful trigger but keeps the run retryable', () => {
        const state: ClaimState = { completed: false, exchanged: false }
        markTriggerOutcome('/setup/trigger', 201, state)
        expect(state.completed).toBe(true)

        const ctx = context({ state })
        expect(
            decideClaim(request({ query: `claim=${TOKEN}` }), ctx)
        ).toMatchObject({ action: 'refuse', status: 410 })
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    cookieHeader: `${SETUP_CLAIM_COOKIE}=${TOKEN}`,
                }),
                ctx
            )
        ).toEqual({ action: 'pass' })
    })

    it('does not retire the link for a failed trigger or another path', () => {
        const state: ClaimState = { completed: false, exchanged: false }
        markTriggerOutcome('/setup/trigger', 409, state)
        markTriggerOutcome('/setup/probe/database', 201, state)
        expect(state.completed).toBe(false)
    })

    it('refuses an EXPIRED claim on the link and on guarded paths, but not on reads', () => {
        const expired = context({ expiresAt: NOW - 1 })
        expect(
            decideClaim(request({ query: `claim=${TOKEN}` }), expired)
        ).toMatchObject({ action: 'refuse', status: 410 })
        expect(
            decideClaim(
                request({ pathname: '/setup/trigger', headerClaim: TOKEN }),
                expired
            )
        ).toMatchObject({ action: 'refuse', status: 410 })
        // The page still renders: the operator must be able to see why it is over.
        expect(
            decideClaim(request({ pathname: '/setup/state' }), expired)
        ).toEqual({ action: 'pass' })
    })
})

describe('claim refusal reasons and trigger logging', () => {
    it('labels expired, completed, reused, invalid and missing refusals', () => {
        expect(
            decideClaim(
                request({ query: `claim=${TOKEN}` }),
                context({ expiresAt: NOW - 1 })
            )
        ).toMatchObject({ reason: 'expired' })

        const completedState: ClaimState = {
            completed: true,
            exchanged: false,
        }
        expect(
            decideClaim(
                request({ query: `claim=${TOKEN}` }),
                context({ state: completedState })
            )
        ).toMatchObject({ reason: 'completed' })

        const reusedState: ClaimState = {
            completed: false,
            exchanged: true,
        }
        expect(
            decideClaim(
                request({ query: `claim=${TOKEN}` }),
                context({ state: reusedState })
            )
        ).toMatchObject({ reason: 'reused' })

        expect(
            decideClaim(
                request({ query: 'claim=not-the-token-000000' }),
                context()
            )
        ).toMatchObject({ reason: 'invalid_token' })
        expect(
            decideClaim(request({ pathname: '/setup/trigger' }), context())
        ).toMatchObject({ reason: 'missing_claim' })
        expect(
            decideClaim(
                request({
                    pathname: '/setup/trigger',
                    headerClaim: 'not-the-token-000000',
                }),
                context()
            )
        ).toMatchObject({ reason: 'invalid_token' })
    })

    it('reports newly completed separately from a later successful trigger', () => {
        const state: ClaimState = { completed: false, exchanged: false }
        expect(markTriggerOutcome('/setup/trigger', 201, state)).toBe(true)
        expect(markTriggerOutcome('/setup/trigger', 201, state)).toBe(false)
        expect(markTriggerOutcome('/setup/trigger', 409, state)).toBe(false)
    })

    it('logs trigger success/retirement without the claim token', () => {
        const runtime = createClaimRuntime({ SETUP_CLAIM_TOKEN: TOKEN }, NOW)
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            recordTriggerOutcome('/setup/trigger', 201, runtime)
            expect(runtime.state.completed).toBe(true)
            expect(info).toHaveBeenCalledTimes(1)
            const line = String(info.mock.calls[0]?.[0])
            expect(line).toContain('[setup] trigger succeeded')
            expect(line).toContain('path=/setup/trigger')
            expect(line).toContain('status=201')
            expect(line).toContain('claimLinkRetired=true')
            expect(line).not.toContain(TOKEN)
            expect(warn).not.toHaveBeenCalled()
        } finally {
            info.mockRestore()
            warn.mockRestore()
        }
    })

    it('logs a failed trigger as a warning without retiring the link', () => {
        const runtime = createClaimRuntime({ SETUP_CLAIM_TOKEN: TOKEN }, NOW)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            recordTriggerOutcome('/setup/trigger', 409, runtime)
            expect(runtime.state.completed).toBe(false)
            expect(warn).toHaveBeenCalledTimes(1)
            const line = String(warn.mock.calls[0]?.[0])
            expect(line).toContain('[setup] trigger failed')
            expect(line).toContain('path=/setup/trigger')
            expect(line).toContain('status=409')
            expect(line).not.toContain(TOKEN)
        } finally {
            warn.mockRestore()
        }
    })
})

describe('claim helpers', () => {
    it('compares in constant time without throwing on a length mismatch', () => {
        expect(claimsMatch('abc', 'abc')).toBe(true)
        expect(claimsMatch('abc', 'abd')).toBe(false)
        expect(claimsMatch('abc', 'abcd')).toBe(false)
    })

    it('reads one cookie out of a header', () => {
        expect(readCookie('a=1; b=2', 'b')).toBe('2')
        expect(readCookie('a=1', 'b')).toBeUndefined()
        expect(readCookie(undefined, 'b')).toBeUndefined()
        expect(readCookie('novalue; b=2', 'b')).toBe('2')
    })

    it('generates a URL-safe token and knows what a usable one is', () => {
        const generated = generateClaimToken()
        expect(generated).toMatch(/^[A-Za-z0-9_-]{16,}$/)
        expect(generated).not.toBe(generateClaimToken())
        expect(isUsableClaimToken('short')).toBe(false)
        expect(isUsableClaimToken(undefined)).toBe(false)
        expect(isUsableClaimToken(TOKEN)).toBe(true)
    })

    it('derives a short non-reversible fingerprint without the token or full hash', () => {
        const fingerprint = claimTokenFingerprint(TOKEN)
        const fullHash = createHash('sha256').update(TOKEN).digest('hex')
        expect(fingerprint).toMatch(/^[0-9a-f]{8}$/)
        expect(fingerprint).toBe(claimTokenFingerprint(TOKEN))
        expect(fingerprint).not.toBe(claimTokenFingerprint(`${TOKEN}-other`))
        expect(fingerprint).not.toContain(TOKEN)
        expect(fingerprint).not.toContain(TOKEN.slice(0, 8))
        expect(fingerprint).toBe(fullHash.slice(0, 8))
        expect(fingerprint).not.toBe(fullHash)
        expect(fingerprint.length).toBeLessThan(fullHash.length)
    })
})

describe('createClaimRuntime', () => {
    it('uses the supplied token and does not call it generated', () => {
        const runtime = createClaimRuntime({ SETUP_CLAIM_TOKEN: TOKEN }, NOW)
        expect(runtime.token).toBe(TOKEN)
        expect(runtime.generated).toBe(false)
        expect(runtime.expiresAt).toBe(NOW + 24 * 60 * 60 * 1000)
        expect(runtime.state).toEqual({ completed: false, exchanged: false })
    })

    it('mints a token when none was supplied, or when it was too short', () => {
        for (const SETUP_CLAIM_TOKEN of [undefined, 'short']) {
            const runtime = createClaimRuntime({ SETUP_CLAIM_TOKEN }, NOW)
            expect(runtime.generated).toBe(true)
            expect(isUsableClaimToken(runtime.token)).toBe(true)
        }
    })
})
