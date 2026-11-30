/**
 * Certificates: the pure parts.
 *
 * Nothing here touches React, the network or the clock (every function that needs "now" takes it),
 * so the rules (when a certificate is in danger, what a PEM must look like, what a check proves)
 * are tested in `model.spec.ts` and shared by every panel.
 */

import type { Tone } from '@deployer/ui/dashboard'

// ─── Types ────────────────────────────────────────────────────────────────

export type CertStatus = 'issued' | 'pending' | 'renewing' | 'failed' | 'expired'
export type CertIssuer = 'letsencrypt' | 'cloudflare' | 'custom'
export type CertChallenge = 'http-01' | 'dns-01' | 'tls-alpn-01'
export type RenewStep = 'requesting' | 'validating' | 'installing'
export type Ownership = 'pending' | 'verified' | 'failed'

/** One domain of a project, as the projects contract reports it. */
export interface DomainRef {
    id: string
    projectId: string
    projectName: string
    domain: string
    verification: Ownership
}

/** The certificate of one domain. Keyed by the domain's id: a domain has at most one. */
export interface CertificateRow {
    id: string
    projectId: string
    projectName: string
    domain: string
    ownership: Ownership
    issuer: CertIssuer
    status: CertStatus
    /** Why issuance failed; null unless `status` is `failed`. */
    failureReason: string | null
    /** The names the certificate answers for. */
    covers: string[]
    validFrom: string | null
    validUntil: string | null
    autoRenew: boolean
    /** Null for a custom certificate: nobody validated it here. */
    challenge: CertChallenge | null
    lastRenewalAt: string | null
    /** Why the last renewal attempt failed; null when it worked or never ran. */
    lastRenewalError: string | null
    /** The step a renewal is on now; null when none runs. */
    renewal: RenewStep | null
    /** The chain as PEM text, leaf first. */
    chain: string
}

export const ISSUER_LABEL: Record<CertIssuer, string> = {
    letsencrypt: 'Let’s Encrypt',
    cloudflare: 'Cloudflare',
    custom: 'Custom certificate',
}

export const CHALLENGE_LABEL: Record<CertChallenge, string> = {
    'http-01': 'HTTP-01',
    'dns-01': 'DNS-01',
    'tls-alpn-01': 'TLS-ALPN-01',
}

export const CHALLENGE_HINT: Record<CertChallenge, string> = {
    'http-01': 'The CA fetches a token over port 80. Needs the name to point at this node. No wildcard.',
    'dns-01': 'The CA reads a TXT record. Works behind a firewall and is the only way to get a wildcard.',
    'tls-alpn-01': 'The CA validates over port 443 with a special handshake. Needs the name to point at this node.',
}

export const RENEW_STEPS: readonly { id: RenewStep; label: string; percent: number }[] = [
    { id: 'requesting', label: 'Requesting', percent: 20 },
    { id: 'validating', label: 'Validating', percent: 60 },
    { id: 'installing', label: 'Installing', percent: 90 },
]

export function renewPercent(step: RenewStep | null): number {
    return RENEW_STEPS.find((entry) => entry.id === step)?.percent ?? 0
}

// ─── Days and tone ────────────────────────────────────────────────────────

export const DAY_MS = 86_400_000
/** Under this many days left a certificate is in danger and the page says so. */
export const EXPIRY_WARNING_DAYS = 14

function stamp(value: string | null): number | null {
    if (value === null) return null
    const time = Date.parse(value)
    return Number.isNaN(time) ? null : time
}

/**
 * Whole days until `validUntil`: 0 means "less than a day left", negative means expired.
 * Null when there is no (readable) date.
 */
export function daysLeft(validUntil: string | null, now: number): number | null {
    const until = stamp(validUntil)
    if (until === null) return null
    return Math.floor((until - now) / DAY_MS)
}

export function daysLeftLabel(days: number | null): string {
    if (days === null) return 'Not issued'
    if (days < 0) return `Expired ${String(-days)} ${-days === 1 ? 'day' : 'days'} ago`
    if (days === 0) return 'Expires today'
    return `${String(days)} ${days === 1 ? 'day' : 'days'} left`
}

/** Fault under 14 days (or expired), live otherwise, idle when there is nothing to count. */
export function expiryTone(days: number | null): Tone {
    if (days === null) return 'idle'
    return days < EXPIRY_WARNING_DAYS ? 'fault' : 'live'
}

/** The share of the certificate's lifetime still ahead, 0 to 100. Zero when the dates are unreadable. */
export function lifetimePercent(
    validFrom: string | null,
    validUntil: string | null,
    now: number
): number {
    const from = stamp(validFrom)
    const until = stamp(validUntil)
    if (from === null || until === null || until <= from) return 0
    return Math.min(100, Math.max(0, ((until - now) / (until - from)) * 100))
}

/** A certificate stored as issued whose date has passed is expired, whatever the store says. */
export function effectiveStatus(
    cert: { status: CertStatus; validUntil: string | null },
    now: number
): CertStatus {
    if (cert.status === 'issued') {
        const days = daysLeft(cert.validUntil, now)
        if (days !== null && days < 0) return 'expired'
    }
    return cert.status
}

const STATUS_WORDS: Record<CertStatus, { tone: Tone; word: string }> = {
    issued: { tone: 'live', word: 'Issued' },
    pending: { tone: 'idle', word: 'Pending validation' },
    renewing: { tone: 'motion', word: 'Renewing' },
    failed: { tone: 'fault', word: 'Failed' },
    expired: { tone: 'fault', word: 'Expired' },
}

export function statusModel(status: CertStatus): { tone: Tone; word: string } {
    return STATUS_WORDS[status]
}

interface DatedCert {
    status: CertStatus
    validUntil: string | null
}

/** Valid today but inside the warning window, or already expired. */
export function isExpiring(cert: DatedCert, now: number): boolean {
    const status = effectiveStatus(cert, now)
    if (status === 'pending' || status === 'failed') return false
    const days = daysLeft(cert.validUntil, now)
    return days !== null && days < EXPIRY_WARNING_DAYS
}

export const CERT_FILTERS = ['all', 'expiring', 'failed'] as const
export type CertFilter = (typeof CERT_FILTERS)[number]

export function filterCertificates<T extends DatedCert>(
    rows: readonly T[],
    filter: CertFilter,
    now: number
): T[] {
    if (filter === 'expiring') return rows.filter((row) => isExpiring(row, now))
    if (filter === 'failed') return rows.filter((row) => row.status === 'failed')
    return [...rows]
}

/** Soonest expiry first (or last). Certificates with no date go to the end either way. */
export function sortByExpiry<T extends { validUntil: string | null }>(
    rows: readonly T[],
    direction: 'asc' | 'desc'
): T[] {
    return [...rows].sort((a, b) => {
        const left = stamp(a.validUntil)
        const right = stamp(b.validUntil)
        if (left === null && right === null) return 0
        if (left === null) return 1
        if (right === null) return -1
        return direction === 'asc' ? left - right : right - left
    })
}

/** Names a certificate covers: exact match, or a wildcard for one label. */
export function coversHostname(covers: readonly string[], hostname: string): boolean {
    const name = hostname.toLowerCase()
    return covers.some((entry) => {
        const cover = entry.toLowerCase()
        if (cover === name) return true
        if (!cover.startsWith('*.')) return false
        const rest = cover.slice(1) // ".example.com"
        return name.endsWith(rest) && !name.slice(0, name.length - rest.length).includes('.') && name.length > rest.length
    })
}

// ─── PEM ──────────────────────────────────────────────────────────────────

export interface PemBlock {
    label: string
    /** The base64 body with the line breaks removed. */
    body: string
    /** Header lines inside the block ("Proc-Type: 4,ENCRYPTED"), if any. */
    headers: string[]
}

const PEM_PATTERN = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g

export function parsePemBlocks(text: string): PemBlock[] {
    const blocks: PemBlock[] = []
    for (const match of text.matchAll(PEM_PATTERN)) {
        const label = match[1] ?? ''
        const lines = (match[2] ?? '')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line !== '')
        blocks.push({
            label,
            headers: lines.filter((line) => line.includes(':')),
            body: lines.filter((line) => !line.includes(':')).join(''),
        })
    }
    return blocks
}

/** Wrap a base64 body into a PEM block with 64 character lines. */
export function wrapPem(label: string, body: string): string {
    const lines = body.match(/.{1,64}/g) ?? []
    return [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`].join('\n')
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

function isBase64(body: string): boolean {
    return body.length >= 4 && body.length % 4 === 0 && BASE64.test(body)
}

function decodeBase64(body: string): Uint8Array | null {
    if (!isBase64(body)) return null
    try {
        const binary = atob(body)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index)
        }
        return bytes
    } catch {
        return null
    }
}

// A just-enough DER reader: it walks the first levels of an X.509 certificate to the validity dates.

interface Tlv {
    tag: number
    start: number
    end: number
}

function readTlv(bytes: Uint8Array, offset: number): Tlv | null {
    const tag = bytes[offset]
    const first = bytes[offset + 1]
    if (tag === undefined || first === undefined) return null
    let length = first
    let cursor = offset + 2
    if ((first & 0x80) !== 0) {
        const count = first & 0x7f
        if (count === 0 || count > 4) return null
        length = 0
        for (let index = 0; index < count; index += 1) {
            const byte = bytes[cursor + index]
            if (byte === undefined) return null
            length = length * 256 + byte
        }
        cursor += count
    }
    const end = cursor + length
    if (end > bytes.length) return null
    return { tag, start: cursor, end }
}

function parseAsn1Time(bytes: Uint8Array, tlv: Tlv): string | null {
    let text = ''
    for (let index = tlv.start; index < tlv.end; index += 1) {
        text += String.fromCharCode(bytes[index] ?? 0)
    }
    const match =
        tlv.tag === 0x17
            ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(text)
            : tlv.tag === 0x18
              ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(text)
              : null
    if (!match) return null
    let year = Number(match[1])
    if (tlv.tag === 0x17) year += year >= 50 ? 1900 : 2000
    const time = Date.UTC(
        year,
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6] ?? '0')
    )
    return Number.isNaN(time) ? null : new Date(time).toISOString()
}

export interface Validity {
    validFrom: string
    validUntil: string
}

/** The validity window of a DER certificate (base64 body of a PEM block), or null if it cannot be read. */
export function parseCertificateValidity(body: string): Validity | null {
    const bytes = decodeBase64(body)
    if (bytes === null) return null
    const outer = readTlv(bytes, 0)
    if (outer === null || outer.tag !== 0x30) return null
    const tbs = readTlv(bytes, outer.start)
    if (tbs === null || tbs.tag !== 0x30) return null
    let position = tbs.start
    let child = readTlv(bytes, position)
    if (child === null) return null
    if (child.tag === 0xa0) {
        // The optional version.
        position = child.end
        child = readTlv(bytes, position)
    }
    // Serial number, signature algorithm, issuer: skip three, then the validity.
    for (let skipped = 0; skipped < 3; skipped += 1) {
        if (child === null) return null
        position = child.end
        child = readTlv(bytes, position)
    }
    if (child === null || child.tag !== 0x30) return null
    const notBefore = readTlv(bytes, child.start)
    if (notBefore === null) return null
    const notAfter = readTlv(bytes, notBefore.end)
    if (notAfter === null) return null
    const from = parseAsn1Time(bytes, notBefore)
    const until = parseAsn1Time(bytes, notAfter)
    return from === null || until === null ? null : { validFrom: from, validUntil: until }
}

export interface CertificateCheck {
    ok: boolean
    /** What is wrong and what to do; undefined when `ok`. */
    error?: string
    /** How many certificates the text holds (leaf plus chain). */
    count: number
    /** The leaf's dates when they could be read. */
    validity: Validity | null
}

function hasStrayBegin(text: string, blocks: readonly PemBlock[]): boolean {
    return (text.match(/-----BEGIN /g) ?? []).length !== blocks.length
}

export function validateCertificatePem(text: string): CertificateCheck {
    const trimmed = text.trim()
    const fail = (error: string, count = 0): CertificateCheck => ({
        ok: false,
        error,
        count,
        validity: null,
    })
    if (trimmed === '') return fail('Paste the certificate in PEM format')
    const blocks = parsePemBlocks(trimmed)
    if (blocks.some((block) => block.label.includes('PRIVATE KEY'))) {
        return fail('This is a private key. Paste the certificate here and the key in the next field')
    }
    const certificates = blocks.filter((block) => block.label === 'CERTIFICATE')
    if (certificates.length === 0) {
        return fail(
            trimmed.includes('-----BEGIN ')
                ? 'The PEM block is incomplete or is not a certificate. Copy it with its BEGIN and END lines'
                : 'Paste a PEM block that starts with -----BEGIN CERTIFICATE-----'
        )
    }
    if (hasStrayBegin(trimmed, blocks)) {
        return fail('One PEM block is missing its END line. Copy every block whole', certificates.length)
    }
    for (const block of certificates) {
        if (decodeBase64(block.body) === null) {
            return fail(
                'The certificate text is not valid base64. Copy the whole block, including the BEGIN and END lines',
                certificates.length
            )
        }
    }
    const first = certificates[0]
    return {
        ok: true,
        count: certificates.length,
        validity: first === undefined ? null : parseCertificateValidity(first.body),
    }
}

const KEY_LABELS = ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY']

export interface KeyCheck {
    ok: boolean
    error?: string
    /** The key is protected by a passphrase, so one is needed to install it. */
    encrypted: boolean
}

export function validatePrivateKeyPem(text: string): KeyCheck {
    const trimmed = text.trim()
    if (trimmed === '') return { ok: false, error: 'Paste the private key in PEM format', encrypted: false }
    const blocks = parsePemBlocks(trimmed)
    if (blocks.some((block) => block.label === 'CERTIFICATE')) {
        return {
            ok: false,
            error: 'This is a certificate. Paste the certificate in the first field and its private key here',
            encrypted: false,
        }
    }
    const key = blocks.find((block) => KEY_LABELS.includes(block.label))
    if (key === undefined) {
        return {
            ok: false,
            error: 'Paste a PEM block that starts with -----BEGIN PRIVATE KEY----- (or RSA or EC PRIVATE KEY)',
            encrypted: false,
        }
    }
    if (hasStrayBegin(trimmed, blocks)) {
        return { ok: false, error: 'The key is missing its END line. Copy the whole block', encrypted: false }
    }
    if (decodeBase64(key.body) === null) {
        return {
            ok: false,
            error: 'The key text is not valid base64. Copy the whole block, including the BEGIN and END lines',
            encrypted: false,
        }
    }
    const encrypted =
        key.label === 'ENCRYPTED PRIVATE KEY' || key.headers.some((line) => /ENCRYPTED/.test(line))
    return { ok: true, encrypted }
}

// ─── TLS settings ─────────────────────────────────────────────────────────

export const TLS_VERSIONS = ['1.0', '1.1', '1.2', '1.3'] as const
export type TlsVersion = (typeof TLS_VERSIONS)[number]

export interface TlsSettings {
    minVersion: TlsVersion
    redirectHttps: boolean
    hsts: boolean
    /** Seconds. */
    hstsMaxAge: number
    hstsIncludeSubdomains: boolean
    hstsPreload: boolean
}

export const HSTS_PRELOAD_MIN_AGE = 31_536_000

export const HSTS_MAX_AGES: readonly { value: number; label: string }[] = [
    { value: 86_400, label: '1 day' },
    { value: 604_800, label: '1 week' },
    { value: 2_592_000, label: '1 month' },
    { value: 15_552_000, label: '6 months' },
    { value: 31_536_000, label: '1 year' },
    { value: 63_072_000, label: '2 years' },
]

export const DEFAULT_TLS: TlsSettings = {
    minVersion: '1.2',
    redirectHttps: true,
    hsts: false,
    hstsMaxAge: 15_552_000,
    hstsIncludeSubdomains: false,
    hstsPreload: false,
}

export function hstsHeader(settings: TlsSettings): string {
    return [
        `max-age=${String(settings.hstsMaxAge)}`,
        ...(settings.hstsIncludeSubdomains ? ['includeSubDomains'] : []),
        ...(settings.hstsPreload ? ['preload'] : []),
    ].join('; ')
}

/** What blocks saving these settings, in words; null when they are fine. */
export function tlsProblem(settings: TlsSettings): string | null {
    if (!settings.hsts) return null
    if (!settings.redirectHttps) {
        return 'HSTS tells browsers to use HTTPS only, so turn on the redirect from HTTP to HTTPS first'
    }
    if (settings.hstsPreload) {
        if (!settings.hstsIncludeSubdomains) {
            return 'Preload requires includeSubDomains. Turn it on, or turn preload off'
        }
        if (settings.hstsMaxAge < HSTS_PRELOAD_MIN_AGE) {
            return 'Preload requires a max-age of at least 1 year. Choose a longer max-age, or turn preload off'
        }
    }
    return null
}

export function sameTls(a: TlsSettings, b: TlsSettings): boolean {
    return (
        a.minVersion === b.minVersion &&
        a.redirectHttps === b.redirectHttps &&
        a.hsts === b.hsts &&
        a.hstsMaxAge === b.hstsMaxAge &&
        a.hstsIncludeSubdomains === b.hstsIncludeSubdomains &&
        a.hstsPreload === b.hstsPreload
    )
}

// ─── Resolver ─────────────────────────────────────────────────────────────

export interface ResolverSettings {
    acmeEmail: string
    directory: 'production' | 'staging'
    defaultChallenge: CertChallenge
}

export const DEFAULT_RESOLVER: ResolverSettings = {
    acmeEmail: '',
    directory: 'production',
    defaultChallenge: 'http-01',
}

export const ACME_DIRECTORY_URL: Record<ResolverSettings['directory'], string> = {
    production: 'https://acme-v02.api.letsencrypt.org/directory',
    staging: 'https://acme-staging-v02.api.letsencrypt.org/directory',
}

export function isEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim())
}

export function sameResolver(a: ResolverSettings, b: ResolverSettings): boolean {
    return (
        a.acmeEmail.trim() === b.acmeEmail.trim() &&
        a.directory === b.directory &&
        a.defaultChallenge === b.defaultChallenge
    )
}

// ─── Hostnames and reachability ───────────────────────────────────────────

export type HostnameParse = { ok: true; hostname: string } | { ok: false; error: string }

/** Accepts what people paste (a URL, a trailing dot, capitals) and returns the bare hostname. */
export function parseHostname(input: string): HostnameParse {
    let text = input.trim().toLowerCase()
    if (text === '') return { ok: false, error: 'Enter a hostname, like app.example.com' }
    text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    text = (text.split(/[/?#]/)[0] ?? '').replace(/:\d+$/, '').replace(/\.$/, '')
    if (!/^([a-z0-9]+(-[a-z0-9]+)*\.)+[a-z]{2,}$/.test(text)) {
        return { ok: false, error: 'Enter a hostname like app.example.com, without a path' }
    }
    return { ok: true, hostname: text }
}

export type CheckState = 'pass' | 'fail' | 'notChecked'

export interface ReachabilityRow {
    id: 'dns' | 'node' | 'lane' | 'port' | 'certificate' | 'redirect'
    label: string
    state: CheckState
    detail: string
    /** `live`: the API answered. `preview`: sample data until the reachability procedures exist. */
    source: 'live' | 'preview'
}

export interface HostnameCheckLike {
    outcome: 'checked' | 'notChecked'
    resolvedIps: readonly string[]
    dnsMatch: boolean | null
    detail: string | null
}

export interface ReachabilityInput {
    check: HostnameCheckLike | null
    nodeIp: string | null
    lane: {
        outcome: 'reachable' | 'unreachable' | 'notChecked'
        statusCode: number | null
        detail: string | null
    } | null
    certificate: { status: CertStatus; daysLeft: number | null } | null
    preview: { port443: boolean; redirect: boolean }
}

export function buildReachability(input: ReachabilityInput): ReachabilityRow[] {
    const { check, nodeIp, lane, certificate, preview } = input
    const rows: ReachabilityRow[] = []

    // DNS resolves (live)
    if (check === null) {
        rows.push({ id: 'dns', label: 'DNS resolves', state: 'notChecked', detail: 'Run the checks to see what the name answers.', source: 'live' })
    } else if (check.outcome === 'notChecked') {
        rows.push({ id: 'dns', label: 'DNS resolves', state: 'notChecked', detail: check.detail ?? 'The check did not run.', source: 'live' })
    } else if (check.resolvedIps.length > 0) {
        rows.push({ id: 'dns', label: 'DNS resolves', state: 'pass', detail: `Resolves to ${check.resolvedIps.join(', ')}.`, source: 'live' })
    } else {
        rows.push({ id: 'dns', label: 'DNS resolves', state: 'fail', detail: 'The name does not resolve. Add the DNS record, then check again.', source: 'live' })
    }

    // Points to this node (live)
    const resolved = check !== null && check.outcome === 'checked' && check.resolvedIps.length > 0
    if (!resolved) {
        rows.push({ id: 'node', label: 'Points to this node', state: 'notChecked', detail: 'Needs the name to resolve first.', source: 'live' })
    } else if (nodeIp === null) {
        rows.push({ id: 'node', label: 'Points to this node', state: 'notChecked', detail: 'This node’s public address could not be read, so the answer cannot be compared.', source: 'live' })
    } else if (check.dnsMatch === true) {
        rows.push({ id: 'node', label: 'Points to this node', state: 'pass', detail: `The name resolves to ${nodeIp}.`, source: 'live' })
    } else if (check.dnsMatch === false) {
        rows.push({ id: 'node', label: 'Points to this node', state: 'fail', detail: `The name resolves to ${check.resolvedIps.join(', ')}, not to this node (${nodeIp}). Update the record.`, source: 'live' })
    } else {
        rows.push({ id: 'node', label: 'Points to this node', state: 'notChecked', detail: 'The check did not compare the address.', source: 'live' })
    }

    // Public lane (live)
    if (lane === null) {
        rows.push({ id: 'lane', label: 'Public lane answers', state: 'notChecked', detail: 'Run the checks to probe the public lane.', source: 'live' })
    } else if (lane.outcome === 'notChecked') {
        rows.push({ id: 'lane', label: 'Public lane answers', state: 'notChecked', detail: lane.detail ?? 'The probe did not run.', source: 'live' })
    } else if (lane.outcome === 'reachable') {
        rows.push({ id: 'lane', label: 'Public lane answers', state: 'pass', detail: lane.statusCode === null ? 'The lane answered.' : `The lane answered with status ${String(lane.statusCode)}.`, source: 'live' })
    } else {
        rows.push({ id: 'lane', label: 'Public lane answers', state: 'fail', detail: lane.detail ?? 'The lane did not answer. Check the public lane in Lanes.', source: 'live' })
    }

    // Port 443 (preview)
    rows.push(
        check === null
            ? { id: 'port', label: 'Port 443 open', state: 'notChecked', detail: 'Run the checks first.', source: 'preview' }
            : preview.port443
              ? { id: 'port', label: 'Port 443 open', state: 'pass', detail: 'A TLS connection to port 443 was accepted.', source: 'preview' }
              : { id: 'port', label: 'Port 443 open', state: 'fail', detail: 'Nothing accepted a connection on port 443. Open it in the firewall or serve the public lane.', source: 'preview' }
    )

    // Certificate valid (from the certificates this node knows)
    if (check === null) {
        rows.push({ id: 'certificate', label: 'Certificate valid', state: 'notChecked', detail: 'Run the checks first.', source: 'preview' })
    } else if (certificate === null) {
        rows.push({ id: 'certificate', label: 'Certificate valid', state: 'notChecked', detail: 'No certificate on this node covers the name. Add the domain to a project to get one.', source: 'preview' })
    } else if (certificate.status === 'issued' || certificate.status === 'renewing') {
        const days = certificate.daysLeft
        rows.push({
            id: 'certificate',
            label: 'Certificate valid',
            state: days !== null && days < 0 ? 'fail' : 'pass',
            detail: days === null ? 'Valid.' : days < 0 ? `Expired ${String(-days)} ${-days === 1 ? 'day' : 'days'} ago. Renew it.` : `Valid, ${String(days)} ${days === 1 ? 'day' : 'days'} left${days < EXPIRY_WARNING_DAYS ? '. Renew soon' : ''}.`,
            source: 'preview',
        })
    } else {
        rows.push({
            id: 'certificate',
            label: 'Certificate valid',
            state: 'fail',
            detail: certificate.status === 'pending' ? 'The certificate is still waiting for validation.' : certificate.status === 'expired' ? 'The certificate has expired. Renew it.' : 'Issuance failed. Open the project’s certificates to see why.',
            source: 'preview',
        })
    }

    // Redirect (preview)
    rows.push(
        check === null
            ? { id: 'redirect', label: 'HTTP redirects to HTTPS', state: 'notChecked', detail: 'Run the checks first.', source: 'preview' }
            : preview.redirect
              ? { id: 'redirect', label: 'HTTP redirects to HTTPS', state: 'pass', detail: 'Port 80 answers with a redirect to https.', source: 'preview' }
              : { id: 'redirect', label: 'HTTP redirects to HTTPS', state: 'fail', detail: 'Port 80 serves the site without redirecting. Turn on the redirect in the project’s TLS settings.', source: 'preview' }
    )

    return rows
}

/** Has the DNS change a record asked for shown up? Used by the polling helper. */
export function dnsDetected(check: HostnameCheckLike): 'detected' | 'waiting' | 'unknown' {
    if (check.outcome === 'notChecked') return 'unknown'
    if (check.resolvedIps.length === 0) return 'waiting'
    return check.dnsMatch === false ? 'waiting' : 'detected'
}
