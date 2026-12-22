import { describe, expect, it } from 'vitest'

import {
    TLS_EXPIRING_WINDOW_MS,
    certificateSanList,
    composeUrl,
    deriveTlsStatus,
    isTlsExpiringWithin,
    mapHostnameRequestVerificationStatus,
    mapVerificationStatus,
    mappingHostOf,
    matchTxtToken,
    normalizeHostname,
    normalizePathPrefix,
    normalizeScheme,
    normalizeTxtRecords,
    parseRouteMatcher,
    readHostnameLimits,
    verificationRecordNameFor,
} from './runtime-app.network.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')

describe('normalizeHostname', () => {
    it('normalizes lowercase and accepts valid public DNS labels', () => {
        expect(normalizeHostname('  API.Example.COM ')).toEqual({
            ok: true,
            value: 'api.example.com',
        })
        expect(normalizeHostname('a-b.example.co.uk')).toEqual({
            ok: true,
            value: 'a-b.example.co.uk',
        })
    })

    it('rejects schemes, paths, userinfo, spaces, wildcards and ports', () => {
        for (const invalid of [
            'https://api.example.com',
            'api.example.com/path',
            'api.example.com?x=1',
            'api.example.com#frag',
            'user@api.example.com',
            'api example.com',
            '*.example.com',
            'api.example.com:443',
        ]) {
            const result = normalizeHostname(invalid)
            expect(result.ok).toBe(false)
        }
        expect(normalizeHostname('*.example.com')).toMatchObject({
            ok: false,
            reason: 'hostname_wildcard',
        })
    })

    it('rejects reserved/local/IP names, single labels and oversized hosts', () => {
        expect(normalizeHostname('localhost')).toMatchObject({
            ok: false,
            reason: 'hostname_invalid',
        })
        expect(normalizeHostname('app.localhost')).toMatchObject({
            ok: false,
            reason: 'hostname_reserved',
        })
        expect(normalizeHostname('service.internal')).toMatchObject({
            ok: false,
            reason: 'hostname_reserved',
        })
        expect(normalizeHostname('127.0.0.1')).toMatchObject({
            ok: false,
            reason: 'hostname_reserved',
        })
        expect(normalizeHostname('notfqdn')).toMatchObject({
            ok: false,
            reason: 'hostname_invalid',
        })
        expect(
            normalizeHostname(
                `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.example.com`
            )
        ).toMatchObject({ ok: false, reason: 'hostname_too_long' })
    })
})

describe('normalizePathPrefix and normalizeScheme', () => {
    it('normalizes path prefixes and rejects traversal/queries', () => {
        expect(normalizePathPrefix(undefined)).toEqual({ ok: true, value: '/' })
        expect(normalizePathPrefix('/api/v1')).toEqual({
            ok: true,
            value: '/api/v1',
        })
        expect(normalizePathPrefix('api')).toMatchObject({
            ok: false,
            reason: 'invalid_path_prefix',
        })
        expect(normalizePathPrefix('/api/../admin')).toMatchObject({
            ok: false,
            reason: 'invalid_path_prefix',
        })
        expect(normalizePathPrefix('/api?x=1')).toMatchObject({
            ok: false,
            reason: 'invalid_path_prefix',
        })
        expect(normalizePathPrefix(`/${'a'.repeat(255)}`)).toMatchObject({
            ok: false,
            reason: 'invalid_path_prefix',
        })
    })

    it('normalizes https/http schemes', () => {
        expect(normalizeScheme(undefined)).toEqual({
            ok: true,
            value: 'https',
        })
        expect(normalizeScheme('HTTP')).toEqual({ ok: true, value: 'http' })
        expect(normalizeScheme('ftp')).toMatchObject({
            ok: false,
            reason: 'invalid_scheme',
        })
    })
})

describe('parseRouteMatcher', () => {
    it('tolerantly parses hosts/pathPrefix and ignores malformed data', () => {
        expect(
            parseRouteMatcher({
                hosts: ['API.Example.com', 'api.example.com', 'bad host'],
                pathPrefix: '/v1',
                methods: ['GET'],
            })
        ).toEqual({ hosts: ['api.example.com'], pathPrefix: '/v1' })
        expect(parseRouteMatcher('{"hosts":["a.example.com"]}')).toEqual({
            hosts: ['a.example.com'],
            pathPrefix: '/',
        })
        expect(parseRouteMatcher(null)).toEqual({ hosts: [], pathPrefix: '/' })
        expect(
            parseRouteMatcher({ hosts: 'nope', pathPrefix: '../x' })
        ).toEqual({
            hosts: [],
            pathPrefix: '/',
        })
    })
})

describe('TLS derivation', () => {
    it('derives valid, expiring (<=30d), expired and pending from bounds', () => {
        expect(
            deriveTlsStatus({
                status: 'active',
                notBefore: new Date('2025-12-01T00:00:00.000Z'),
                notAfter: new Date('2026-06-01T00:00:00.000Z'),
                now: NOW,
            })
        ).toEqual({ status: 'valid', reason: null })

        expect(
            deriveTlsStatus({
                status: 'active',
                notAfter: new Date(NOW.getTime() + TLS_EXPIRING_WINDOW_MS - 1),
                now: NOW,
            })
        ).toEqual({ status: 'expiring', reason: null })

        expect(
            deriveTlsStatus({
                status: 'valid',
                notAfter: new Date(NOW.getTime() - 1),
                now: NOW,
            })
        ).toEqual({ status: 'expired', reason: 'certificate_expired' })

        expect(
            deriveTlsStatus({
                status: 'active',
                notBefore: new Date(NOW.getTime() + 60_000),
                notAfter: new Date(NOW.getTime() + 90 * 24 * 3600_000),
                now: NOW,
            })
        ).toEqual({ status: 'pending', reason: 'certificate_not_yet_valid' })
    })

    it('maps missing/pending/revoked/superseded/unknown statuses without guessing', () => {
        expect(deriveTlsStatus({ status: 'missing', now: NOW })).toEqual({
            status: 'missing',
            reason: 'certificate_missing',
        })
        expect(deriveTlsStatus({ status: 'pending', now: NOW })).toEqual({
            status: 'pending',
            reason: 'certificate_pending',
        })
        expect(deriveTlsStatus({ status: 'revoked', now: NOW })).toEqual({
            status: 'missing',
            reason: 'certificate_revoked',
        })
        expect(deriveTlsStatus({ status: 'superseded', now: NOW })).toEqual({
            status: 'missing',
            reason: 'certificate_superseded',
        })
        expect(deriveTlsStatus({ status: null, now: NOW })).toEqual({
            status: 'unknown',
            reason: 'certificate_unknown',
        })
    })

    it('detects expiring window and cleans SAN lists', () => {
        expect(
            isTlsExpiringWithin(new Date(NOW.getTime() + 10 * 86400_000), NOW)
        ).toBe(true)
        expect(
            isTlsExpiringWithin(new Date(NOW.getTime() + 60 * 86400_000), NOW)
        ).toBe(false)
        expect(isTlsExpiringWithin(null, NOW)).toBe(false)
        expect(
            certificateSanList(
                [' API.Example.com ', 'api.example.com', '', 42],
                'fallback.example.com'
            )
        ).toEqual(['api.example.com'])
        expect(certificateSanList([], 'Fallback.Example.com')).toEqual([
            'fallback.example.com',
        ])
    })
})

describe('URL/mapping/verification/TXT helpers', () => {
    it('composes URLs, mapping hosts and verification statuses', () => {
        expect(
            composeUrl({
                scheme: 'https',
                host: 'api.example.com',
                pathPrefix: '/v1',
            })
        ).toBe('https://api.example.com/v1')
        expect(mappingHostOf('Example.com', 'api')).toBe('api.example.com')
        expect(mappingHostOf('example.com', null)).toBe('example.com')
        expect(mapVerificationStatus('verified')).toBe('verified')
        expect(mapVerificationStatus('pending')).toBe('pending')
        expect(mapVerificationStatus('awaiting')).toBe('pending')
        expect(mapVerificationStatus('failed')).toBe('unverified')
        expect(mapVerificationStatus('weird')).toBe('unknown')
        expect(mapHostnameRequestVerificationStatus('verified_unrouted')).toBe(
            'verified'
        )
        expect(mapHostnameRequestVerificationStatus('failed')).toBe(
            'unverified'
        )
        expect(verificationRecordNameFor('api.example.com')).toBe(
            '_deployer-verify.api.example.com'
        )
    })

    it('normalizes TXT chunks and matches exact tokens only', () => {
        expect(
            normalizeTxtRecords([['deployer-', 'verify-1'], '"other"'])
        ).toEqual(['deployer-verify-1', 'other'])
        expect(
            matchTxtToken([['deployer-', 'verify-1']], 'deployer-verify-1')
        ).toBe('match')
        expect(
            matchTxtToken([['deployer-verify-1-extra']], 'deployer-verify-1')
        ).toBe('mismatch')
        expect(matchTxtToken([], 'deployer-verify-1')).toBe('mismatch')
    })

    it('reads env hostname limits with defaults and bounds', () => {
        expect(readHostnameLimits({})).toEqual({
            maxPerWorkload: 20,
            createRatePerMinute: 10,
        })
        expect(
            readHostnameLimits({
                RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD: '5',
                RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE: '2',
            })
        ).toEqual({ maxPerWorkload: 5, createRatePerMinute: 2 })
        expect(
            readHostnameLimits(
                {
                    RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD: 'bad',
                    RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE: '0',
                },
                { maxPerWorkload: 3 }
            )
        ).toEqual({ maxPerWorkload: 3, createRatePerMinute: 10 })
    })
})
