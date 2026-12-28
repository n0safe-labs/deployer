import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    claimKeyPairFromSecret,
    verifyClaim,
    type ClaimReplayGuard,
} from '@deployer/auth/server/actor-claim'
import { SESSION_TOKEN_HEADER } from '@deployer/auth/server/session-token'

import {
    currentOrganizationId,
    runWithTenant,
} from '../../tenant/tenant-context'

import {
    currentServiceAuth,
    runWithServiceAuth,
    serviceAuthHeaders,
} from './service-auth-context'
import { serviceAuthContextEdge } from './service-auth-context.edge'

import type { UserSession } from '../orpc/auth-utils/auth-utils'
import type { INestApplication } from '@nestjs/common'
import type { Request, Response } from 'express'

/** Mount the edge on a fake app and hand back the handler it registered. */
function handler(options: Parameters<typeof serviceAuthContextEdge>[0] = {}) {
    let registered:
        ((req: Request, res: Response, next: () => void) => void) | undefined
    serviceAuthContextEdge(options).mount({
        use: (fn: typeof registered) => {
            registered = fn
        },
        // No `get`: the production mount resolves `SessionResolver` there, and its absence must not break the edge.
    } as unknown as INestApplication)
    if (registered === undefined)
        throw new Error('the edge registered no handler')
    return registered
}

const requestWith = (headers: Record<string, string | string[]>) =>
    ({ headers }) as unknown as Request

const session: UserSession = {
    user: { id: 'u-1', role: 'admin' } as UserSession['user'],
    session: { id: 's-1' } as UserSession['session'],
}

const orgSession: UserSession = {
    user: { id: 'u-1', role: 'admin' } as UserSession['user'],
    session: {
        id: 's-1',
        activeOrganizationId: 'org-session',
    } as UserSession['session'],
}

const apiKeySession: UserSession = {
    user: {
        id: 'u-1',
        role: 'viewer',
        credential: {
            role: 'viewer',
            scope: { type: 'project', projectId: 'p-1' },
            permissions: ['project:read'],
        },
    } as unknown as UserSession['user'],
    session: { id: 's-1' } as UserSession['session'],
}

describe('serviceAuthContextEdge', () => {
    it("makes the caller's credentials visible to everything `next()` runs", () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler()(
            requestWith({
                cookie: 'session=abc',
                authorization: 'Bearer t',
                'x-api-key': 'dk_1',
                [SESSION_TOKEN_HEADER]: 'token-1',
            }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )

        expect(seen).toMatchObject({
            cookie: 'session=abc',
            authorization: 'Bearer t',
            apiKey: 'dk_1',
            sessionToken: 'token-1',
        })
    })

    it('forwards an explicit session-token header on outbound service calls', () => {
        let outbound: Record<string, string> | undefined
        handler()(
            requestWith({
                cookie: 'session=abc',
                [SESSION_TOKEN_HEADER]: '  token-1  ',
            }),
            {} as Response,
            () => {
                outbound = serviceAuthHeaders('project')
            }
        )

        expect(outbound?.[SESSION_TOKEN_HEADER]).toBe('token-1')
        expect(outbound?.cookie).toBe('session=abc')
    })

    it('uses the first value of a repeated session-token header', () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler()(
            requestWith({ [SESSION_TOKEN_HEADER]: ['token-1', 'token-2'] }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )

        expect(seen?.sessionToken).toBe('token-1')
    })

    it('does not set a session-token header when the caller sent none', () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        let outbound: Record<string, string> | undefined
        handler()(
            requestWith({ cookie: 'session=abc' }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
                outbound = serviceAuthHeaders('project')
            }
        )

        expect(seen?.sessionToken).toBeUndefined()
        expect(outbound).not.toHaveProperty(SESSION_TOKEN_HEADER)
    })

    it('forwards the cookie unchanged without synthesizing a session-token header from its cookie token', () => {
        const cookie =
            'deployer.session_token=stale-token; session=valid-better-auth-cookie'
        let outbound: Record<string, string> | undefined
        handler()(requestWith({ cookie }), {} as Response, () => {
            outbound = serviceAuthHeaders('project')
        })

        expect(outbound?.cookie).toBe(cookie)
        expect(outbound).not.toHaveProperty(SESSION_TOKEN_HEADER)
    })

    it('reads an API key from a `Bearer dk_…` authorization', () => {
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler()(
            requestWith({ authorization: 'Bearer dk_xyz' }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )
        expect(seen?.apiKey).toBe('dk_xyz')
    })

    it('does not reject an anonymous request — it carries nothing', () => {
        const outbound: (Record<string, string> | undefined)[] = []
        const next = vi.fn(() => {
            outbound.push(serviceAuthHeaders('project'))
            return currentServiceAuth()
        })
        handler()(requestWith({}), {} as Response, next)
        expect(next).toHaveBeenCalledOnce()
        expect(next.mock.results[0]?.value).toMatchObject({
            cookie: undefined,
            authorization: undefined,
            apiKey: undefined,
            sessionToken: undefined,
        })
        expect(outbound[0]).not.toHaveProperty(SESSION_TOKEN_HEADER)
    })

    it('skips session resolution for an anonymous request even when claim config is present', () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn(() => Promise.resolve(session))
        const seen: ReturnType<typeof currentServiceAuth>[] = []

        handler({ resolveSession, claimKey: key })(
            requestWith({}),
            {} as Response,
            () => {
                seen.push(currentServiceAuth())
            }
        )

        expect(resolveSession).not.toHaveBeenCalled()
        expect(seen[0]?.claimFor).toBeUndefined()
    })

    const apiKeyRequests: [string, Record<string, string>][] = [
        ['x-api-key', { 'x-api-key': 'dk_only' }],
        ['Bearer dk_', { authorization: 'Bearer dk_only' }],
    ]

    it.each(apiKeyRequests)(
        'resolves and mints a claim from an API key alone (%s), preserving its ceiling',
        async (_source, requestHeaders) => {
            const key = claimKeyPairFromSecret('edge-spec-secret')
            const resolveSession = vi.fn((_headers: Headers) =>
                Promise.resolve(apiKeySession)
            )
            const seen: ReturnType<typeof currentServiceAuth>[] = []
            const outbound: Record<string, string>[] = []

            handler({ resolveSession, claimKey: key })(
                requestWith(requestHeaders),
                {} as Response,
                () => {
                    seen.push(currentServiceAuth())
                    outbound.push(serviceAuthHeaders('project'))
                }
            )

            await vi.waitFor(() => {
                expect(seen).toHaveLength(1)
            })
            expect(resolveSession).toHaveBeenCalledOnce()
            const lookupHeaders = resolveSession.mock.calls[0]?.[0]
            expect(lookupHeaders?.get('x-api-key')).toBe('dk_only')
            expect(lookupHeaders?.get('cookie')).toBeNull()
            expect(seen[0]?.apiKey).toBe('dk_only')

            const claim = seen[0]?.claimFor?.('project')
            if (claim === undefined) throw new Error('the edge minted no claim')
            const replay: ClaimReplayGuard = {
                claim: () => Promise.resolve(true),
            }
            expect(
                await verifyClaim(claim, {
                    audience: 'project',
                    publicKey: key.publicKey,
                    replay,
                })
            ).toMatchObject({
                sub: 'u-1',
                role: 'viewer',
                sid: 's-1',
                cred: 'api_token',
                aud: 'project',
                credential: {
                    role: 'viewer',
                    scope: { type: 'project', projectId: 'p-1' },
                    permissions: ['project:read'],
                },
            })
            expect(outbound[0]?.['x-api-key']).toBe('dk_only')
        }
    )

    it('ignores a blank explicit session-token header', () => {
        const resolveSession = vi.fn(() => Promise.resolve(session))
        let seen: ReturnType<typeof currentServiceAuth> | undefined
        handler({
            resolveSession,
            claimKey: claimKeyPairFromSecret('edge-spec-secret'),
        })(
            requestWith({ [SESSION_TOKEN_HEADER]: '   ' }),
            {} as Response,
            () => {
                seen = currentServiceAuth()
            }
        )

        expect(resolveSession).not.toHaveBeenCalled()
        expect(seen?.sessionToken).toBeUndefined()
    })

    it('leaves nothing behind outside the request', () => {
        handler()(requestWith({ cookie: 'c' }), {} as Response, () => undefined)
        expect(currentServiceAuth()).toEqual({})
    })

    it('resolves the session once and mints a claim per audience for the fan-out', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn(() => Promise.resolve(session))
        const seen: ReturnType<typeof currentServiceAuth>[] = []

        handler({ resolveSession, claimKey: key })(
            requestWith({ cookie: 'session=abc' }),
            {} as Response,
            () => {
                const auth = currentServiceAuth()
                seen.push(auth)
            }
        )

        // `next()` runs after the async lookup, so wait for it.
        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(resolveSession).toHaveBeenCalledOnce()

        const claim = seen[0]?.claimFor?.('project')
        if (claim === undefined) throw new Error('the edge minted no claim')
        const replay: ClaimReplayGuard = {
            claim: () => Promise.resolve(true),
        }
        expect(
            await verifyClaim(claim, {
                audience: 'project',
                publicKey: key.publicKey,
                replay,
            })
        ).toMatchObject({
            sub: 'u-1',
            role: 'admin',
            sid: 's-1',
            aud: 'project',
        })
    })

    it('resolves and mints a claim from an explicit session-token header alone', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn((_headers: Headers) =>
            Promise.resolve(session)
        )
        const seen: ReturnType<typeof currentServiceAuth>[] = []
        const outbound: Record<string, string>[] = []

        handler({ resolveSession, claimKey: key })(
            requestWith({ [SESSION_TOKEN_HEADER]: 'token-only' }),
            {} as Response,
            () => {
                seen.push(currentServiceAuth())
                outbound.push(serviceAuthHeaders('project'))
            }
        )

        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(resolveSession).toHaveBeenCalledOnce()
        const headers = resolveSession.mock.calls[0]?.[0]
        expect(headers?.get(SESSION_TOKEN_HEADER)).toBe('token-only')
        expect(headers?.get('cookie')).toBeNull()
        expect(seen[0]?.sessionToken).toBe('token-only')

        const claim = seen[0]?.claimFor?.('project')
        if (claim === undefined) throw new Error('the edge minted no claim')
        const replay: ClaimReplayGuard = {
            claim: () => Promise.resolve(true),
        }
        expect(
            await verifyClaim(claim, {
                audience: 'project',
                publicKey: key.publicKey,
                replay,
            })
        ).toMatchObject({ sub: 'u-1', sid: 's-1', aud: 'project' })
        expect(outbound[0]?.[SESSION_TOKEN_HEADER]).toBe('token-only')
    })

    it('keeps forwarding the explicit token without minting a claim when resolution returns null', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn(() => Promise.resolve(null))
        const seen: ReturnType<typeof currentServiceAuth>[] = []
        const outbound: Record<string, string>[] = []

        handler({ resolveSession, claimKey: key })(
            requestWith({ [SESSION_TOKEN_HEADER]: 'expired-token' }),
            {} as Response,
            () => {
                seen.push(currentServiceAuth())
                outbound.push(serviceAuthHeaders('project'))
            }
        )

        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(seen[0]?.claimFor).toBeUndefined()
        expect(seen[0]?.sessionToken).toBe('expired-token')
        expect(outbound[0]?.[SESSION_TOKEN_HEADER]).toBe('expired-token')
    })

    it('proceeds anonymously when the session lookup fails, rather than failing the request', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const seen: ReturnType<typeof currentServiceAuth>[] = []
        const next = vi.fn(() => {
            seen.push(currentServiceAuth())
        })

        handler({
            resolveSession: () => Promise.reject(new Error('db down')),
            claimKey: key,
        })(requestWith({ cookie: 'session=abc' }), {} as Response, next)

        await vi.waitFor(() => {
            expect(next).toHaveBeenCalledOnce()
        })
        expect(seen[0]?.claimFor).toBeUndefined()
    })

    it('only sets the session-token header when the auth context carries a non-empty token', () => {
        const withToken = runWithServiceAuth({ sessionToken: 'token-1' }, () =>
            serviceAuthHeaders('project')
        )
        const withEmpty = runWithServiceAuth({ sessionToken: '' }, () =>
            serviceAuthHeaders('project')
        )
        const without = runWithServiceAuth({}, () =>
            serviceAuthHeaders('project')
        )

        expect(withToken[SESSION_TOKEN_HEADER]).toBe('token-1')
        expect(withEmpty).not.toHaveProperty(SESSION_TOKEN_HEADER)
        expect(without).not.toHaveProperty(SESSION_TOKEN_HEADER)
    })

    it('carries the session org in the claim, outbound headers and tenant despite a spoofed request', async () => {
        const key = claimKeyPairFromSecret('edge-spec-secret')
        const resolveSession = vi.fn(() => Promise.resolve(orgSession))
        const seen: ReturnType<typeof currentServiceAuth>[] = []
        const outbound: Record<string, string>[] = []
        const tenants: string[] = []

        runWithTenant('org-spoofed', () => {
            handler({ resolveSession, claimKey: key })(
                requestWith({
                    cookie: 'deployer.organization=org-cookie-spoof',
                    'x-organization-id': 'org-header-spoof',
                    'x-request-id': 'req-edge-org',
                }),
                {} as Response,
                () => {
                    tenants.push(currentOrganizationId())
                    seen.push(currentServiceAuth())
                    outbound.push(serviceAuthHeaders('project'))
                }
            )
        })

        await vi.waitFor(() => {
            expect(seen).toHaveLength(1)
        })
        expect(seen[0]?.organizationId).toBe('org-session')
        expect(outbound[0]?.['x-organization-id']).toBe('org-session')
        expect(tenants).toEqual(['org-session'])

        const claim = seen[0]?.claimFor?.('project')
        if (claim === undefined) throw new Error('the edge minted no claim')
        const replay: ClaimReplayGuard = {
            claim: () => Promise.resolve(true),
        }
        expect(
            await verifyClaim(claim, {
                audience: 'project',
                publicKey: key.publicKey,
                replay,
            })
        ).toMatchObject({ org: 'org-session' })
    })

    it('keeps anonymous requests on the raw requested tenant with no session org override', () => {
        let tenant: string | undefined
        let outbound: Record<string, string> | undefined

        runWithTenant('org-raw-requested', () => {
            handler()(
                requestWith({
                    cookie: 'deployer.organization=org-raw-requested',
                    'x-organization-id': 'org-raw-requested',
                }),
                {} as Response,
                () => {
                    tenant = currentOrganizationId()
                    outbound = serviceAuthHeaders('project')
                }
            )
        })

        expect(tenant).toBe('org-raw-requested')
        expect(outbound?.['x-organization-id']).toBe('org-raw-requested')
        expect(outbound).not.toHaveProperty('x-actor-claim')
    })
})

describe('serviceAuthContextEdge production claim secret guard', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('rejects a dev-only placeholder in production', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv(
            'ACTOR_CLAIM_SECRET',
            'dev-only-actor-claim-secret-change-me-0123456789abcdef'
        )

        expect(() => handler()).toThrow(/ACTOR_CLAIM_SECRET/u)
        expect(() => handler()).toThrow(/production/u)
    })

    it('rejects a short secret in production', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('ACTOR_CLAIM_SECRET', 'too-short')

        expect(() => handler()).toThrow(/ACTOR_CLAIM_SECRET/u)
        expect(() => handler()).toThrow(/32/u)
    })

    it('rejects a change-me fragment in production', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv(
            'ACTOR_CLAIM_SECRET',
            'a-very-long-production-secret-containing-change-me-0123456789'
        )

        expect(() => handler()).toThrow(/ACTOR_CLAIM_SECRET/u)
    })

    it('allows a real random-length secret in production', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv(
            'ACTOR_CLAIM_SECRET',
            'a-real-random-production-secret-0123456789abcdef'
        )

        expect(() => handler()).not.toThrow()
    })

    it('keeps the claim path disabled for an empty production secret', () => {
        vi.stubEnv('NODE_ENV', 'production')
        vi.stubEnv('ACTOR_CLAIM_SECRET', '   ')

        expect(() => handler()).not.toThrow()
    })

    it('keeps the dev placeholder accepted outside production', () => {
        vi.stubEnv('NODE_ENV', 'development')
        vi.stubEnv('ACTOR_CLAIM_SECRET', 'dev-only-secret')

        expect(() => handler()).not.toThrow()
    })
})
