import { X509Certificate } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { TlsCertificateInvalid } from '../errors/tls-certificate-errors'

import {
    certificateCoversHost,
    certificateMatchesPrivateKey,
    normalizeCertificateHost,
    parseCertificateChain,
} from './certificate-pem'

/*
 * Test-only certificate fixtures generated once with OpenSSL (EC P-256):
 *   CA:       CN=Deployer Test CA/O=Deployer Test
 *   Leaf:     CN=api.example.test, SAN api.example.test + *.example.test + UPPER.Example.TEST
 *   CN-only:  CN=cn-only.example.test, no SAN
 * Valid 2026-12-14 .. 2046-12-09.
 */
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

const CN_ONLY_CERT = `-----BEGIN CERTIFICATE-----
MIIBXjCCAQQCCQCExw3wmDJTmjAKBggqhkjOPQQDAjA3MR0wGwYDVQQDDBRjbi1v
bmx5LmV4YW1wbGUudGVzdDEWMBQGA1UECgwNRGVwbG95ZXIgVGVzdDAeFw0yNjEy
MTQyMzAyMDBaFw00NjEyMDkyMzAyMDBaMDcxHTAbBgNVBAMMFGNuLW9ubHkuZXhh
bXBsZS50ZXN0MRYwFAYDVQQKDA1EZXBsb3llciBUZXN0MFkwEwYHKoZIzj0CAQYI
KoZIzj0DAQcDQgAEWS6GQrceo4HEaj7K0A5EePwrz95w1gstjlG5vxZIfD1nc53F
GSOux/tvBvBMrh+z0LTUstzyyn+u5xy7nu68ZTAKBggqhkjOPQQDAgNIADBFAiEA
ugtspPPoGX7cDTfepFHH90BIAdDIjoY8mngMUXF2UrUCIEX06k7nRrSk0qiNMScY
LCojv7xFFOuY0OlMJnNzbMsV
-----END CERTIFICATE-----`

describe('normalizeCertificateHost', () => {
    it('lowercases, trims and strips one trailing dot', () => {
        expect(normalizeCertificateHost('  API.Example.TEST. ')).toBe(
            'api.example.test'
        )
    })

    it('accepts a leading wildcard', () => {
        expect(normalizeCertificateHost('*.Example.TEST')).toBe(
            '*.example.test'
        )
    })

    it.each([
        ['https://example.com'],
        ['example.com/path'],
        ['exa mple.com'],
        [''],
        ['*.'],
        ['*.*.example.com'],
        ['bad_label.example.com'],
        ['-bad.example.com'],
        ['example..com'],
        [`${'a'.repeat(250)}.com`],
    ])('rejects %s', (host) => {
        expect(() => normalizeCertificateHost(host)).toThrow(
            TlsCertificateInvalid
        )
    })
})

describe('parseCertificateChain', () => {
    it('reads leaf metadata, SAN domains and the normalized fingerprint from a chain', () => {
        const parsed = parseCertificateChain(`${LEAF_CERT}\n${CA_CERT}`)

        expect(parsed.fingerprintSha256).toBe(
            '6c9734a2f98afc41916254beebe92a330b6503abc76a58bc871f31f69a758691'
        )
        expect(parsed.fingerprintSha256).toMatch(/^[0-9a-f]{64}$/)
        expect(parsed.serialNumber).toMatch(/^[0-9A-F]+$/i)
        expect(parsed.issuer).toContain('Deployer Test CA')
        expect(parsed.subject).toContain('api.example.test')
        expect(parsed.notBefore).toBeInstanceOf(Date)
        expect(parsed.notAfter.getTime()).toBeGreaterThan(
            parsed.notBefore.getTime()
        )
        expect(parsed.domains).toEqual([
            'api.example.test',
            '*.example.test',
            'upper.example.test',
        ])
        expect(parsed.leafCertificate).toBeInstanceOf(X509Certificate)
    })

    it('falls back to a valid subject common name when there is no SAN', () => {
        const parsed = parseCertificateChain(CN_ONLY_CERT)
        expect(parsed.domains).toEqual(['cn-only.example.test'])
    })

    it('rejects missing, non-certificate or malformed PEM', () => {
        expect(() => parseCertificateChain('')).toThrow(TlsCertificateInvalid)
        expect(() => parseCertificateChain('not a certificate')).toThrow(
            TlsCertificateInvalid
        )
        expect(() => parseCertificateChain(LEAF_KEY)).toThrow(
            TlsCertificateInvalid
        )
        expect(() =>
            parseCertificateChain(
                '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'
            )
        ).toThrow(TlsCertificateInvalid)
        expect(() => parseCertificateChain(`${LEAF_CERT}\ngarbage`)).toThrow(
            TlsCertificateInvalid
        )
    })
})

describe('certificateCoversHost', () => {
    const domains = ['api.example.test', '*.example.test']

    it('matches exact hosts case-insensitively and ignores a trailing dot', () => {
        expect(certificateCoversHost(domains, 'API.EXAMPLE.TEST')).toBe(true)
        expect(certificateCoversHost(domains, 'api.example.test.')).toBe(true)
    })

    it('matches exactly one label below a wildcard', () => {
        expect(
            certificateCoversHost(['*.example.test'], 'www.example.test')
        ).toBe(true)
        expect(certificateCoversHost(['*.example.test'], 'example.test')).toBe(
            false
        )
        expect(
            certificateCoversHost(['*.example.test'], 'a.b.example.test')
        ).toBe(false)
        expect(
            certificateCoversHost(['*.example.test'], 'notexample.test')
        ).toBe(false)
        expect(
            certificateCoversHost(['*.example.test'], '*.example.test')
        ).toBe(true)
    })
})

describe('certificateMatchesPrivateKey', () => {
    const { leafCertificate } = parseCertificateChain(LEAF_CERT)

    it('accepts the paired key', () => {
        expect(certificateMatchesPrivateKey(leafCertificate, LEAF_KEY)).toBe(
            true
        )
    })

    it('rejects another key and unparseable key material', () => {
        expect(certificateMatchesPrivateKey(leafCertificate, OTHER_KEY)).toBe(
            false
        )
        expect(certificateMatchesPrivateKey(leafCertificate, 'not a key')).toBe(
            false
        )
    })
})
