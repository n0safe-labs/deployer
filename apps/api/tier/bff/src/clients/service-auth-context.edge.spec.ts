import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    claimKeyPairFromSecret,
    claimPublicKeyFromSecret,
    verifyClaim,
} from '@deployer/auth/server/actor-claim'
import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { runWithServiceAuth, serviceAuthHeaders } from './service-auth-context'
import { serviceAuthContextEdge } from './service-auth-context.edge'

import type { INestApplication } from '@nestjs/common'
import type { Request, RequestHandler, Response } from 'express'

const TRUSTED_PROXY_HEADERS_ENV = 'API_KEY_TRUSTED_PROXY_HEADERS'
const ACTOR_CLAIM_SECRET_ENV = 'ACTOR_CLAIM_SECRET'

describe('service auth context edge', () => {
    it('forwards configured trusted proxy headers and service-account token headers into session resolution and fan-out', async () => {
        const previous = process.env[TRUSTED_PROXY_HEADERS_ENV]
        process.env[TRUSTED_PROXY_HEADERS_ENV] = 'x-forwarded-for'
        try {
            let handler: RequestHandler | undefined
            const resolveSession = vi.fn((_headers: Headers) =>
                Promise.resolve(null)
            )
            serviceAuthContextEdge({
                resolveSession,
                claimKey: claimKeyPairFromSecret('test-claim-secret'),
            }).mount({
                use: (fn: RequestHandler) => {
                    handler = fn
                },
            } as unknown as INestApplication)
            expect(handler).toBeDefined()
            const request = {
                headers: {
                    cookie: 'session=abc',
                    authorization: 'Bearer dsa_bearer-token',
                    'x-service-account-token': 'dsa_direct_token',
                    'x-forwarded-for': '203.0.113.7, 10.0.0.1',
                    'x-real-ip': '203.0.113.7',
                    'x-untrusted': 'drop-me',
                },
            } as unknown as Request
            await new Promise<void>((resolve) => {
                handler?.(request, {} as Response, () => {
                    resolve()
                })
            })
            expect(resolveSession).toHaveBeenCalledTimes(1)
            const headers = resolveSession.mock.calls[0]?.[0]
            expect(headers).toBeInstanceOf(Headers)
            expect(headers?.get('cookie')).toBe('session=abc')
            expect(headers?.get('x-service-account-token')).toBe(
                'dsa_direct_token'
            )
            expect(headers?.get('authorization')).toBe(
                'Bearer dsa_bearer-token'
            )
            expect(headers?.get('x-forwarded-for')).toBe(
                '203.0.113.7, 10.0.0.1'
            )
            expect(headers?.get('x-real-ip')).toBeNull()
            expect(headers?.get('x-untrusted')).toBeNull()
        } finally {
            if (previous === undefined)
                Reflect.deleteProperty(process.env, TRUSTED_PROXY_HEADERS_ENV)
            else process.env[TRUSTED_PROXY_HEADERS_ENV] = previous
        }
    })

    it('forwards the trusted client IP headers and service token on fan-out legs', () => {
        const headers = runWithServiceAuth(
            {
                apiKey: 'dk_abc',
                authorization: 'Bearer dsa_bearer-token',
                serviceAccountToken: 'dsa_direct_token',
                trustedProxyHeaders: {
                    'x-forwarded-for': '203.0.113.7, 10.0.0.1',
                },
            },
            () => serviceAuthHeaders('identity')
        )
        expect(headers).toMatchObject({
            'x-api-key': 'dk_abc',
            authorization: 'Bearer dsa_bearer-token',
            'x-service-account-token': 'dsa_direct_token',
            'x-forwarded-for': '203.0.113.7, 10.0.0.1',
        })
    })

    const session = {
        session: { id: 'session-1' },
        user: { id: 'user-1', role: 'admin' },
    } as unknown as UserSession

    async function runEdge(options: {
        readonly app: unknown
        readonly resolveSession?: () => Promise<UserSession | null>
    }): Promise<{
        readonly claimForRuntime: string | undefined
        readonly appGet: ReturnType<typeof vi.fn>
    }> {
        let handler: RequestHandler | undefined
        const appGet = vi.fn((token: unknown) => {
            if (token !== PlatformSecret) return undefined
            return options.app
        })
        const app = {
            use: (fn: RequestHandler) => {
                handler = fn
            },
            get: appGet,
        }
        serviceAuthContextEdge({
            resolveSession:
                options.resolveSession ?? (() => Promise.resolve(session)),
        }).mount(app as unknown as INestApplication)
        expect(handler).toBeDefined()
        let claim: string | undefined
        await new Promise<void>((resolve) => {
            handler?.(
                {
                    headers: { cookie: 'session=abc' },
                } as unknown as Request,
                {} as Response,
                () => {
                    claim = serviceAuthHeaders('runtime')[CLAIM_HEADER]
                    resolve()
                }
            )
        })
        // Ensure the next tick resolved promise chains.
        await Promise.resolve()
        return { claimForRuntime: claim, appGet }
    }

    it('signs audience-bound claims from the PlatformSecret provider resolved lazily from the app', async () => {
        const secret = 'platform-secret-from-container'
        const keys = claimKeyPairFromSecret(secret)
        const { claimForRuntime, appGet } = await runEdge({
            app: {
                get: () => Effect.succeed(secret),
                accepted: () => Effect.succeed([secret]),
            },
        })
        expect(appGet).toHaveBeenCalledWith(PlatformSecret, { strict: false })
        expect(claimForRuntime).toBeDefined()
        const claims = await verifyClaim(claimForRuntime ?? '', {
            audience: 'runtime',
            publicKey: claimPublicKeyFromSecret(secret),
        })
        expect(claims).toMatchObject({
            kind: 'actor',
            sub: 'user-1',
            role: 'admin',
            sid: 'session-1',
            aud: 'runtime',
        })
        expect(
            await verifyClaim(claimForRuntime ?? '', {
                audience: 'fleet',
                publicKey: keys.publicKey,
            })
        ).toBeNull()
    })

    it('falls back to ACTOR_CLAIM_SECRET only when the platform secret is unavailable', async () => {
        const secret = 'env-fallback-claim-secret'
        const previous = process.env[ACTOR_CLAIM_SECRET_ENV]
        process.env[ACTOR_CLAIM_SECRET_ENV] = secret
        try {
            const { claimForRuntime } = await runEdge({
                app: {
                    get: () => Effect.succeed(null),
                    accepted: () => Effect.succeed([]),
                },
            })
            expect(claimForRuntime).toBeDefined()
            const claim = await verifyClaim(claimForRuntime ?? '', {
                audience: 'runtime',
                publicKey: claimPublicKeyFromSecret(secret),
            })
            expect(claim?.kind).toBe('actor')
        } finally {
            if (previous === undefined)
                Reflect.deleteProperty(process.env, ACTOR_CLAIM_SECRET_ENV)
            else process.env[ACTOR_CLAIM_SECRET_ENV] = previous
        }
    })

    it('keeps the transitional cookie path when no signing key is configured', async () => {
        const previous = process.env[ACTOR_CLAIM_SECRET_ENV]
        Reflect.deleteProperty(process.env, ACTOR_CLAIM_SECRET_ENV)
        try {
            const { claimForRuntime } = await runEdge({
                app: {
                    get: () => Effect.succeed(null),
                    accepted: () => Effect.succeed([]),
                },
            })
            expect(claimForRuntime).toBeUndefined()
        } finally {
            if (previous !== undefined)
                process.env[ACTOR_CLAIM_SECRET_ENV] = previous
        }
    })
})
