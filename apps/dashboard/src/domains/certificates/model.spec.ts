import { describe, expect, it } from 'vitest'

import {
    buildReachability,
    coversHostname,
    daysLeft,
    daysLeftLabel,
    dnsDetected,
    effectiveStatus,
    expiryTone,
    filterCertificates,
    hstsHeader,
    isEmail,
    lifetimePercent,
    parseCertificateValidity,
    parseHostname,
    parsePemBlocks,
    sortByExpiry,
    tlsProblem,
    validateCertificatePem,
    validatePrivateKeyPem,
    wrapPem,
    DEFAULT_TLS,
    DAY_MS,
} from './model'

const NOW = Date.parse('2026-06-01T00:00:00Z')
const inDays = (days: number) => new Date(NOW + days * DAY_MS).toISOString()

function tlv(tag: number, content: number[]): number[] {
    return [tag, content.length, ...content]
}

function ascii(text: string): number[] {
    return [...text].map((char) => char.charCodeAt(0))
}

/** A structurally valid X.509 skeleton: enough for the reader to reach the validity dates. */
function fakeCertificateBody(notBefore: string, notAfter: string): string {
    const validity = tlv(0x30, [...tlv(0x17, ascii(notBefore)), ...tlv(0x17, ascii(notAfter))])
    const tbs = tlv(0x30, [
        ...tlv(0xa0, tlv(0x02, [2])),
        ...tlv(0x02, [1]),
        ...tlv(0x30, []),
        ...tlv(0x30, []),
        ...validity,
        ...tlv(0x30, []),
    ])
    const certificate = tlv(0x30, [...tbs, ...tlv(0x30, []), ...tlv(0x03, [0])])
    return btoa(String.fromCharCode(...certificate))
}

const BODY = fakeCertificateBody('260101000000Z', '270101000000Z')
const CERT_PEM = wrapPem('CERTIFICATE', BODY)
const KEY_PEM = wrapPem('PRIVATE KEY', btoa('0123456789abcdef0123456789abcdef'))

describe('days and tone', () => {
    it('counts whole days and goes negative once expired', () => {
        expect(daysLeft(inDays(10.5), NOW)).toBe(10)
        expect(daysLeft(inDays(0.4), NOW)).toBe(0)
        expect(daysLeft(inDays(-0.5), NOW)).toBe(-1)
        expect(daysLeft(null, NOW)).toBeNull()
        expect(daysLeft('not a date', NOW)).toBeNull()
    })

    it('words the days left', () => {
        expect(daysLeftLabel(null)).toBe('Not issued')
        expect(daysLeftLabel(1)).toBe('1 day left')
        expect(daysLeftLabel(30)).toBe('30 days left')
        expect(daysLeftLabel(0)).toBe('Expires today')
        expect(daysLeftLabel(-3)).toBe('Expired 3 days ago')
    })

    it('is a fault under 14 days and live from 14', () => {
        expect(expiryTone(13)).toBe('fault')
        expect(expiryTone(14)).toBe('live')
        expect(expiryTone(-1)).toBe('fault')
        expect(expiryTone(null)).toBe('idle')
    })

    it('measures the lifetime still ahead', () => {
        expect(lifetimePercent(inDays(-45), inDays(45), NOW)).toBe(50)
        expect(lifetimePercent(inDays(-10), inDays(-1), NOW)).toBe(0)
        expect(lifetimePercent(null, inDays(5), NOW)).toBe(0)
    })

    it('treats an issued certificate past its date as expired', () => {
        expect(effectiveStatus({ status: 'issued', validUntil: inDays(-1) }, NOW)).toBe('expired')
        expect(effectiveStatus({ status: 'issued', validUntil: inDays(20) }, NOW)).toBe('issued')
        expect(effectiveStatus({ status: 'renewing', validUntil: inDays(-1) }, NOW)).toBe('renewing')
    })
})

describe('inventory', () => {
    const rows = [
        { id: 'a', status: 'issued' as const, validUntil: inDays(60) },
        { id: 'b', status: 'issued' as const, validUntil: inDays(5) },
        { id: 'c', status: 'failed' as const, validUntil: null },
        { id: 'd', status: 'pending' as const, validUntil: null },
        { id: 'e', status: 'issued' as const, validUntil: inDays(-2) },
    ]

    it('filters expiring (expired included) and failed', () => {
        expect(filterCertificates(rows, 'expiring', NOW).map((row) => row.id)).toEqual(['b', 'e'])
        expect(filterCertificates(rows, 'failed', NOW).map((row) => row.id)).toEqual(['c'])
        expect(filterCertificates(rows, 'all', NOW)).toHaveLength(5)
    })

    it('sorts by expiry with undated rows last in both directions', () => {
        expect(sortByExpiry(rows, 'asc').map((row) => row.id)).toEqual(['e', 'b', 'a', 'c', 'd'])
        expect(sortByExpiry(rows, 'desc').map((row) => row.id)).toEqual(['a', 'b', 'e', 'c', 'd'])
    })

    it('matches a wildcard for one label only', () => {
        const covers = ['example.com', '*.example.com']
        expect(coversHostname(covers, 'example.com')).toBe(true)
        expect(coversHostname(covers, 'api.example.com')).toBe(true)
        expect(coversHostname(covers, 'a.b.example.com')).toBe(false)
        expect(coversHostname(covers, 'other.com')).toBe(false)
    })
})

describe('PEM', () => {
    it('splits blocks and wraps to 64 columns', () => {
        const text = `${CERT_PEM}\n${CERT_PEM}`
        expect(parsePemBlocks(text)).toHaveLength(2)
        const wrapped = wrapPem('CERTIFICATE', 'A'.repeat(130))
        expect(wrapped.split('\n').map((line) => line.length)).toEqual([27, 64, 64, 2, 25])
    })

    it('reads the validity dates of a certificate', () => {
        expect(parseCertificateValidity(BODY)).toEqual({
            validFrom: '2026-01-01T00:00:00.000Z',
            validUntil: '2027-01-01T00:00:00.000Z',
        })
        expect(parseCertificateValidity(btoa('not a certificate'))).toBeNull()
        expect(parseCertificateValidity('%%%')).toBeNull()
    })

    it('accepts a certificate and reports its expiry', () => {
        const check = validateCertificatePem(`${CERT_PEM}\n${CERT_PEM}`)
        expect(check.ok).toBe(true)
        expect(check.count).toBe(2)
        expect(check.validity?.validUntil).toBe('2027-01-01T00:00:00.000Z')
    })

    it('accepts a certificate whose dates cannot be read, without an expiry', () => {
        const check = validateCertificatePem(wrapPem('CERTIFICATE', btoa('0123456789abcdef')))
        expect(check.ok).toBe(true)
        expect(check.validity).toBeNull()
    })

    it('says what is wrong with a bad certificate', () => {
        expect(validateCertificatePem('').error).toMatch(/Paste the certificate/)
        expect(validateCertificatePem('hello').error).toMatch(/BEGIN CERTIFICATE/)
        expect(validateCertificatePem(KEY_PEM).error).toMatch(/private key/)
        expect(validateCertificatePem(`${CERT_PEM}\n-----BEGIN CERTIFICATE-----\nAAAA`).error).toMatch(/END line/)
        expect(validateCertificatePem(wrapPem('CERTIFICATE', 'not base64!!')).error).toMatch(/base64/)
    })

    it('validates a private key and detects a passphrase', () => {
        expect(validatePrivateKeyPem(KEY_PEM)).toEqual({ ok: true, encrypted: false })
        const encrypted = wrapPem('ENCRYPTED PRIVATE KEY', btoa('0123456789abcdef'))
        expect(validatePrivateKeyPem(encrypted).encrypted).toBe(true)
        const legacy = `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABCDEF\n\n${btoa('0123456789abcdef')}\n-----END RSA PRIVATE KEY-----`
        const legacyCheck = validatePrivateKeyPem(legacy)
        expect(legacyCheck.ok).toBe(true)
        expect(legacyCheck.encrypted).toBe(true)
    })

    it('rejects a certificate in the key field and an empty key', () => {
        expect(validatePrivateKeyPem(CERT_PEM).error).toMatch(/This is a certificate/)
        expect(validatePrivateKeyPem('').ok).toBe(false)
        expect(validatePrivateKeyPem('abc').error).toMatch(/PRIVATE KEY/)
    })
})

describe('TLS settings', () => {
    it('writes the HSTS header', () => {
        expect(hstsHeader({ ...DEFAULT_TLS, hsts: true, hstsMaxAge: 31_536_000, hstsIncludeSubdomains: true, hstsPreload: true })).toBe(
            'max-age=31536000; includeSubDomains; preload'
        )
        expect(hstsHeader({ ...DEFAULT_TLS, hstsMaxAge: 86_400 })).toBe('max-age=86400')
    })

    it('blocks the combinations browsers would reject', () => {
        expect(tlsProblem(DEFAULT_TLS)).toBeNull()
        expect(tlsProblem({ ...DEFAULT_TLS, hsts: true, redirectHttps: false })).toMatch(/redirect/)
        expect(tlsProblem({ ...DEFAULT_TLS, hsts: true, hstsPreload: true })).toMatch(/includeSubDomains/)
        expect(tlsProblem({ ...DEFAULT_TLS, hsts: true, hstsPreload: true, hstsIncludeSubdomains: true })).toMatch(/1 year/)
        expect(
            tlsProblem({ ...DEFAULT_TLS, hsts: true, hstsPreload: true, hstsIncludeSubdomains: true, hstsMaxAge: 63_072_000 })
        ).toBeNull()
    })

    it('checks an email', () => {
        expect(isEmail('ops@example.com')).toBe(true)
        expect(isEmail('ops@example')).toBe(false)
        expect(isEmail('')).toBe(false)
    })
})

describe('hostnames and reachability', () => {
    it('accepts what people paste', () => {
        expect(parseHostname(' HTTPS://App.Example.com:8443/path?x=1 ')).toEqual({ ok: true, hostname: 'app.example.com' })
        expect(parseHostname('example.com.')).toEqual({ ok: true, hostname: 'example.com' })
        expect(parseHostname('').ok).toBe(false)
        expect(parseHostname('localhost').ok).toBe(false)
    })

    it('says whether the DNS change showed up', () => {
        expect(dnsDetected({ outcome: 'checked', resolvedIps: ['203.0.113.10'], dnsMatch: true, detail: null })).toBe('detected')
        expect(dnsDetected({ outcome: 'checked', resolvedIps: ['203.0.113.10'], dnsMatch: null, detail: null })).toBe('detected')
        expect(dnsDetected({ outcome: 'checked', resolvedIps: ['198.51.100.1'], dnsMatch: false, detail: null })).toBe('waiting')
        expect(dnsDetected({ outcome: 'checked', resolvedIps: [], dnsMatch: null, detail: null })).toBe('waiting')
        expect(dnsDetected({ outcome: 'notChecked', resolvedIps: [], dnsMatch: null, detail: 'x' })).toBe('unknown')
    })

    const preview = { port443: true, redirect: true }

    it('has nothing checked before a run', () => {
        const rows = buildReachability({ check: null, nodeIp: null, lane: null, certificate: null, preview })
        expect(rows.every((row) => row.state === 'notChecked')).toBe(true)
        expect(rows.filter((row) => row.source === 'live').map((row) => row.id)).toEqual(['dns', 'node', 'lane'])
    })

    it('passes DNS and node when the name points at this node', () => {
        const rows = buildReachability({
            check: { outcome: 'checked', resolvedIps: ['203.0.113.10'], dnsMatch: true, detail: null },
            nodeIp: '203.0.113.10',
            lane: { outcome: 'reachable', statusCode: 200, detail: null },
            certificate: { status: 'issued', daysLeft: 40 },
            preview,
        })
        expect(rows.map((row) => row.state)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass', 'pass'])
    })

    it('fails the node row with both addresses in the detail', () => {
        const rows = buildReachability({
            check: { outcome: 'checked', resolvedIps: ['198.51.100.1'], dnsMatch: false, detail: null },
            nodeIp: '203.0.113.10',
            lane: null,
            certificate: null,
            preview,
        })
        const node = rows.find((row) => row.id === 'node')
        expect(node?.state).toBe('fail')
        expect(node?.detail).toContain('198.51.100.1')
        expect(node?.detail).toContain('203.0.113.10')
    })

    it('reports a check that did not run as not checked, never as failed', () => {
        const rows = buildReachability({
            check: { outcome: 'notChecked', resolvedIps: [], dnsMatch: null, detail: 'The resolver timed out.' },
            nodeIp: null,
            lane: { outcome: 'notChecked', statusCode: null, detail: 'No public URL.' },
            certificate: null,
            preview,
        })
        expect(rows.find((row) => row.id === 'dns')?.state).toBe('notChecked')
        expect(rows.find((row) => row.id === 'lane')?.state).toBe('notChecked')
    })

    it('fails the certificate row for an expired or failed certificate', () => {
        const base = { check: { outcome: 'checked' as const, resolvedIps: ['203.0.113.10'], dnsMatch: true, detail: null }, nodeIp: '203.0.113.10', lane: null, preview }
        expect(buildReachability({ ...base, certificate: { status: 'issued', daysLeft: -2 } }).find((row) => row.id === 'certificate')?.state).toBe('fail')
        expect(buildReachability({ ...base, certificate: { status: 'failed', daysLeft: null } }).find((row) => row.id === 'certificate')?.state).toBe('fail')
    })
})
