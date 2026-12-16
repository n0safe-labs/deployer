import { describe, expect, it } from 'vitest'

import { buildSsoPlugin, assertSsoProvider } from './provider'
import { samlProviderNotLoadedRefusal } from './saml-plugin'
import { TEST_IDP_CERT_1 } from './saml-test-fixtures'

import type { SsoProviderConfig } from './types'

const samlProvider: SsoProviderConfig = {
    providerId: 'acme-saml',
    name: 'Acme SAML',
    kind: 'saml',
    idpEntityId: 'https://idp.acme.test',
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpCertificatePem: TEST_IDP_CERT_1,
    spEntityId: 'urn:deployer:sso:sp:acme-saml',
    acsUrl: 'https://api.acme.test/api/auth/sso/saml/acme-saml/acs',
    wantAssertionsSigned: true,
}

const oauthProvider: SsoProviderConfig = {
    providerId: 'acme-oidc',
    name: 'Acme OIDC',
    kind: 'oidc',
    discoveryUrl: 'https://idp.acme.test/.well-known/openid-configuration',
    clientId: 'client-1',
    clientSecret: 'secret-1',
}

describe('SAML provider validation and plugin assembly', () => {
    it('accepts a complete SAML provider and refuses missing pieces', () => {
        expect(() => {
            assertSsoProvider(samlProvider)
        }).not.toThrow()
        expect(() => {
            assertSsoProvider({ ...samlProvider, idpSsoUrl: undefined })
        }).toThrow(/IdP SSO URL/)
        expect(() => {
            assertSsoProvider({ ...samlProvider, idpCertificatePem: undefined })
        }).toThrow(/signing certificate/)
        expect(() => {
            assertSsoProvider({
                ...samlProvider,
                wantAssertionsSigned: false,
                wantResponseSigned: false,
            })
        }).toThrow(/signed assertion or signed response/)
        expect(() => {
            assertSsoProvider({
                ...samlProvider,
                signRequests: true,
                spPrivateKey: undefined,
            })
        }).toThrow(/private key/)
    })

    it('refuses an OIDC provider without a client secret', () => {
        expect(() => {
            assertSsoProvider({ ...oauthProvider, clientSecret: undefined })
        }).toThrow(/no client secret/)
    })

    it('returns a plugin for SAML-only, OAuth-only and mixed provider lists', () => {
        const samlOnly = buildSsoPlugin([samlProvider]) as {
            endpoints?: Record<string, unknown>
        }
        expect(samlOnly.endpoints).toBeDefined()
        expect(Object.keys(samlOnly.endpoints ?? {})).toEqual(
            expect.arrayContaining(['samlMetadata', 'samlLogin', 'samlAcs'])
        )
        const oauthOnly = buildSsoPlugin([oauthProvider]) as {
            id?: string
            endpoints?: Record<string, unknown>
        }
        expect(oauthOnly.id).toBe('generic-oauth')
        const mixed = buildSsoPlugin([samlProvider, oauthProvider]) as {
            id?: string
            endpoints?: Record<string, unknown>
            init?: unknown
        }
        expect(mixed.id).toBe('generic-oauth')
        expect(mixed.init).toBeDefined()
        expect(Object.keys(mixed.endpoints ?? {})).toEqual(
            expect.arrayContaining(['samlMetadata', 'samlLogin', 'samlAcs'])
        )
    })

    it('returns a typed restart_required refusal for an unloaded SAML provider', () => {
        const refusal = samlProviderNotLoadedRefusal('missing-idp')
        expect(refusal.code).toBe('sso_provider_not_loaded')
        expect(refusal.reason).toBe('restart_required')
        expect(refusal.message).toContain('restart_required')
        expect(refusal.message).toContain('missing-idp')
    })
})
