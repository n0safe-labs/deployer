import { describe, expect, it } from 'vitest'

import {
    CDN_CONFIGURATION_DEPENDENCY,
    CDN_CONFIGURATION_MANUAL_PATH,
    CDN_PROVIDER_DEPENDENCY,
    CDN_PROVIDER_MANUAL_PATH,
    aggregateHostResults,
    cdnPurgeRequestFingerprint,
    resolveTargetHosts,
    validateIdempotencyKey,
    validatePurgeRequest,
    type RuntimeAppCdnHostResult,
} from './runtime-app.cdn.rules'

function valid(input: Parameters<typeof validatePurgeRequest>[0]) {
    const result = validatePurgeRequest(input)
    if (!result.ok) throw new Error(result.reason)
    return result.request
}

describe('runtime-app CDN purge rules: request validation', () => {
    it('accepts all with no targets and rejects targets on all', () => {
        expect(valid({ kind: 'all' })).toMatchObject({
            kind: 'all',
            dryRun: false,
            targets: [],
        })
        expect(valid({ kind: 'all', dryRun: true }).dryRun).toBe(true)
        expect(
            validatePurgeRequest({ kind: 'all', urls: ['https://a.test/'] })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({ kind: 'all', tags: ['release'] })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({ kind: 'all', prefixes: ['/assets'] })
        ).toMatchObject({ ok: false })
    })

    it('validates absolute URLs, lowercases hosts and extracts path+query', () => {
        const request = valid({
            kind: 'urls',
            urls: [
                'https://WWW.Example.com/assets/app.js?v=2',
                'http://cdn.example.com/',
            ],
        })
        expect(request.urls).toEqual([
            {
                raw: 'https://WWW.Example.com/assets/app.js?v=2',
                normalizedUrl: 'https://www.example.com/assets/app.js?v=2',
                host: 'www.example.com',
                path: '/assets/app.js?v=2',
            },
            {
                raw: 'http://cdn.example.com/',
                normalizedUrl: 'http://cdn.example.com/',
                host: 'cdn.example.com',
                path: '/',
            },
        ])
        expect(request.targets).toEqual([
            'https://WWW.Example.com/assets/app.js?v=2',
            'http://cdn.example.com/',
        ])
    })

    it('rejects invalid URLs, credentials, fragments, traversal and duplicates', () => {
        const invalid = [
            ['relative', '/assets/app.js'],
            ['ftp', 'ftp://example.com/a'],
            ['credentials', 'https://user:pass@example.com/a'],
            ['fragment', 'https://example.com/a#frag'],
            ['traversal', 'https://example.com/assets/../secret'],
            ['encoded traversal', 'https://example.com/assets/%2e%2e/secret'],
            ['empty', '   '],
            ['control', 'https://example.com/a\nb'],
        ] as const
        for (const [label, url] of invalid) {
            const result = validatePurgeRequest({ kind: 'urls', urls: [url] })
            expect(result, label).toMatchObject({ ok: false })
        }
        expect(
            validatePurgeRequest({
                kind: 'urls',
                urls: ['https://Example.com/a', 'https://example.com/a'],
            })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({
                kind: 'urls',
                urls: Array.from(
                    { length: 101 },
                    (_, index) => `https://example.com/${String(index)}`
                ),
            })
        ).toMatchObject({ ok: false })
        expect(validatePurgeRequest({ kind: 'urls', urls: [] })).toMatchObject({
            ok: false,
        })
    })

    it('rejects extra target arrays and unknown kinds', () => {
        expect(
            validatePurgeRequest({
                kind: 'urls',
                urls: ['https://example.com/a'],
                tags: ['release'],
            })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({
                kind: 'tags',
                tags: ['release'],
                prefixes: ['/assets'],
            })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({
                kind: 'prefix',
                prefixes: ['/assets'],
                urls: ['https://example.com/a'],
            })
        ).toMatchObject({ ok: false })
        expect(validatePurgeRequest({ kind: 'other' })).toMatchObject({
            ok: false,
        })
        expect(
            validatePurgeRequest({ kind: 'all', dryRun: 'yes' })
        ).toMatchObject({ ok: false })
    })

    it('validates tags pattern and duplicates', () => {
        expect(
            valid({ kind: 'tags', tags: ['release-1', 'v1.2_3:beta'] }).tags
        ).toEqual(['release-1', 'v1.2_3:beta'])
        expect(
            validatePurgeRequest({ kind: 'tags', tags: ['bad tag'] })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({
                kind: 'tags',
                tags: ['release', 'release'],
            })
        ).toMatchObject({ ok: false })
        expect(validatePurgeRequest({ kind: 'tags', tags: [] })).toMatchObject({
            ok: false,
        })
    })

    it('requires prefixes to start with /', () => {
        expect(
            valid({ kind: 'prefix', prefixes: ['/assets/*', '/api'] }).prefixes
        ).toEqual(['/assets/*', '/api'])
        expect(
            validatePurgeRequest({ kind: 'prefix', prefixes: ['assets/*'] })
        ).toMatchObject({ ok: false })
        expect(valid({ kind: 'prefix', prefixes: ['/'] }).prefixes).toEqual([
            '/',
        ])
        expect(
            validatePurgeRequest({
                kind: 'prefix',
                prefixes: ['/assets', '/assets'],
            })
        ).toMatchObject({ ok: false })
        expect(
            validatePurgeRequest({ kind: 'prefix', prefixes: ['/a\nb'] })
        ).toMatchObject({ ok: false })
    })
})

describe('runtime-app CDN purge rules: idempotency and fingerprint', () => {
    it('validates idempotency keys', () => {
        expect(validateIdempotencyKey(undefined)).toEqual({
            ok: true,
            key: null,
        })
        expect(validateIdempotencyKey('purge_1:a-b.c')).toEqual({
            ok: true,
            key: 'purge_1:a-b.c',
        })
        expect(validateIdempotencyKey('')).toMatchObject({ ok: false })
        expect(validateIdempotencyKey('has space')).toMatchObject({
            ok: false,
        })
        expect(validateIdempotencyKey('x'.repeat(201))).toMatchObject({
            ok: false,
        })
    })

    it('computes a stable canonical fingerprint independent of order and dryRun', () => {
        const first = valid({
            kind: 'urls',
            urls: ['https://a.example.com/one', 'https://b.example.com/two'],
        })
        const second = valid({
            kind: 'urls',
            dryRun: true,
            urls: ['https://B.example.com/two', 'https://a.example.com/one'],
        })
        const other = valid({
            kind: 'urls',
            urls: ['https://a.example.com/one'],
        })
        expect(cdnPurgeRequestFingerprint(first)).toMatch(/^[0-9a-f]{64}$/)
        expect(cdnPurgeRequestFingerprint(first)).toBe(
            cdnPurgeRequestFingerprint(second)
        )
        expect(cdnPurgeRequestFingerprint(first)).not.toBe(
            cdnPurgeRequestFingerprint(other)
        )
        const tagsA = valid({ kind: 'tags', tags: ['b', 'a'] })
        const tagsB = valid({ kind: 'tags', tags: ['a', 'b'] })
        expect(cdnPurgeRequestFingerprint(tagsA)).toBe(
            cdnPurgeRequestFingerprint(tagsB)
        )
    })
})

describe('runtime-app CDN purge rules: target host resolution', () => {
    it('fans all, tags and prefix out across every app host', () => {
        const appHosts = ['B.example.com', 'a.example.com']
        const all = resolveTargetHosts({
            request: valid({ kind: 'all' }),
            appHosts,
        })
        expect(all.hosts.map((entry) => entry.host)).toEqual([
            'a.example.com',
            'b.example.com',
        ])
        expect(all.hosts.every((entry) => entry.providerKind === 'all')).toBe(
            true
        )
        expect(
            all.hosts.every((entry) => entry.providerTargets.length === 0)
        ).toBe(true)

        const tags = resolveTargetHosts({
            request: valid({ kind: 'tags', tags: ['release'] }),
            appHosts,
        })
        expect(tags.hosts).toEqual([
            {
                host: 'a.example.com',
                providerKind: 'tag',
                providerTargets: ['release'],
                targets: ['release'],
            },
            {
                host: 'b.example.com',
                providerKind: 'tag',
                providerTargets: ['release'],
                targets: ['release'],
            },
        ])

        const prefixes = resolveTargetHosts({
            request: valid({ kind: 'prefix', prefixes: ['/assets/*'] }),
            appHosts,
        })
        expect(prefixes.hosts[0]).toEqual({
            host: 'a.example.com',
            providerKind: 'path',
            providerTargets: ['/assets/*'],
            targets: ['/assets/*'],
        })
    })

    it('groups URL paths per own host and reports unmanaged hosts', () => {
        const result = resolveTargetHosts({
            request: valid({
                kind: 'urls',
                urls: [
                    'https://www.example.com/a?x=1',
                    'https://www.example.com/b',
                    'https://foreign.example.com/evil',
                ],
            }),
            appHosts: ['www.example.com'],
        })
        expect(result.hosts).toEqual([
            {
                host: 'www.example.com',
                providerKind: 'path',
                providerTargets: ['/a?x=1', '/b'],
                targets: [
                    'https://www.example.com/a?x=1',
                    'https://www.example.com/b',
                ],
            },
        ])
        expect(result.unmanagedHosts).toEqual(['foreign.example.com'])
    })

    it('returns no hosts when app hosts are empty', () => {
        const result = resolveTargetHosts({
            request: valid({ kind: 'all' }),
            appHosts: [],
        })
        expect(result).toEqual({ hosts: [], unmanagedHosts: [] })
    })
})

describe('runtime-app CDN purge rules: status aggregation', () => {
    const result = (
        host: string,
        status: RuntimeAppCdnHostResult['status'],
        reasonCode: string | null = null
    ): RuntimeAppCdnHostResult => ({
        host,
        configId: `cfg-${host}`,
        provider: 'http',
        status,
        reasonCode,
        detail: {},
    })

    it('refuses empty host results as cdn_host_unmanaged', () => {
        expect(aggregateHostResults([])).toMatchObject({
            status: 'refused',
            refusalCode: 'cdn_host_unmanaged',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
            manualPath: CDN_CONFIGURATION_MANUAL_PATH,
        })
    })

    it('succeeds only when every host is purged', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'purged'),
                result('b.example.com', 'purged'),
            ])
        ).toEqual({
            status: 'succeeded',
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
        })
    })

    it('marks partial when some hosts are purged and others fail or refuse', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'purged'),
                result('b.example.com', 'failed', 'provider_unreachable'),
            ])
        ).toMatchObject({ status: 'partial', error: null })
        expect(
            aggregateHostResults([
                result('a.example.com', 'purged'),
                result('b.example.com', 'refused', 'invalid_target'),
            ])
        ).toMatchObject({ status: 'partial' })
    })

    it('refuses with cdn_provider_unavailable when any host reports not_configured', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'refused', 'not_configured'),
                result('b.example.com', 'purged'),
            ])
        ).toMatchObject({
            status: 'refused',
            refusalCode: 'cdn_provider_unavailable',
            dependency: CDN_PROVIDER_DEPENDENCY,
            manualPath: CDN_PROVIDER_MANUAL_PATH,
        })
    })

    it('fails when no host was purged and failures exist', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'failed', 'provider_unreachable'),
                result('b.example.com', 'failed', 'provider_rejected'),
            ])
        ).toMatchObject({ status: 'failed', refusalCode: null })
        expect(
            aggregateHostResults([
                result('a.example.com', 'failed', 'provider_rejected'),
                result('b.example.com', 'refused', 'cdn_host_unmanaged'),
            ])
        ).toMatchObject({ status: 'failed' })
    })

    it('refuses with cdn_host_unmanaged when all hosts are unmanaged', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'refused', 'cdn_host_unmanaged'),
            ])
        ).toMatchObject({
            status: 'refused',
            refusalCode: 'cdn_host_unmanaged',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
        })
    })

    it('refuses rejected targets and disabled configurations honestly', () => {
        expect(
            aggregateHostResults([
                result('a.example.com', 'refused', 'invalid_target'),
            ])
        ).toMatchObject({
            status: 'refused',
            refusalCode: 'cdn_provider_rejected',
            dependency: CDN_PROVIDER_DEPENDENCY,
        })
        expect(
            aggregateHostResults([
                result(
                    'a.example.com',
                    'refused',
                    'cdn_configuration_disabled'
                ),
            ])
        ).toMatchObject({
            status: 'refused',
            refusalCode: 'cdn_configuration_disabled',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
        })
    })
})
