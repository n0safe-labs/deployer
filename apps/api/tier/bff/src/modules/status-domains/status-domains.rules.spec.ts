import { describe, expect, it } from 'vitest'

import {
    challengeValueMatches,
    deriveStatusDomainTlsView,
    normalizeStatusDomainHostname,
    parseStatusDomainCertificatePem,
    statusDomainChallengeName,
    statusDomainChallengeToken,
    statusDomainNextRenewalAt,
    validateStatusDomainCertificateMetadata,
} from './status-domains.rules'

const NOW = new Date('2026-12-16T12:00:00.000Z')

// Test-only public certificate fixtures copied from the shared certificate-pem spec.
// Leaf CN=api.example.test, SAN api.example.test + *.example.test + UPPER.Example.TEST.
// Valid 2026-12-14 .. 2046-12-09.
const CA_CERT = `-----BEGIN CERTIFICATE-----
MIIBVTCB/AIJALMs9Qwz6kaqMAoGCCqGSM49BAMCMDMxGTAXBgNVBAMMEERlcGxv
eWVyIFRlc3QgQ0ExFjAUBgNVBAoMDURlcGxveWVyIFRlc3QwHhcNMjYxMjE0MjMw
MjAwWhcNNDYxMjA5MjMwMjAwWjAzMRkwFwYDVQQDDBBEZXBsb3llciBUZXN0IENB
MRYwFAYDVQQKDA1EZXBsb3llciBUZXN0MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcD
QgAE5HefYVlxUDus8vfOnsgcvH+DiQ9gAy3U+DcmmcE5BAqN1JaDdJ/fCBlH/+27
bD5KhijluUCUJg63Yp1duhI0CTAKBggqhkjOPQQDAgNIADBFAiBwX7UNJ++6SZP5
9o5VzG17CLTcgfegCRYK8+ICTRVKaAIhAPChkOeivZ1YxDAoqjJJ9666+cZvsJ/+
aIIAywre/zWH
-----END CERTIFICATE-----`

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

const PRIVATE_KEY_BLOCK = `-----BEGIN PRIVATE KEY-----
MIIBVQIBADANBgkqhkiG9w0BAQEFAASCAT8wggE7AgEAAkEA000000000000000
-----END PRIVATE KEY-----`

describe('status domain hostname normalization', () => {
    it('trims, lowercases, strips one trailing dot and converts IDN to punycode', () => {
        expect(
            normalizeStatusDomainHostname('  STATUS.Example.TEST.  ')
        ).toEqual({ ok: true, hostname: 'status.example.test' })
        expect(normalizeStatusDomainHostname('bücher.example')).toEqual({
            ok: true,
            hostname: 'xn--bcher-kva.example',
        })
    })

    it.each([
        ['https://status.example.test'],
        ['status.example.test/path'],
        ['status.example.test:443'],
        ['user@status.example.test'],
        ['status.example.test?x=1'],
        ['status.example.test#frag'],
        ['status example.test'],
        ['localhost'],
        ['status'],
        ['127.0.0.1'],
        ['[::1]'],
        ['*.example.test'],
        ['bad_label.example.test'],
        ['-bad.example.test'],
        ['bad-.example.test'],
        ['example..test'],
        ['example.test..'],
        [''],
        [`${'a'.repeat(64)}.example.test`],
        [`${'a.'.repeat(128)}test`],
    ])('rejects %s', (input) => {
        expect(normalizeStatusDomainHostname(input).ok).toBe(false)
    })

    it('builds bounded challenge names/tokens and compares records canonically', () => {
        const name = statusDomainChallengeName('status.example.test')
        expect(name).toBe('_deployer-verify.status.example.test')
        const txt = statusDomainChallengeToken('txt', 'abc123')
        const cname = statusDomainChallengeToken('cname', 'abc123')
        expect(txt).toBe('deployer-status-verify=abc123')
        expect(cname).toBe('abc123.status-verify.deployer.invalid')
        expect(challengeValueMatches('txt', txt, ` ${txt} `)).toBe(true)
        expect(challengeValueMatches('txt', txt, 'other')).toBe(false)
        expect(
            challengeValueMatches(
                'cname',
                cname,
                `ABC123.Status-Verify.Deployer.Invalid.`
            )
        ).toBe(true)
    })
})

describe('status domain certificate validation', () => {
    const base = {
        subject: 'CN=status.example.test',
        issuer: 'CN=Example CA',
        serial: 'ABC123',
        fingerprintSha256: 'a'.repeat(64),
        notBefore: '2026-12-01T00:00:00.000Z',
        notAfter: '2027-12-01T00:00:00.000Z',
        sans: ['status.example.test'],
    }

    it('accepts matching metadata and rejects expired/mismatched/bad fields', () => {
        const valid = validateStatusDomainCertificateMetadata(
            base,
            'status.example.test',
            NOW
        )
        expect(valid.ok).toBe(true)
        if (valid.ok) {
            expect(valid.metadata.fingerprintSha256).toBe('a'.repeat(64))
            expect(valid.metadata.sans).toEqual(['status.example.test'])
        }

        const expired = validateStatusDomainCertificateMetadata(
            {
                ...base,
                notBefore: '2026-11-01T00:00:00.000Z',
                notAfter: '2026-12-01T00:00:00.000Z',
            },
            'status.example.test',
            NOW
        )
        expect(expired).toMatchObject({
            ok: false,
            code: 'certificate_expired',
        })

        const mismatch = validateStatusDomainCertificateMetadata(
            { ...base, sans: ['other.example.test'] },
            'status.example.test',
            NOW
        )
        expect(mismatch).toMatchObject({
            ok: false,
            code: 'certificate_hostname_mismatch',
        })

        const future = validateStatusDomainCertificateMetadata(
            { ...base, notBefore: '2027-01-01T00:00:00.000Z' },
            'status.example.test',
            NOW
        )
        expect(future).toMatchObject({
            ok: false,
            code: 'certificate_not_yet_valid',
        })

        expect(
            validateStatusDomainCertificateMetadata(
                { ...base, fingerprintSha256: 'abc' },
                'status.example.test',
                NOW
            )
        ).toMatchObject({ ok: false, code: 'certificate_invalid' })
        expect(
            validateStatusDomainCertificateMetadata(
                { ...base, sans: [] },
                'status.example.test',
                NOW
            )
        ).toMatchObject({ ok: false, code: 'certificate_invalid' })
    })

    it('parses a public PEM chain to metadata and rejects private keys/mismatch/expiry', () => {
        const parsed = parseStatusDomainCertificatePem(
            `${LEAF_CERT}\n${CA_CERT}`,
            'api.example.test',
            NOW
        )
        expect(parsed.ok).toBe(true)
        if (parsed.ok) {
            expect(parsed.metadata.fingerprintSha256).toBe(
                '6c9734a2f98afc41916254beebe92a330b6503abc76a58bc871f31f69a758691'
            )
            expect(parsed.metadata.subject).toContain('api.example.test')
            expect(parsed.metadata.issuer).toContain('Deployer Test CA')
            expect(parsed.metadata.sans).toEqual([
                'api.example.test',
                '*.example.test',
                'upper.example.test',
            ])
        }

        expect(
            parseStatusDomainCertificatePem(
                `${LEAF_CERT}\n${PRIVATE_KEY_BLOCK}`,
                'api.example.test',
                NOW
            )
        ).toMatchObject({ ok: false, code: 'private_key_rejected' })
        expect(
            parseStatusDomainCertificatePem(LEAF_CERT, 'elsewhere.test', NOW)
        ).toMatchObject({ ok: false, code: 'certificate_hostname_mismatch' })
        expect(
            parseStatusDomainCertificatePem(
                LEAF_CERT,
                'api.example.test',
                new Date('2046-12-10T00:00:00.000Z')
            )
        ).toMatchObject({ ok: false, code: 'certificate_expired' })
        expect(
            parseStatusDomainCertificatePem(
                'not a certificate',
                'api.example.test',
                NOW
            )
        ).toMatchObject({ ok: false, code: 'certificate_invalid' })
    })

    it('derives valid/expiring/expired TLS view and renewal window', () => {
        expect(
            statusDomainNextRenewalAt(
                new Date('2027-01-01T00:00:00.000Z')
            ).toISOString()
        ).toBe('2026-12-02T00:00:00.000Z')
        const notAfter = new Date('2027-03-01T00:00:00.000Z')
        expect(
            deriveStatusDomainTlsView({
                storedStatus: 'issued',
                notAfter,
                now: new Date('2026-12-16T00:00:00.000Z'),
            })
        ).toEqual({ tlsStatus: 'issued', renewalStatus: 'valid' })
        expect(
            deriveStatusDomainTlsView({
                storedStatus: 'issued',
                notAfter,
                now: new Date('2027-02-15T00:00:00.000Z'),
            })
        ).toEqual({ tlsStatus: 'expiring', renewalStatus: 'expiring' })
        expect(
            deriveStatusDomainTlsView({
                storedStatus: 'issued',
                notAfter,
                now: new Date('2027-03-02T00:00:00.000Z'),
            })
        ).toEqual({ tlsStatus: 'expired', renewalStatus: 'expired' })
        expect(
            deriveStatusDomainTlsView({
                storedStatus: 'not_requested',
                notAfter: null,
                now: NOW,
            })
        ).toEqual({
            tlsStatus: 'not_requested',
            renewalStatus: 'not_applicable',
        })
    })
})
