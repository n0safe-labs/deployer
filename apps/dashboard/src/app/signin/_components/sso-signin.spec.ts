import { describe, expect, it } from 'vitest'

import { ssoSignInHref } from './sso-signin'

/** The SAML branch is a browser navigation; OIDC/OAuth keep Better Auth's social sign-in. */
describe('ssoSignInHref', () => {
    it('builds the SAML login URL through the dashboard /api proxy and encodes inputs', () => {
        expect(
            ssoSignInHref(
                { providerId: 'acme saml', kind: 'saml' },
                '/services?tab=logs',
                'https://web.example.com'
            )
        ).toBe(
            '/api/api/auth/sso/saml/acme%20saml/login?redirect=https%3A%2F%2Fweb.example.com%2Fservices%3Ftab%3Dlogs'
        )
    })

    it('returns null for OIDC and OAuth2 providers', () => {
        expect(
            ssoSignInHref(
                { providerId: 'acme', kind: 'oidc' },
                '/',
                'https://web.example.com'
            )
        ).toBeNull()
        expect(
            ssoSignInHref(
                { providerId: 'acme', kind: 'oauth2' },
                '/',
                'https://web.example.com'
            )
        ).toBeNull()
    })
})
