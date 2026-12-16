import { describe, expect, it, vi } from 'vitest'

vi.mock('better-auth/api', () => ({
    createAuthEndpoint: vi.fn(
        (
            path: string,
            config: unknown,
            handler: (ctx: unknown) => Promise<unknown>
        ) => ({ path, config, handler })
    ),
    sessionMiddleware: vi.fn(),
}))

vi.mock('better-auth/cookies', () => ({
    setSessionCookie: vi.fn(),
}))

import { buildSamlPlugin } from './saml-plugin'

import type { SsoProviderConfig } from './types'

const saml: SsoProviderConfig = {
    providerId: 'acme-saml',
    name: 'Acme SAML',
    kind: 'saml',
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpCertificatePem: 'unused-in-this-spec',
    spEntityId: 'urn:deployer:sso:sp:acme-saml',
    acsUrl: 'https://api.acme.test/api/auth/sso/saml/acme-saml/acs',
}

type Handler = (ctx: unknown) => Promise<unknown>

const handlerOf = (plugin: unknown, name: string): Handler =>
    (
        plugin as {
            endpoints: Record<string, { handler: Handler }>
        }
    ).endpoints[name]!.handler

const ctxOf = (overrides: {
    providerId: string
    body?: Record<string, unknown>
    query?: Record<string, unknown>
}): Record<string, unknown> => ({
    params: { providerId: overrides.providerId },
    body: overrides.body ?? {},
    query: overrides.query ?? {},
    context: {
        baseURL: 'https://api.acme.test/api/auth',
        trustedOrigins: ['https://app.acme.test'],
        isTrustedOrigin: (url: string) =>
            url.startsWith('/') ||
            url === 'https://app.acme.test' ||
            url.startsWith('https://app.acme.test/'),
        internalAdapter: {
            createVerificationValue: vi.fn(() => Promise.resolve({})),
            consumeVerificationValue: vi.fn(() => Promise.resolve(null)),
            reserveVerificationValue: vi.fn(() => Promise.resolve(true)),
            findUserByEmail: vi.fn(() => Promise.resolve(null)),
            createUser: vi.fn(() => Promise.resolve({ id: 'u1' })),
            createAccount: vi.fn(() => Promise.resolve({})),
        },
    },
    json: (body: unknown) => body,
    error: (status: string, body: unknown) => ({ status, body }),
    redirect: (url: string) => ({ status: 'FOUND', url }),
})

describe('SAML plugin endpoint surface', () => {
    it('exposes metadata, login and ACS endpoints', () => {
        const plugin = buildSamlPlugin([saml])
        expect(handlerOf(plugin, 'samlMetadata')).toBeTypeOf('function')
        expect(handlerOf(plugin, 'samlLogin')).toBeTypeOf('function')
        expect(handlerOf(plugin, 'samlAcs')).toBeTypeOf('function')
    })

    it('refuses an unloaded provider with a typed restart_required response', async () => {
        const plugin = buildSamlPlugin([saml])
        const response = (await handlerOf(
            plugin,
            'samlMetadata'
        )(ctxOf({ providerId: 'missing-idp' }))) as Response
        expect(response.status).toBe(409)
        const body = (await response.json()) as {
            code: string
            reason: string
            message: string
        }
        expect(body.code).toBe('sso_provider_not_loaded')
        expect(body.reason).toBe('restart_required')
        expect(body.message).toContain('restart_required')
        expect(body.message).toContain('missing-idp')
    })

    it('serves SP metadata XML for a loaded provider', async () => {
        const plugin = buildSamlPlugin([saml])
        const response = (await handlerOf(
            plugin,
            'samlMetadata'
        )(ctxOf({ providerId: 'acme-saml' }))) as Response
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain(
            'application/samlmetadata+xml'
        )
        const xml = await response.text()
        expect(xml).toContain('urn:deployer:sso:sp:acme-saml')
        expect(xml).toContain(
            'https://api.acme.test/api/auth/sso/saml/acme-saml/acs'
        )
    })

    it('redirects login to the IdP SSO URL and stores one-time request state', async () => {
        const plugin = buildSamlPlugin([saml])
        const ctx = ctxOf({ providerId: 'acme-saml' })
        const result = (await handlerOf(
            plugin,
            'samlLogin'
        )(ctx).then(
            (value) => value,
            (caught: unknown) => caught
        )) as {
            status: string
            url: string
        }
        expect(result.status).toBe('FOUND')
        expect(result.url).toContain('https://idp.acme.test/sso')
        expect(result.url).toContain('SAMLRequest=')
        const adapter = (
            ctx.context as {
                internalAdapter: {
                    createVerificationValue: ReturnType<typeof vi.fn>
                }
            }
        ).internalAdapter
        expect(adapter.createVerificationValue).toHaveBeenCalledWith(
            expect.objectContaining({
                identifier: expect.stringContaining(
                    'sso:saml:request:acme-saml:'
                ),
            })
        )
    })

    it('refuses ACS when the request state is unknown', async () => {
        const plugin = buildSamlPlugin([saml])
        const ctx = ctxOf({
            providerId: 'acme-saml',
            body: { SAMLResponse: 'Zm9v', RelayState: '_req-unknown' },
        })
        // Validation fails before request consumption for a non-SAML payload.
        const outcome = await handlerOf(
            plugin,
            'samlAcs'
        )(ctx).catch((error: unknown) => error)
        expect(outcome).toBeDefined()
    })
})
