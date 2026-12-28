import { APIError } from 'better-auth/api'
import { describe, expect, it, vi } from 'vitest'

import {
    SESSION_TOKEN_AUDIENCE,
    SESSION_TOKEN_COOKIE,
    SESSION_TOKEN_HEADER,
    SESSION_TOKEN_TTL_SECONDS,
    sessionTokenRingKeys,
    verifySessionToken,
} from '../session-token'

import { sessionTokenPlugin } from './session-token-hook'

import type { SessionCredentialFacts } from '../session'

vi.mock('better-auth/api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('better-auth/api')>()),
    createAuthMiddleware: vi.fn((handler) => ({ handler })),
}))

const RING = {
    generation: 2,
    current: 'current-session-token-secret',
    previous: [{ generation: 1, key: 'previous-session-token-secret' }],
} as const
const PUBLIC_KEYS = sessionTokenRingKeys(RING).publicKeys

type PluginOptions = Parameters<typeof sessionTokenPlugin>[0]

function afterHookOf(plugin: ReturnType<typeof sessionTokenPlugin>) {
    const after = plugin.hooks?.after?.[0] as unknown as {
        readonly handler: { readonly handler: (ctx: unknown) => Promise<void> }
        readonly matcher: (ctx: unknown) => boolean
    }
    return after
}

function sessionPair(
    overrides: {
        readonly session?: Record<string, unknown>
        readonly user?: Record<string, unknown>
    } = {}
) {
    return {
        session: {
            id: 'session-1',
            userId: 'user-1',
            token: 'better-auth-session-token',
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            createdAt: new Date(),
            updatedAt: new Date(),
            ...overrides.session,
        },
        user: {
            id: 'user-1',
            role: 'admin',
            twoFactorEnabled: true,
            banned: false,
            impersonatedBy: null,
            ...overrides.user,
        },
    }
}

function fakeCtx(input: {
    readonly path: string
    readonly newSession?: unknown
    readonly session?: unknown
    readonly returned?: unknown
    readonly headers?: Headers
}) {
    return {
        path: input.path,
        headers: input.headers ?? new Headers(),
        body: {},
        context: {
            newSession: input.newSession ?? null,
            session: input.session ?? null,
            returned: input.returned ?? { ok: true },
        },
        setHeader: vi.fn(),
        setCookie: vi.fn(),
    }
}

function options(overrides: Partial<PluginOptions> = {}): PluginOptions {
    return {
        ring: RING,
        readEpoch: vi.fn(() => Promise.resolve(7)),
        readCredentialFacts: vi.fn(() =>
            Promise.resolve({
                mfa: { totp: true, passkey: false },
            })
        ),
        bumpEpoch: vi.fn(() => Promise.resolve()),
        secureCookies: false,
        ...overrides,
    }
}

function mintedToken(ctx: ReturnType<typeof fakeCtx>): string {
    const token = mintedFrom(ctx).header?.[1]
    if (typeof token !== 'string') {
        throw new Error('expected a minted session token header')
    }
    return token
}

function mintedFrom(ctx: ReturnType<typeof fakeCtx>) {
    const header = ctx.setHeader.mock.calls.find(
        ([name]) => name === SESSION_TOKEN_HEADER
    )
    const cookie = ctx.setCookie.mock.calls.find(
        ([name]) => name === SESSION_TOKEN_COOKIE
    )
    return { header, cookie }
}

function claimsOf(token: string, currentEpoch?: number) {
    const result = verifySessionToken(token, {
        audience: SESSION_TOKEN_AUDIENCE,
        publicKeys: PUBLIC_KEYS,
        now: new Date(),
        ...(currentEpoch === undefined ? {} : { currentEpoch }),
    })
    if (!result.ok) throw new Error(`token did not verify: ${result.reason}`)
    return result.claims
}

describe('sessionTokenPlugin', () => {
    it('emits the header and the HttpOnly cookie on sign-in with the new session', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/sign-in/email',
            newSession: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        const { header, cookie } = mintedFrom(ctx)
        expect(header).toBeDefined()
        expect(cookie).toBeDefined()
        const [, token] = header as [string, string]
        expect(cookie?.[1]).toBe(token)
        expect(cookie?.[2]).toEqual({
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: false,
            maxAge: SESSION_TOKEN_TTL_SECONDS,
        })
        expect(claimsOf(token, 7)).toMatchObject({
            sub: 'user-1',
            role: 'admin',
            sid: 'session-1',
            epoch: 7,
            twoFactorEnabled: true,
            banned: false,
            impersonatedBy: null,
            mfa: { totp: true, passkey: false },
            apiKey: null,
        })
        expect(claimsOf(token, 7)).not.toHaveProperty('org')
    })

    it('marks the cookie Secure when configured for HTTPS', async () => {
        const plugin = sessionTokenPlugin(options({ secureCookies: true }))
        const ctx = fakeCtx({
            path: '/sign-in/email',
            newSession: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(mintedFrom(ctx).cookie?.[2]).toMatchObject({ secure: true })
    })

    it('emits on a successful 302 redirect that created a session', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/callback/github',
            newSession: sessionPair(),
            returned: new APIError('FOUND'),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(mintedFrom(ctx).header).toBeDefined()
    })

    it('refreshes the token on get-session when a session is returned', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/get-session',
            session: sessionPair(),
            returned: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(mintedFrom(ctx).header).toBeDefined()
    })

    it('emits nothing on get-session when anonymous', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/get-session',
            session: null,
            returned: null,
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).not.toHaveBeenCalled()
    })

    it('does not refresh get-session from a context session when the response is null', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/get-session',
            session: sessionPair(),
            returned: null,
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).not.toHaveBeenCalled()
    })

    it('refreshes after a successful two-factor verification', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/two-factor/verify-totp',
            session: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(mintedFrom(ctx).header).toBeDefined()
    })

    it('does not mint during a 2FA-pending sign-in (newSession cleared, no fallback)', async () => {
        const plugin = sessionTokenPlugin(options())
        const ctx = fakeCtx({
            path: '/sign-in/email',
            newSession: null,
            // Even a stale session in context must not be used on a session-creating path.
            session: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).not.toHaveBeenCalled()
    })

    it('clears the cookie on sign-out without bumping the global epoch', async () => {
        const opts = options()
        const plugin = sessionTokenPlugin(opts)
        const ctx = fakeCtx({ path: '/sign-out' })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).toHaveBeenCalledWith(SESSION_TOKEN_COOKIE, '', {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: false,
            maxAge: 0,
        })
        expect(opts.bumpEpoch).not.toHaveBeenCalled()
    })

    it.each([
        '/revoke-session',
        '/revoke-sessions',
        '/revoke-other-sessions',
        '/delete-user',
    ])('clears the cookie on %s without bumping the epoch', async (path) => {
        const opts = options()
        const plugin = sessionTokenPlugin(opts)
        const ctx = fakeCtx({
            path,
            session: sessionPair(),
            newSession: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).toHaveBeenCalledWith(
            SESSION_TOKEN_COOKIE,
            '',
            expect.objectContaining({ maxAge: 0 })
        )
        expect(opts.bumpEpoch).not.toHaveBeenCalled()
    })

    it('bumps the epoch before minting on change-password so the new token verifies', async () => {
        let epoch = 7
        const opts = options({
            readEpoch: vi.fn(() => Promise.resolve(epoch)),
            bumpEpoch: vi.fn(() => {
                epoch += 1
                return Promise.resolve()
            }),
        })
        const plugin = sessionTokenPlugin(opts)
        const ctx = fakeCtx({
            path: '/change-password',
            session: sessionPair(),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(opts.bumpEpoch).toHaveBeenCalledTimes(1)
        const token = mintedToken(ctx)
        expect(claimsOf(token, 8)).toMatchObject({ epoch: 8 })
    })

    it('bumps the epoch and clears the cookie on reset-password without minting', async () => {
        const opts = options()
        const plugin = sessionTokenPlugin(opts)
        const ctx = fakeCtx({ path: '/reset-password' })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(opts.bumpEpoch).toHaveBeenCalledTimes(1)
        expect(ctx.setHeader).not.toHaveBeenCalled()
        expect(ctx.setCookie).toHaveBeenCalledWith(
            SESSION_TOKEN_COOKIE,
            '',
            expect.objectContaining({ maxAge: 0 })
        )
    })

    it('does not bump or clear when reset-password failed', async () => {
        const opts = options()
        const plugin = sessionTokenPlugin(opts)
        const ctx = fakeCtx({
            path: '/reset-password',
            returned: new APIError('BAD_REQUEST', {
                message: 'INVALID_TOKEN',
            }),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(opts.bumpEpoch).not.toHaveBeenCalled()
        expect(ctx.setCookie).not.toHaveBeenCalled()
    })

    it.each([
        ['missing signing ring', { ring: null }],
        ['missing epoch', { readEpoch: vi.fn(() => Promise.resolve(null)) }],
        [
            'unreadable epoch',
            {
                readEpoch: vi.fn(() =>
                    Promise.reject(new Error('epoch store down'))
                ),
            },
        ],
        [
            'missing credential facts',
            { readCredentialFacts: vi.fn(() => Promise.resolve(null)) },
        ],
        [
            'missing MFA facts',
            {
                readCredentialFacts: vi.fn(() => Promise.resolve({})),
            },
        ],
    ] as const)(
        'omits the token on %s without failing the auth response',
        async (_name, overrides) => {
            const plugin = sessionTokenPlugin(options(overrides))
            const ctx = fakeCtx({
                path: '/sign-in/email',
                newSession: sessionPair(),
            })

            await expect(
                afterHookOf(plugin).handler.handler(ctx)
            ).resolves.toBeUndefined()
            expect(ctx.setHeader).not.toHaveBeenCalled()
            expect(ctx.setCookie).not.toHaveBeenCalled()
        }
    )

    it('keeps the API-key ceiling on a token minted for a key request, and omits one without facts', async () => {
        const apiKeyFacts = {
            role: 'viewer',
            scope: { type: 'project' as const, projectId: 'project-1' },
            permissions: ['project:read'] as const,
        } satisfies NonNullable<SessionCredentialFacts['apiKey']>
        const readCredentialFacts = vi.fn(() =>
            Promise.resolve({
                mfa: { totp: false, passkey: true },
                organizationId: 'org-1',
                apiKey: apiKeyFacts,
            })
        )
        const plugin = sessionTokenPlugin(options({ readCredentialFacts }))
        const ctx = fakeCtx({
            path: '/change-password',
            session: sessionPair(),
            headers: new Headers({ 'x-api-key': 'dk_live_key' }),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(readCredentialFacts).toHaveBeenCalledWith({
            keyId: 'session-1',
            sessionId: 'session-1',
            userId: 'user-1',
            twoFactorEnabled: true,
        })
        const token = mintedToken(ctx)
        expect(claimsOf(token, 7)).toMatchObject({
            org: 'org-1',
            apiKey: { ...apiKeyFacts, organizationId: 'org-1' },
            mfa: { totp: false, passkey: true },
        })

        const noCeilingPlugin = sessionTokenPlugin(
            options({
                readCredentialFacts: vi.fn(() =>
                    Promise.resolve({
                        mfa: { totp: false, passkey: true },
                    })
                ),
            })
        )
        const noCeilingCtx = fakeCtx({
            path: '/change-password',
            session: sessionPair(),
            headers: new Headers({ authorization: 'Bearer dk_live_key' }),
        })
        await afterHookOf(noCeilingPlugin).handler.handler(noCeilingCtx)
        expect(noCeilingCtx.setHeader).not.toHaveBeenCalled()
        expect(noCeilingCtx.setCookie).not.toHaveBeenCalled()
    })

    it('propagates the browser session active organization into the token', async () => {
        const readCredentialFacts = vi.fn(
            (query: { readonly sessionId?: string | null }) =>
                Promise.resolve(
                    query.sessionId === 'session-1'
                        ? {
                              mfa: { totp: true, passkey: false },
                              organizationId: 'org-browser',
                          }
                        : null
                )
        )
        const plugin = sessionTokenPlugin(options({ readCredentialFacts }))
        const ctx = fakeCtx({
            path: '/get-session',
            returned: sessionPair({
                session: { activeOrganizationId: 'org-browser' },
            }),
        })

        await afterHookOf(plugin).handler.handler(ctx)

        expect(readCredentialFacts).toHaveBeenCalledWith({
            keyId: null,
            sessionId: 'session-1',
            userId: 'user-1',
            twoFactorEnabled: true,
        })
        const token = mintedToken(ctx)
        expect(claimsOf(token, 7)).toMatchObject({
            org: 'org-browser',
            apiKey: null,
        })
    })

    it('omits org when credential facts report a null organization', async () => {
        const browserPlugin = sessionTokenPlugin(
            options({
                readCredentialFacts: vi.fn(() =>
                    Promise.resolve({
                        mfa: { totp: true, passkey: false },
                        organizationId: null,
                    })
                ),
            })
        )
        const browserCtx = fakeCtx({
            path: '/sign-in/email',
            newSession: sessionPair(),
        })

        await afterHookOf(browserPlugin).handler.handler(browserCtx)

        const browserClaims = claimsOf(mintedToken(browserCtx), 7)
        expect(browserClaims.apiKey).toBeNull()
        expect(browserClaims).not.toHaveProperty('org')

        const apiKeyFacts = {
            role: 'viewer',
            scope: { type: 'project' as const, projectId: 'project-1' },
            permissions: ['project:read'] as const,
        } satisfies NonNullable<SessionCredentialFacts['apiKey']>
        const keyPlugin = sessionTokenPlugin(
            options({
                readCredentialFacts: vi.fn(() =>
                    Promise.resolve({
                        mfa: { totp: true, passkey: false },
                        organizationId: null,
                        apiKey: apiKeyFacts,
                    })
                ),
            })
        )
        const keyCtx = fakeCtx({
            path: '/change-password',
            session: sessionPair(),
            headers: new Headers({ 'x-api-key': 'dk_live_key' }),
        })

        await afterHookOf(keyPlugin).handler.handler(keyCtx)

        const keyClaims = claimsOf(mintedToken(keyCtx), 7)
        expect(keyClaims).not.toHaveProperty('org')
        expect(keyClaims.apiKey).toMatchObject(apiKeyFacts)
        expect(keyClaims.apiKey).not.toHaveProperty('organizationId')
    })

    it('matches session-creating paths and paths with a new session', () => {
        const plugin = sessionTokenPlugin(options())
        const matcher = afterHookOf(plugin).matcher
        expect(
            matcher({ path: '/sign-in/email', context: { newSession: null } })
        ).toBe(true)
        expect(
            matcher({
                path: '/some/custom',
                context: { newSession: sessionPair() },
            })
        ).toBe(true)
        expect(
            matcher({ path: '/some/custom', context: { newSession: null } })
        ).toBe(false)
    })
})
