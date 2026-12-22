import { describe, expect, it } from 'vitest'

import {
    claimValues,
    emailAllowedForProvider,
    mapSsoProfile,
    normalizeEmailDomain,
    providerForEmail,
    resolveSsoRole,
    SsoSignInRefused,
} from './mapping'
import { genericOAuthConfigFor, assertSsoEndpointUrl } from './provider'

import type { SsoProviderConfig } from './types'

const provider = (
    overrides: Partial<SsoProviderConfig> = {}
): SsoProviderConfig => ({
    providerId: 'acme',
    name: 'Acme SSO',
    discoveryUrl: 'https://idp.acme.test/.well-known/openid-configuration',
    clientId: 'client-1',
    clientSecret: 'secret-1',
    ...overrides,
})

describe('claimValues', () => {
    it('accepts a string, an array and a comma/space separated string', () => {
        expect(claimValues('a,b c')).toEqual(['a', 'b', 'c'])
        expect(claimValues(['a', 'b'])).toEqual(['a', 'b'])
        expect(claimValues(undefined)).toEqual([])
    })

    it('unwraps the nested shapes IdPs actually emit', () => {
        expect(claimValues({ groups: ['ops'] })).toEqual(['ops'])
        expect(claimValues([{ value: 'admin' }])).toEqual(['admin'])
    })
})

describe('email domain routing', () => {
    it('normalizes the leading @ and case', () => {
        expect(normalizeEmailDomain('@Example.COM')).toBe('example.com')
    })

    it('matches the exact domain, never a suffix', () => {
        expect(emailAllowedForProvider('a@acme.com', ['acme.com'])).toBe(true)
        expect(emailAllowedForProvider('a@evil-acme.com', ['acme.com'])).toBe(
            false
        )
        expect(emailAllowedForProvider('a@acme.com', [])).toBe(true)
    })

    it('routes by domain before the catch-all', () => {
        const acme = provider({ emailDomains: ['acme.com'] })
        const fallback = provider({ providerId: 'fallback', emailDomains: [] })
        expect(
            providerForEmail([fallback, acme], 'a@acme.com')?.providerId
        ).toBe('acme')
        expect(
            providerForEmail([fallback, acme], 'a@other.com')?.providerId
        ).toBe('fallback')
    })
})

describe('resolveSsoRole', () => {
    it('takes the first matching mapping, then the default', () => {
        const mappings = [
            { value: 'acme-admins', role: 'admin' },
            { value: 'acme-ops', role: 'operator' },
        ]
        expect(
            resolveSsoRole(['acme-ops', 'acme-admins'], mappings, 'viewer')
        ).toBe('admin')
        expect(resolveSsoRole(['unmapped'], mappings, 'viewer')).toBe('viewer')
        expect(resolveSsoRole([], undefined, undefined)).toBeNull()
    })
})

describe('mapSsoProfile', () => {
    it('maps an allowed profile and its group claim to a platform role', () => {
        const mapped = mapSsoProfile(
            provider({
                emailDomains: ['acme.com'],
                groupClaim: 'groups',
                roleMappings: [{ value: 'acme-ops', role: 'operator' }],
            }),
            {
                email: 'Operator@ACME.com',
                emailVerified: true,
                name: 'Ops Person',
                groups: ['acme-ops'],
            }
        )
        expect(mapped).toMatchObject({
            email: 'operator@acme.com',
            name: 'Ops Person',
            emailVerified: true,
            role: 'operator',
            matchedGroups: ['acme-ops'],
        })
    })

    it('refuses a missing email and a foreign domain, and never forces email verification', () => {
        expect(() => mapSsoProfile(provider(), {})).toThrow(SsoSignInRefused)
        expect(
            mapSsoProfile(provider(), {
                email: 'a@acme.com',
                emailVerified: false,
            }).emailVerified
        ).toBe(false)
        expect(
            mapSsoProfile(provider(), { email: 'a@acme.com' }).emailVerified
        ).toBe(false)
        expect(() =>
            mapSsoProfile(provider({ requireVerifiedEmail: true }), {
                email: 'a@acme.com',
                emailVerified: false,
            })
        ).toThrow(/not verified/)
        expect(() =>
            mapSsoProfile(provider({ requireVerifiedEmail: true }), {
                email: 'a@acme.com',
            })
        ).toThrow(/not verified/)
        expect(() =>
            mapSsoProfile(provider({ emailDomains: ['acme.com'] }), {
                email: 'a@evil.test',
            })
        ).toThrow(/cannot sign in/)
    })

    it('demotes to the default or user role when a mapped group disappears', () => {
        const mappedProvider = provider({
            roleMappings: [{ value: 'acme-ops', role: 'operator' }],
        })
        expect(
            mapSsoProfile(mappedProvider, {
                email: 'a@acme.com',
                groups: ['unmapped'],
            }).role
        ).toBe('user')
        expect(
            mapSsoProfile(
                provider({
                    roleMappings: [{ value: 'acme-ops', role: 'operator' }],
                    defaultRole: 'viewer',
                }),
                { email: 'a@acme.com', groups: [] }
            ).role
        ).toBe('viewer')
        expect(
            mapSsoProfile(provider(), { email: 'a@acme.com' }).role
        ).toBeUndefined()
    })

    it('falls back to the local part when the IdP sends no name', () => {
        expect(
            mapSsoProfile(provider(), { email: 'jane.doe@acme.com' }).name
        ).toBe('jane.doe')
    })
})

describe('genericOAuthConfigFor', () => {
    it('requires id-token verification for a discovery provider and enables claim sync', () => {
        const config = genericOAuthConfigFor(
            provider({
                roleMappings: [{ value: 'ops', role: 'operator' }],
            })
        )
        expect(config.requireIdTokenVerification).toBe(true)
        expect(config.pkce).toBe(true)
        expect(config.overrideUserInfo).toBe(true)
        expect(config.scopes).toEqual(
            expect.arrayContaining(['openid', 'email', 'profile'])
        )
    })

    it('never overrides locally managed user info when no claim is mapped', () => {
        expect(
            genericOAuthConfigFor(provider()).overrideUserInfo
        ).toBeUndefined()
    })

    it('refuses a provider that cannot complete a flow', () => {
        expect(() =>
            genericOAuthConfigFor(
                provider({ discoveryUrl: undefined, tokenUrl: undefined })
            )
        ).toThrow(/discoveryUrl or both/)
    })

    it('refuses a non-https or credential-bearing endpoint', () => {
        expect(() =>
            assertSsoEndpointUrl('http://idp.acme.test', 'discoveryUrl')
        ).toThrow(/https/)
        expect(() =>
            assertSsoEndpointUrl(
                'https://user:pass@idp.acme.test',
                'discoveryUrl'
            )
        ).toThrow(/credentials/)
    })
})
