import { describe, expect, it } from 'vitest'

import {
    TlsCertificateConflict,
    TlsCertificateInvalid,
} from '../errors/tls-certificate-errors'

import {
    assertCertificateAssignable,
    prepareUpload,
    toTlsCertificateAssignmentView,
    toTlsCertificateView,
} from './custom-certificate.service'

/* Same test-only fixture as certificate-pem.spec.ts (generated once with OpenSSL). */
const LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIBnTCCAUWgAwIBAgIJAK3lPwX9ldHCMAkGByqGSM49BAEwMzEZMBcGA1UEAwwQ
RGVwbG95ZXIgVGVzdCBDQTEWMBQGA1UECgwNRGVwbG95ZXIgVGVzdDAeFw0yNjEy
MTQyMzAyMDBaFw00NjEyMDkyMzAyMDBaMDMxGTAXBgNVBAMMEGFwaS5leGFtcGxl
LnRlc3QxFjAUBgNVBAoMDURlcGxveWVyIFRlc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAAQMpbmkgMOvB1kxFNAd6tm29JIvXW8G+4swBf7J3LR1/g4ErAkkd8vC
3sPlVE7y/PE3GpHkrEJawPsrVExLR/5Lo0MwQTA/BgNVHREEODA2ghBhcGkuZXhh
bXBsZS50ZXN0gg4qLmV4YW1wbGUudGVzdIISVVBQRVIuRXhhbXBsZS5URVNUMAkG
ByqGSM49BAEDRwAwRAIgNkr5l3/6aKIfZYpl2IXHFtqGVttrvzf1nb33jtz0TM4C
IC3Bc7V9ZLUnylXlQ+/Ic9WGAL3tWeA9b6ZOUcbyDO3f
-----END CERTIFICATE-----`

const LEAF_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIDIhFPH3zPdmnoHpr85FAZw6N32MKuGSmJArj08GfLENoAoGCCqGSM49
AwEHoUQDQgAEDKW5pIDDrwdZMRTQHerZtvSSL11vBvuLMAX+ydy0df4OBKwJJHfL
wt7D5VRO8vzxNxqR5KxCWsD7K1RMS0f+Sw==
-----END EC PRIVATE KEY-----`

const OTHER_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIOKGuT4KSpdFNs0b0cHqTSW8YTlJHUSMzwvE63eSEjaeoAoGCCqGSM49
AwEHoUQDQgAEr+X4AozL7idno4zgxDgVPG/MSSajtYKCrGhX/trPVBNP/YEfqRnS
VdBr0p1WvJ4iCZc1GXFiSs6TBLbcahR0JQ==
-----END EC PRIVATE KEY-----`

const now = new Date('2026-12-20T00:00:00.000Z')

const baseUpload = {
    host: 'api.example.test',
    certificateChainPem: LEAF_CERT,
    privateKeyPem: LEAF_KEY,
}

describe('prepareUpload', () => {
    it('normalizes the host and returns the parsed certificate metadata', () => {
        const prepared = prepareUpload(
            { ...baseUpload, host: ' API.Example.TEST. ' },
            now
        )

        expect(prepared.host).toBe('api.example.test')
        expect(prepared.domains).toEqual([
            'api.example.test',
            '*.example.test',
            'upper.example.test',
        ])
        expect(prepared.assignHostname).toBeNull()
        expect(prepared.parsed.fingerprintSha256).toMatch(/^[0-9a-f]{64}$/)
    })

    it('normalizes and coverage-checks an optional assignment hostname', () => {
        const prepared = prepareUpload(
            { ...baseUpload, assignHostname: ' WWW.Example.TEST. ' },
            now
        )
        expect(prepared.assignHostname).toBe('www.example.test')

        expect(() =>
            prepareUpload(
                { ...baseUpload, assignHostname: 'www.other.test' },
                now
            )
        ).toThrow(TlsCertificateInvalid)
    })

    it('rejects a mismatched private key, an uncovered host and an expired certificate', () => {
        expect(() =>
            prepareUpload({ ...baseUpload, privateKeyPem: OTHER_KEY }, now)
        ).toThrow(TlsCertificateInvalid)

        expect(() =>
            prepareUpload({ ...baseUpload, host: 'not-covered.test' }, now)
        ).toThrow(TlsCertificateInvalid)

        expect(() =>
            prepareUpload(baseUpload, new Date('2050-01-01T00:00:00.000Z'))
        ).toThrow(/expired/i)
    })

    it('normalizes ACME domains and ensures the host is included', () => {
        const prepared = prepareUpload(
            {
                ...baseUpload,
                source: 'acme',
                domains: ['*.Example.TEST'],
            },
            now
        )
        expect(prepared.domains).toEqual(['*.example.test', 'api.example.test'])
    })
})

describe('assertCertificateAssignable', () => {
    const active = {
        status: 'active',
        domains: ['api.example.test', '*.example.test'],
    }

    it('returns the normalized hostname when the active certificate covers it', () => {
        expect(assertCertificateAssignable(active, ' WWW.Example.TEST. ')).toBe(
            'www.example.test'
        )
    })

    it('refuses a non-active certificate with a conflict', () => {
        expect(() =>
            assertCertificateAssignable(
                { ...active, status: 'superseded' },
                'api.example.test'
            )
        ).toThrow(TlsCertificateConflict)
    })

    it('refuses an uncovered or malformed hostname as invalid', () => {
        expect(() =>
            assertCertificateAssignable(active, 'www.other.test')
        ).toThrow(TlsCertificateInvalid)
        expect(() =>
            assertCertificateAssignable(active, 'https://api.example.test')
        ).toThrow(TlsCertificateInvalid)
    })
})

describe('view mapping', () => {
    const notBefore = new Date('2026-12-14T23:02:00.000Z')
    const notAfter = new Date('2046-12-09T23:02:00.000Z')
    const createdAt = new Date('2026-12-15T10:00:00.000Z')

    it('maps a certificate row to ISO-string views without private key material', () => {
        const view = toTlsCertificateView({
            id: 'cert-1',
            host: 'api.example.test',
            domains: ['api.example.test'],
            version: 2,
            source: 'uploaded',
            status: 'active',
            fingerprintSha256: 'abc',
            serialNumber: '01',
            issuer: null,
            subject: 'CN=api.example.test',
            notBefore,
            notAfter,
            supersedesId: 'cert-0',
            revokedAt: null,
            revokedReason: null,
            createdAt,
        })

        expect(view).toEqual({
            id: 'cert-1',
            host: 'api.example.test',
            domains: ['api.example.test'],
            version: 2,
            source: 'uploaded',
            status: 'active',
            fingerprintSha256: 'abc',
            serialNumber: '01',
            issuer: null,
            subject: 'CN=api.example.test',
            notBefore: '2026-12-14T23:02:00.000Z',
            notAfter: '2046-12-09T23:02:00.000Z',
            supersedesId: 'cert-0',
            revokedAt: null,
            revokedReason: null,
            createdAt: '2026-12-15T10:00:00.000Z',
        })
    })

    it('maps an assignment row with the certificate version', () => {
        const view = toTlsCertificateAssignmentView(
            {
                id: 'asg-1',
                hostname: 'www.example.test',
                projectDomainId: null,
                certificateId: 'cert-1',
                assignedBy: 'u1',
                assignedAt: createdAt,
            },
            2
        )

        expect(view).toEqual({
            id: 'asg-1',
            hostname: 'www.example.test',
            projectDomainId: null,
            certificateId: 'cert-1',
            version: 2,
            assignedBy: 'u1',
            assignedAt: '2026-12-15T10:00:00.000Z',
        })
    })
})
