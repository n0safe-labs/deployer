import { describe, it, expect } from 'vitest'

import {
    buildTrustedOrigins,
    originSiblingOfRequest,
    platformSiblingOrigins,
} from './origins'

describe('buildTrustedOrigins', () => {
    it('returns the public and private app URLs', () => {
        expect(
            buildTrustedOrigins({
                NEXT_PUBLIC_APP_URL: 'http://web.example.com',
                APP_URL: 'http://web-dev:3000',
            })
        ).toEqual(['http://web.example.com', 'http://web-dev:3000'])
    })

    it('adds explicit TRUSTED_ORIGINS, trimmed and de-duplicated', () => {
        expect(
            buildTrustedOrigins({
                NEXT_PUBLIC_APP_URL: 'http://web.example.com',
                TRUSTED_ORIGINS:
                    ' http://a.com/ , http://a.com, ,http://b.com ',
            })
        ).toEqual(['http://web.example.com', 'http://a.com', 'http://b.com'])
    })

    // Regression: the API's CORS allowlist ignored AUTH_BASE_DOMAIN while Better
    // Auth derived every subdomain from it. The browser on
    // http://web.deployer.localhost got an allow-origin without
    // allow-credentials on its preflight → PreflightInvalidAllowCredential.
    it('derives every platform subdomain from AUTH_BASE_DOMAIN', () => {
        const origins = buildTrustedOrigins({
            AUTH_BASE_DOMAIN: '.deployer.localhost',
            NEXT_PUBLIC_APP_URL: 'http://web.deployer.localhost',
        })

        expect(origins).toContain('http://web.deployer.localhost')
        expect(origins).toContain('http://api.deployer.localhost')
        expect(origins).toContain('http://setup.deployer.localhost')
        expect(origins).toContain('http://docs.deployer.localhost')
        expect(origins).toContain('http://deployer.localhost')
    })

    // Regression: signing in from the new dashboard returned 403 `Invalid origin` because Better
    // Auth's derived list had no `dashboard` host, while the CORS gateway allowed it.
    it('trusts the dashboard and its edge', () => {
        const origins = buildTrustedOrigins({
            AUTH_BASE_DOMAIN: '.deployer.localhost',
        })
        expect(origins).toContain('http://dashboard.deployer.localhost')
    })

    it('accepts AUTH_BASE_DOMAIN without a leading dot', () => {
        expect(
            buildTrustedOrigins({ AUTH_BASE_DOMAIN: 'acme.test' })
        ).toContain('http://web.acme.test')
    })

    it('uses https subdomains when BASE_URL is https', () => {
        const origins = buildTrustedOrigins({
            AUTH_BASE_DOMAIN: '.acme.test',
            BASE_URL: 'https://api.acme.test',
        })

        expect(origins).toContain('https://web.acme.test')
    })

    it('returns an empty list when nothing is configured', () => {
        expect(buildTrustedOrigins({})).toEqual([])
    })
})

describe('originSiblingOfRequest', () => {
    // TLS terminates at the edge: the request is plain HTTP, the browser's origin HTTPS.
    it('matches by host, not by scheme', () => {
        expect(
            originSiblingOfRequest(
                'http://api.deployer.sebille.dev/api/auth/get-session',
                'https://web.deployer.sebille.dev'
            )
        ).toBe('https://web.deployer.sebille.dev')
    })

    it('reduces a Referer to its origin', () => {
        expect(
            originSiblingOfRequest(
                'http://api.deployer.localhost/api/auth/get-session',
                'http://web.deployer.localhost/network?tab=lanes'
            )
        ).toBe('http://web.deployer.localhost')
    })

    it('refuses a host on another domain', () => {
        expect(
            originSiblingOfRequest(
                'https://api.deployer.sebille.dev/api/auth',
                'https://web.sebille.dev'
            )
        ).toBeNull()
    })

    it('refuses anything for a host without a parent domain', () => {
        expect(
            originSiblingOfRequest(
                'http://api.localhost/api/auth',
                'http://web.localhost'
            )
        ).toBeNull()
    })
})

describe('platformSiblingOrigins', () => {
    // One instance answers on several domains; the console of the domain a request
    // arrived on is first-party without listing every deployment domain.
    it('derives the console siblings of the API host', () => {
        expect(
            platformSiblingOrigins('https://api.deployer.sebille.dev/api/auth')
        ).toEqual([
            'https://deployer.sebille.dev',
            'https://web.deployer.sebille.dev',
            'https://dashboard.deployer.sebille.dev',
            'https://setup.deployer.sebille.dev',
            'https://api.deployer.sebille.dev',
        ])
    })

    it('keeps the scheme of the request', () => {
        expect(
            platformSiblingOrigins('http://api.deployer.localhost')
        ).toContain('http://web.deployer.localhost')
    })

    // `web.localhost` must never be trusted because the API answered on a bare host.
    it('trusts nothing for a host without a parent domain', () => {
        expect(platformSiblingOrigins('http://api.localhost')).toEqual([])
        expect(platformSiblingOrigins('http://localhost:3001')).toEqual([])
    })

    it('returns an empty list for a value that is not a URL', () => {
        expect(platformSiblingOrigins('not a url')).toEqual([])
    })
})
