import { multiSession } from 'better-auth/plugins'
import { drizzle } from 'drizzle-orm/node-postgres'
import { describe, it, expect, vi, beforeEach } from 'vitest'

import { betterAuthFactory } from './auth'
import {
    loginAsPlugin,
    masterTokenPlugin,
    usePasskey,
    useTwoFactor,
} from '../plugins'

// Mock better-auth
vi.mock('better-auth', () => ({
    betterAuth: vi.fn((options: unknown) => ({
        options,
        api: {
            signUp: vi.fn(),
            signIn: vi.fn(),
            signOut: vi.fn(),
            getSession: vi.fn(),
        },
        handler: vi.fn(),
    })),
}))

// Mock drizzle adapter
vi.mock('better-auth/adapters/drizzle', () => ({
    drizzleAdapter: vi.fn((db: unknown, options: any) => ({
        db,
        ...options,
    })),
}))

// Mock better-auth/plugins
vi.mock('better-auth/plugins', () => ({
    openAPI: vi.fn(() => ({ id: 'openAPI' })),
    admin: vi.fn(() => ({ id: 'admin' })),
    multiSession: vi.fn(() => ({ id: 'multi-session' })),
    bearer: vi.fn(() => ({ id: 'bearer' })),
    // The security plugin set the auth config composes.
    twoFactor: vi.fn(() => ({ id: 'two-factor' })),
    deviceAuthorization: vi.fn(() => ({ id: 'device-authorization' })),
    lastLoginMethod: vi.fn(() => ({ id: 'last-login-method' })),
}))

// Mock plugins - all server plugins are now exported from ./plugins
vi.mock('../plugins', () => ({
    deployerUserSchemaPlugin: vi.fn(() => ({
        id: 'deployer-user-schema',
        schema: {
            user: {
                fields: {
                    role: { type: 'string', required: true, input: false },
                },
            },
        },
    })),
    useAdmin: vi.fn(() => ({ id: 'admin' })),
    useApiKey: vi.fn(() => ({ id: 'api-key' })),
    useInvite: vi.fn(() => ({ id: 'invite' })),
    usePasskey: vi.fn(() => ({ id: 'passkey' })),
    useTwoFactor: vi.fn(() => ({ id: 'two-factor' })),
    useDeviceAuthorization: vi.fn(() => ({ id: 'device-authorization' })),
    useLastLoginMethod: vi.fn(() => ({ id: 'last-login-method' })),
    masterTokenPlugin: vi.fn(() => ({ id: 'masterToken' })),
    loginAsPlugin: vi.fn(() => ({ id: 'loginAs' })),
    pushNotificationsPlugin: vi.fn(() => ({ id: 'pushNotifications' })),
}))

// The security plugin set lives in its own module; keep the real coordinate
// helper under test and stub only the plugin factories the assertions spy on.
vi.mock('../plugins/securityPlugins', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('../plugins/securityPlugins')
        >()
    return {
        ...actual,
        usePasskey: vi.fn(() => ({ id: 'passkey' })),
        useTwoFactor: vi.fn(() => ({ id: 'two-factor' })),
        useDeviceAuthorization: vi.fn(() => ({ id: 'device-authorization' })),
        useLastLoginMethod: vi.fn(() => ({ id: 'last-login-method' })),
    }
})

describe('betterAuthFactory', () => {
    let mockDb: ReturnType<typeof drizzle.mock>
    let mockEnv: {
        DEV_AUTH_KEY: string | undefined
        DEFAULT_ADMIN_EMAIL: string | undefined
        NODE_ENV: string
        ENABLE_MASTER_TOKEN?: boolean
        BETTER_AUTH_SECRET: string
        BASE_URL?: string
        APP_URL?: string
        NEXT_PUBLIC_APP_URL?: string
        TRUSTED_ORIGINS?: string
        AUTH_BASE_DOMAIN?: string
    }

    beforeEach(() => {
        vi.clearAllMocks()

        // Shape-correct fake DB: `drizzle.mock()` returns the same NodePgDatabase
        // type the factory accepts, so the spec exercises the real signature
        // instead of silencing an `object`-vs-database mismatch at every call.
        mockDb = drizzle.mock()

        mockEnv = {
            DEV_AUTH_KEY: undefined,
            DEFAULT_ADMIN_EMAIL: undefined,
            NODE_ENV: 'production',
            BETTER_AUTH_SECRET: 'test-better-auth-secret',
            BASE_URL: 'http://localhost:3001',
            APP_URL: 'http://localhost:3000',
            NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
        }
    })

    describe('Basic Factory Creation', () => {
        it('should create auth instance', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result).toBeDefined()
            expect(result.auth).toBeDefined()
        })

        it('should configure betterAuth with secret', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config).toBeDefined()
            expect(result.auth.config.secret).toBe('test-better-auth-secret')
        })

        it('should configure betterAuth with baseURL', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.baseURL).toBe('http://localhost:3001')
        })
    })

    describe('Auth audit (AUTH-029)', () => {
        it('installs no hook when no sink is supplied', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.hooks.after).toBeUndefined()
        })

        it('installs the audit hook when a sink is supplied', () => {
            const result = betterAuthFactory(mockDb, mockEnv, {
                audit: { record: vi.fn() },
            })

            expect(result.auth.config.hooks.after).toBeTypeOf('function')
        })
    })

    describe('Trusted Origins Configuration', () => {
        /** The config's `trustedOrigins`, whether it is a list or the request-aware function. */
        const trustedOriginsOf = (
            result: ReturnType<typeof betterAuthFactory>
        ) => {
            const value = result.auth.config.trustedOrigins
            return typeof value === 'function' ? value() : value
        }

        it('should include APP_URL in trusted origins', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(trustedOriginsOf(result)).toContain('http://localhost:3000')
        })

        it('should include NEXT_PUBLIC_APP_URL in trusted origins', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(trustedOriginsOf(result)).toContain('http://localhost:3000')
        })

        it('should add additional trusted origins when provided', () => {
            mockEnv.TRUSTED_ORIGINS =
                'http://custom-origin.com,http://another.com'
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(trustedOriginsOf(result)).toContain(
                'http://custom-origin.com'
            )
            expect(trustedOriginsOf(result)).toContain('http://another.com')
        })

        it('should handle comma-separated trusted origins with whitespace', () => {
            mockEnv.TRUSTED_ORIGINS = '  http://a.com  ,  http://b.com  '
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(trustedOriginsOf(result)).toContain('http://a.com')
            expect(trustedOriginsOf(result)).toContain('http://b.com')
        })

        // A stack answers on several domains; the console of whichever one the
        // request arrived on is first-party without listing every domain.
        it('should trust the console siblings of the request host', () => {
            const result = betterAuthFactory(mockDb, mockEnv)
            const value = result.auth.config.trustedOrigins
            if (typeof value !== 'function')
                throw new Error('expected a function')

            const origins = value(
                new Request(
                    'https://api.deployer.sebille.dev/api/auth/get-session'
                )
            )
            expect(origins).toContain('https://web.deployer.sebille.dev')
            expect(origins).toContain('https://api.deployer.sebille.dev')
            expect(origins).toContain('https://setup.deployer.sebille.dev')
        })

        // TLS terminates at the edge: Better Auth sees the request as HTTP while the
        // browser's Origin is HTTPS.
        it('should trust the Origin header of a sibling host regardless of scheme', () => {
            const result = betterAuthFactory(mockDb, mockEnv)
            const value = result.auth.config.trustedOrigins
            if (typeof value !== 'function')
                throw new Error('expected a function')

            const origins = value(
                new Request(
                    'http://api.deployer.sebille.dev/api/auth/sign-in/email',
                    { headers: { origin: 'https://web.deployer.sebille.dev' } }
                )
            )
            expect(origins).toContain('https://web.deployer.sebille.dev')
        })

        it('should not trust a console on a host too shallow to have a parent', () => {
            const result = betterAuthFactory(mockDb, mockEnv)
            const value = result.auth.config.trustedOrigins
            if (typeof value !== 'function')
                throw new Error('expected a function')

            const origins = value(
                new Request('http://api.localhost/api/auth/get-session')
            )
            expect(origins).not.toContain('http://web.localhost')
        })
    })

    describe('Security Configuration', () => {
        it('should use secure cookies for HTTPS', () => {
            mockEnv.BASE_URL = 'https://api.example.com'
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.advanced.useSecureCookies).toBe(true)
        })

        it('should not use secure cookies for HTTP', () => {
            mockEnv.BASE_URL = 'http://localhost:3001'
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.advanced.useSecureCookies).toBe(false)
        })

        it('should keep session cookies host-only so several domains can sign in', () => {
            // A pinned `Domain=` is only valid on one domain; this stack answers on
            // the loopback, mesh and public domains, and the console calls the API on
            // the sibling host, so each domain holds its own host-only cookie.
            mockEnv.BASE_URL = 'https://api.example.com'
            mockEnv.AUTH_BASE_DOMAIN = '.example.com'
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(
                result.auth.config.advanced.crossSubDomainCookies.enabled
            ).toBe(false)
            expect(result.auth.config.advanced.useSecureCookies).toBe(true)
        })

        it('should not enable cross-subdomain cookies without AUTH_BASE_DOMAIN', () => {
            mockEnv.BASE_URL = 'https://api.example.com'
            delete mockEnv.AUTH_BASE_DOMAIN
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(
                result.auth.config.advanced.crossSubDomainCookies.enabled
            ).toBe(false)
        })
    })

    describe('Development Mode', () => {
        it('should enable master token plugin in development with DEV_AUTH_KEY and DEFAULT_ADMIN_EMAIL', () => {
            mockEnv.NODE_ENV = 'development'
            mockEnv.DEV_AUTH_KEY = 'test-dev-key'
            mockEnv.DEFAULT_ADMIN_EMAIL = 'test@example.com'
            mockEnv.ENABLE_MASTER_TOKEN = true

            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.plugins).toBeDefined()
            expect(vi.mocked(masterTokenPlugin)).toHaveBeenCalledTimes(1)
        })

        it('should enable loginAs plugin in development with DEV_AUTH_KEY', () => {
            mockEnv.NODE_ENV = 'development'
            mockEnv.DEV_AUTH_KEY = 'test-dev-key'

            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.plugins).toBeDefined()
            expect(vi.mocked(loginAsPlugin)).toHaveBeenCalledTimes(1)
        })

        it('does not register either dev plugin in production, even with a key and the flag', () => {
            // AUTH-003 / AUTH-004. Both plugins are a platform-wide auth bypass: the
            // master token authenticates as the master account from a static header,
            // login-as mints a session for ANY user id. Production must not have them
            // at all — not merely with `enabled: false`.
            mockEnv.NODE_ENV = 'production'
            mockEnv.DEV_AUTH_KEY = 'test-dev-key'
            mockEnv.DEFAULT_ADMIN_EMAIL = 'test@example.com'
            mockEnv.ENABLE_MASTER_TOKEN = true

            const result = betterAuthFactory(mockDb, mockEnv)

            expect(vi.mocked(masterTokenPlugin)).not.toHaveBeenCalled()
            expect(vi.mocked(loginAsPlugin)).not.toHaveBeenCalled()
            const ids = (result.auth.config.plugins as { id: string }[]).map(
                (plugin) => plugin.id
            )
            expect(ids).not.toContain('masterToken')
            expect(ids).not.toContain('loginAs')
        })

        it('does not register the master token without the explicit flag', () => {
            // AUTH-004. Presence of DEV_AUTH_KEY used to enable it on its own.
            mockEnv.NODE_ENV = 'development'
            mockEnv.DEV_AUTH_KEY = 'test-dev-key'
            mockEnv.DEFAULT_ADMIN_EMAIL = 'test@example.com'

            betterAuthFactory(mockDb, mockEnv)

            expect(vi.mocked(masterTokenPlugin)).not.toHaveBeenCalled()
        })
    })

    describe('Database Configuration', () => {
        it('should configure drizzle adapter', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.database).toBeDefined()
        })
    })

    describe('Email and Password Configuration', () => {
        it('should enable email and password by default', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.emailAndPassword).toBeDefined()
            expect(result.auth.config.emailAndPassword.enabled).toBe(true)
        })

        it('refuses public sign-up while keeping sign-in enabled', () => {
            // AUTH-001. Sign-IN must keep working; `POST /sign-up/email` must not be a
            // way to mint an account. Better Auth 1.7.7 checks
            // `emailAndPassword.disableSignUp` at the top of the sign-up endpoint.
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.emailAndPassword.disableSignUp).toBe(true)
            expect(result.auth.config.emailAndPassword.enabled).toBe(true)
        })

        it('pins the password policy and the 30-day trust-device window the sign-in copy names', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.emailAndPassword.minPasswordLength).toBe(
                8
            )
            expect(result.auth.config.emailAndPassword.maxPasswordLength).toBe(
                128
            )
            expect(vi.mocked(useTwoFactor)).toHaveBeenCalledWith(
                expect.objectContaining({
                    trustDeviceMaxAge: 60 * 60 * 24 * 30,
                })
            )
        })

        it('does not accept `role` from a sign-up payload', () => {
            // AUTH-001. A client-writable `role` let an anonymous caller name its own platform role. It is a plugin field with
            // `input: false`, written only by the identity service.
            const result = betterAuthFactory(mockDb, mockEnv)
            const schemaPlugin = result.auth.config.plugins.find(
                (plugin) => plugin.id === 'deployer-user-schema'
            )

            expect(schemaPlugin).toMatchObject({
                schema: { user: { fields: { role: { input: false } } } },
            })
        })
    })

    describe('Session Configuration', () => {
        it('should configure session with cookie cache', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.session).toBeDefined()
            expect(result.auth.config.session.cookieCache).toBeDefined()
        })

        it('should enable cookie cache', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.session.cookieCache.enabled).toBe(true)
        })

        it('caps the cookie cache at a minute, so a demotion or a ban is not invisible for five', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.session.cookieCache.maxAge).toBe(60)
        })

        it('sets an absolute session lifetime, a rolling refresh and a freshness window', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.session.expiresIn).toBe(60 * 60 * 24 * 30)
            expect(result.auth.config.session.updateAge).toBe(60 * 60 * 24)
            expect(result.auth.config.session.freshAge).toBe(60 * 60 * 24)
        })

        it('rate-limits the credential endpoints separately from the global window', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.rateLimit).toMatchObject({
                enabled: true,
                customRules: {
                    '/sign-in/email': { window: 60, max: 10 },
                    '/invite/validate': { window: 60, max: 10 },
                },
            })
        })

        it('reads the client address from the proxy headers Traefik sets', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.advanced.ipAddress).toEqual({
                ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'],
            })
        })
    })

    describe('Plugin Configuration', () => {
        it('should include all required plugins', () => {
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result.auth.config.plugins).toBeDefined()
            expect(Array.isArray(result.auth.config.plugins)).toBe(true)
        })

        it('should register multi-session so one browser can hold several accounts', () => {
            betterAuthFactory(mockDb, mockEnv)

            expect(vi.mocked(multiSession)).toHaveBeenCalledTimes(1)
        })

        it('gives the passkey plugin the parent domain and the web origin, not the API hostname', () => {
            vi.mocked(usePasskey).mockClear()

            betterAuthFactory(mockDb, {
                ...mockEnv,
                AUTH_BASE_DOMAIN: '.example.com',
                APP_URL: 'https://web.example.com',
            })

            expect(vi.mocked(usePasskey)).toHaveBeenCalledWith(
                expect.objectContaining({
                    rpID: 'example.com',
                    origin: ['https://web.example.com'],
                })
            )
        })

        it('lets PASSKEY_RPID / PASSKEY_ORIGIN override the derived coordinates', () => {
            vi.mocked(usePasskey).mockClear()

            betterAuthFactory(mockDb, {
                ...mockEnv,
                AUTH_BASE_DOMAIN: '.example.com',
                APP_URL: 'https://web.example.com',
                PASSKEY_RPID: 'deploy.internal',
                PASSKEY_ORIGIN: 'https://console.internal',
            })

            expect(vi.mocked(usePasskey)).toHaveBeenCalledWith(
                expect.objectContaining({
                    rpID: 'deploy.internal',
                    origin: ['https://console.internal'],
                })
            )
        })
    })

    describe('Edge Cases', () => {
        it('gives Better Auth the versioned secrets only after a rotation (SEC-101)', () => {
            const plain = betterAuthFactory(mockDb, mockEnv)
            expect(plain.auth.options.secrets).toBeUndefined()

            const rotated = betterAuthFactory(mockDb, {
                ...mockEnv,
                BETTER_AUTH_SECRETS: [
                    { version: 2, value: 'new-secret-value-0123456789abcdef' },
                    { version: 1, value: 'old-secret-value-0123456789abcdef' },
                ],
            })
            expect(rotated.auth.options.secrets).toEqual([
                { version: 2, value: 'new-secret-value-0123456789abcdef' },
                { version: 1, value: 'old-secret-value-0123456789abcdef' },
            ])
        })

        it('should handle missing BASE_URL', () => {
            delete mockEnv.BASE_URL
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result).toBeDefined()
        })

        it('should handle missing APP_URL', () => {
            delete mockEnv.APP_URL
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result).toBeDefined()
        })

        it('should handle empty TRUSTED_ORIGINS', () => {
            mockEnv.TRUSTED_ORIGINS = ''
            const result = betterAuthFactory(mockDb, mockEnv)

            expect(result).toBeDefined()
        })
    })
})
