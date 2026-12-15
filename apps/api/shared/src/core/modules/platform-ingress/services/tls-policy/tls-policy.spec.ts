import { describe, expect, it } from 'vitest'

import {
    applyTlsPolicyToLaneConfig,
    buildAcmeResolverArgs,
    DEFAULT_TLS_POLICY,
    isUsableAcmeEmail,
    TLS_MIDDLEWARE_HSTS,
    TLS_MIDDLEWARE_REDIRECT,
    validateTlsPolicy,
    type TlsPolicy,
} from './tls-policy'
import {
    DEFAULT_ACME_SETTINGS,
    type AcmeSettings,
} from './tls-settings.service'

import type { LaneTraefikConfig } from '../lane-traefik-config/lane-traefik-config'

const laneConfig = (): LaneTraefikConfig => ({
    http: {
        routers: {
            'app-local': {
                rule: 'Host(`app.localhost`)',
                service: 'app',
                entryPoints: ['web'],
            },
            'app-public': {
                rule: 'Host(`app.example.com`)',
                service: 'app',
                entryPoints: ['public'],
            },
            'app-public-tls': {
                rule: 'Host(`app.example.com`)',
                service: 'app',
                entryPoints: ['public-tls'],
                tls: { certResolver: 'letsencrypt' },
            },
        },
        services: {
            app: { loadBalancer: { servers: [{ url: 'http://app:8080' }] } },
        },
        middlewares: {
            existing: { stripPrefix: { prefixes: ['/old'] } },
        },
        serversTransport: {
            upstream: { forwardingTimeouts: { dialTimeout: '5s' } },
        },
    },
    tls: {
        options: {
            other: { maxVersion: 'VersionTLS13' },
            default: { maxVersion: 'VersionTLS13' },
        },
        certificates: [
            {
                certFile: '/config/existing.crt',
                keyFile: '/config/existing.key',
                stores: ['default'],
            },
        ],
        stores: {
            default: {
                defaultCertificate: {
                    certFile: '/config/default.crt',
                    keyFile: '/config/default.key',
                },
            },
        },
    },
})

const policy = (overrides: Partial<TlsPolicy> = {}): TlsPolicy => ({
    ...DEFAULT_TLS_POLICY,
    cipherSuites: [],
    hsts: { ...DEFAULT_TLS_POLICY.hsts },
    ...overrides,
})

describe('validateTlsPolicy', () => {
    it('accepts the defaults and well-formed overrides', () => {
        expect(validateTlsPolicy(DEFAULT_TLS_POLICY)).toBeNull()
        expect(
            validateTlsPolicy(
                policy({
                    minVersion: '1.3',
                    cipherSuites: [
                        'TLS_AES_256_GCM_SHA384',
                        'TLS_CHACHA20_POLY1305_SHA256',
                    ],
                    hsts: {
                        enabled: true,
                        maxAgeSeconds: 63_072_000,
                        includeSubdomains: true,
                        preload: true,
                    },
                })
            )
        ).toBeNull()
    })

    it('rejects bad versions, suites, duplicates and HSTS ranges', () => {
        expect(
            validateTlsPolicy(
                policy({ minVersion: '1.1' as TlsPolicy['minVersion'] })
            )
        ).toContain('minimum version')
        expect(
            validateTlsPolicy(policy({ cipherSuites: ['AES256-GCM'] }))
        ).toContain('Unsupported')
        expect(
            validateTlsPolicy(
                policy({
                    cipherSuites: [
                        'TLS_AES_128_GCM_SHA256',
                        'TLS_AES_128_GCM_SHA256',
                    ],
                })
            )
        ).toContain('Duplicate')
        expect(
            validateTlsPolicy(
                policy({
                    cipherSuites: Array.from(
                        { length: 33 },
                        (_, index) => `TLS_SUITE_${String(index)}`
                    ),
                })
            )
        ).toContain('32')
        expect(
            validateTlsPolicy(
                policy({
                    hsts: {
                        ...DEFAULT_TLS_POLICY.hsts,
                        maxAgeSeconds: -1,
                    },
                })
            )
        ).toContain('HSTS max age')
        expect(
            validateTlsPolicy(
                policy({
                    hsts: {
                        ...DEFAULT_TLS_POLICY.hsts,
                        maxAgeSeconds: 63_072_001,
                    },
                })
            )
        ).toContain('HSTS max age')
        expect(
            validateTlsPolicy(
                policy({
                    httpsRedirect: 'yes' as unknown as boolean,
                })
            )
        ).toContain('HTTPS redirect')
    })
})

describe('applyTlsPolicyToLaneConfig', () => {
    it('adds redirect to plain public routers, HSTS to TLS routers, and preserves everything else', () => {
        const input = laneConfig()
        const snapshot = JSON.parse(JSON.stringify(input)) as unknown
        const before = input

        const next = applyTlsPolicyToLaneConfig(input, {
            policy: policy({
                minVersion: '1.3',
                cipherSuites: ['TLS_AES_256_GCM_SHA384'],
            }),
            certificates: [
                {
                    host: 'app.example.com',
                    certFile: '/config/tls-app.example.com-v1.crt',
                    keyFile: '/config/tls-app.example.com-v1.key',
                },
                {
                    host: 'app.example.com',
                    certFile: '/config/tls-app.example.com-v1.crt',
                    keyFile: '/config/tls-app.example.com-v1.key',
                },
            ],
        })

        expect(next).not.toBe(before)
        expect(input).toEqual(snapshot)
        expect(next.http.routers['app-local']).toEqual(
            input.http.routers['app-local']
        )
        expect(next.http.routers['app-public']?.middlewares).toEqual([
            TLS_MIDDLEWARE_REDIRECT,
        ])
        expect(next.http.routers['app-public-tls']?.middlewares).toEqual([
            TLS_MIDDLEWARE_HSTS,
        ])
        expect(next.http.routers['app-public-tls']?.tls).toEqual({
            certResolver: 'letsencrypt',
        })
        expect(next.http.middlewares?.existing).toEqual({
            stripPrefix: { prefixes: ['/old'] },
        })
        expect(next.http.middlewares?.[TLS_MIDDLEWARE_REDIRECT]).toEqual({
            redirectScheme: { scheme: 'https', permanent: true },
        })
        expect(next.http.middlewares?.[TLS_MIDDLEWARE_HSTS]).toEqual({
            headers: {
                stsSeconds: DEFAULT_TLS_POLICY.hsts.maxAgeSeconds,
                stsIncludeSubdomains: true,
                stsPreload: false,
                forceSTSHeader: true,
            },
        })
        expect(next.http.serversTransport).toEqual(input.http.serversTransport)
        expect(next.http.services).toEqual(input.http.services)
        expect(next.tls?.options?.other).toEqual({ maxVersion: 'VersionTLS13' })
        expect(next.tls?.options?.default).toEqual({
            maxVersion: 'VersionTLS13',
            minVersion: 'VersionTLS13',
            cipherSuites: ['TLS_AES_256_GCM_SHA384'],
        })
        expect(next.tls?.certificates).toEqual([
            {
                certFile: '/config/existing.crt',
                keyFile: '/config/existing.key',
                stores: ['default'],
            },
            {
                certFile: '/config/tls-app.example.com-v1.crt',
                keyFile: '/config/tls-app.example.com-v1.key',
                stores: ['default'],
            },
        ])
        expect(next.tls?.stores).toEqual(input.tls?.stores)
    })

    it('does not duplicate a middleware already attached or defined', () => {
        const input = laneConfig()
        input.http.routers['app-public']!.middlewares = [
            TLS_MIDDLEWARE_REDIRECT,
        ]
        input.http.routers['app-public-tls']!.middlewares = [
            TLS_MIDDLEWARE_HSTS,
            'other',
        ]
        const next = applyTlsPolicyToLaneConfig(input, {
            policy: policy(),
            certificates: [],
        })
        expect(next.http.routers['app-public']?.middlewares).toEqual([
            TLS_MIDDLEWARE_REDIRECT,
        ])
        expect(next.http.routers['app-public-tls']?.middlewares).toEqual([
            TLS_MIDDLEWARE_HSTS,
            'other',
        ])
    })

    it('leaves redirect and HSTS absent when disabled and clears cipher suites when empty', () => {
        const next = applyTlsPolicyToLaneConfig(laneConfig(), {
            policy: policy({
                httpsRedirect: false,
                hsts: { ...DEFAULT_TLS_POLICY.hsts, enabled: false },
                cipherSuites: [],
            }),
            certificates: [],
        })
        expect(next.http.middlewares?.[TLS_MIDDLEWARE_REDIRECT]).toBeUndefined()
        expect(next.http.middlewares?.[TLS_MIDDLEWARE_HSTS]).toBeUndefined()
        expect(next.http.routers['app-public']?.middlewares).toBeUndefined()
        expect(next.http.routers['app-public-tls']?.middlewares).toBeUndefined()
        expect(next.tls?.options?.default).toEqual({
            maxVersion: 'VersionTLS13',
            minVersion: 'VersionTLS12',
        })
        expect(next.tls?.certificates).toEqual(laneConfig().tls?.certificates)
    })
})

describe('isUsableAcmeEmail', () => {
    it('accepts real addresses and rejects empty, malformed and reserved examples', () => {
        expect(isUsableAcmeEmail('ops@sebille.net')).toBe(true)
        expect(isUsableAcmeEmail(' ops+certs@example.org ')).toBe(false)
        expect(isUsableAcmeEmail('admin@example.com')).toBe(false)
        expect(isUsableAcmeEmail('admin@sub.example.net')).toBe(false)
        expect(isUsableAcmeEmail('not-an-email')).toBe(false)
        expect(isUsableAcmeEmail('')).toBe(false)
        expect(isUsableAcmeEmail(undefined)).toBe(false)
    })
})

describe('buildAcmeResolverArgs', () => {
    const settings = (overrides: Partial<AcmeSettings> = {}): AcmeSettings => ({
        ...DEFAULT_ACME_SETTINGS,
        email: 'ops@sebille.net',
        ...overrides,
    })

    it('builds HTTP-01 arguments with the CA directory and storage path', () => {
        const result = buildAcmeResolverArgs({
            settings: settings(),
            resolverName: 'le',
            storagePath: '/acme/state.json',
        })
        expect(result).toEqual({
            ok: true,
            args: [
                '--certificatesresolvers.le.acme.email=ops@sebille.net',
                `--certificatesresolvers.le.acme.caserver=${DEFAULT_ACME_SETTINGS.caDirectoryUrl}`,
                '--certificatesresolvers.le.acme.storage=/acme/state.json',
                '--certificatesresolvers.le.acme.httpchallenge.entrypoint=public',
            ],
        })
    })

    it('uses the default resolver name and storage path', () => {
        const result = buildAcmeResolverArgs({ settings: settings() })
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.args).toContain(
            '--certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json'
        )
    })

    it('refuses DNS-01 without a DNS provider account type', () => {
        const result = buildAcmeResolverArgs({
            settings: settings({ challenge: 'dns-01' }),
        })
        expect(result).toEqual({
            ok: false,
            reason: 'DNS-01 needs a DNS provider account type',
        })
    })

    it('adds the DNS provider for DNS-01 when supplied', () => {
        const result = buildAcmeResolverArgs({
            settings: settings({ challenge: 'dns-01' }),
            dnsProviderType: 'cloudflare',
        })
        expect(result).toEqual({
            ok: true,
            args: [
                '--certificatesresolvers.letsencrypt.acme.email=ops@sebille.net',
                `--certificatesresolvers.letsencrypt.acme.caserver=${DEFAULT_ACME_SETTINGS.caDirectoryUrl}`,
                '--certificatesresolvers.letsencrypt.acme.storage=/acme/acme.json',
                '--certificatesresolvers.letsencrypt.acme.dnschallenge.provider=cloudflare',
            ],
        })
    })

    it('refuses an unusable email or non-HTTPS directory', () => {
        expect(
            buildAcmeResolverArgs({
                settings: settings({ email: 'admin@example.com' }),
            }).ok
        ).toBe(false)
        expect(
            buildAcmeResolverArgs({
                settings: settings({
                    ca: 'custom',
                    caDirectoryUrl: 'http://acme.internal/dir',
                }),
            }).ok
        ).toBe(false)
    })
})
