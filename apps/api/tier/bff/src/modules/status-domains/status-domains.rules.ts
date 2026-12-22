import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'

import {
    STATUS_DOMAIN_CERTIFICATE_SANS_MAX,
    STATUS_DOMAIN_CHALLENGE_LABEL,
    STATUS_DOMAIN_HOSTNAME_MAX,
    STATUS_DOMAIN_TLS_RENEWAL_WINDOW_DAYS,
    type StatusDomainChallengeType,
    type StatusDomainRenewalStatus,
    type StatusDomainTlsStatus,
} from '@deployer/bff-contracts/modules/status-domains/status-domains'
import {
    certificateCoversHost,
    parseCertificateChain,
} from '@deployer/shared/core/modules/domain/certificates/certificate-pem'

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const ASCII_HOSTNAME =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const SAN_NAME =
    /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const PRIVATE_KEY_MARKER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i
const RENEWAL_WINDOW_MS =
    STATUS_DOMAIN_TLS_RENEWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000
const NOT_BEFORE_SKEW_MS = 5 * 60 * 1000
const CNAME_TARGET_SUFFIX = 'status-verify.deployer.invalid'

export type HostnameValidation =
    | { readonly ok: true; readonly hostname: string }
    | { readonly ok: false; readonly reason: string }

/**
 * Canonicalize and validate a custom hostname.
 *
 * Trim/lowercase, strip ONE trailing dot, then convert IDN labels to ASCII
 * punycode with `domainToASCII`. Reject schemes, paths, ports, userinfo,
 * queries, fragments, whitespace, underscores, wildcards, IP literals and
 * single-label names (including `localhost`), plus overlong names/labels.
 * Returns the canonical ASCII form used for storage, uniqueness and
 * certificate SAN matching.
 */
export function normalizeStatusDomainHostname(
    input: string
): HostnameValidation {
    if (typeof input !== 'string') {
        return { ok: false, reason: 'Hostname is required.' }
    }
    let raw = input.trim().toLowerCase()
    if (raw === '') {
        return { ok: false, reason: 'Hostname is required.' }
    }
    if (raw.length > STATUS_DOMAIN_HOSTNAME_MAX) {
        return {
            ok: false,
            reason: `Hostname must be at most ${String(STATUS_DOMAIN_HOSTNAME_MAX)} characters.`,
        }
    }
    if (/\s/.test(raw)) {
        return { ok: false, reason: 'Hostname must not contain whitespace.' }
    }
    if (
        raw.includes('://') ||
        raw.includes('/') ||
        raw.includes('\\') ||
        raw.includes(':') ||
        raw.includes('@') ||
        raw.includes('?') ||
        raw.includes('#') ||
        raw.includes('_')
    ) {
        return {
            ok: false,
            reason: 'Hostname must be a bare DNS name without scheme, port, path, credentials, query or fragment.',
        }
    }
    if (raw.endsWith('.')) raw = raw.slice(0, -1)
    if (raw === '' || raw.endsWith('.') || raw.startsWith('.')) {
        return { ok: false, reason: 'Hostname has an empty label.' }
    }
    if (raw.includes('*')) {
        return {
            ok: false,
            reason: 'Wildcard hostnames are not supported for status-page custom domains.',
        }
    }
    if (isIP(raw) !== 0) {
        return { ok: false, reason: 'IP literals are not valid hostnames.' }
    }

    let ascii: string
    try {
        ascii = domainToASCII(raw)
    } catch {
        return {
            ok: false,
            reason: 'Hostname is not a valid internationalized DNS name.',
        }
    }
    ascii = ascii.trim().toLowerCase()
    if (ascii === '') {
        return {
            ok: false,
            reason: 'Hostname is not a valid internationalized DNS name.',
        }
    }
    if (ascii.length > STATUS_DOMAIN_HOSTNAME_MAX) {
        return {
            ok: false,
            reason: `Hostname must be at most ${String(STATUS_DOMAIN_HOSTNAME_MAX)} ASCII characters after IDN conversion.`,
        }
    }
    if (isIP(ascii) !== 0 || !ASCII_HOSTNAME.test(ascii)) {
        return {
            ok: false,
            reason: 'Use a valid DNS hostname with at least two labels (letters, digits and inner dashes).',
        }
    }
    const labels = ascii.split('.')
    if (
        labels.length < 2 ||
        labels.some((label) => label.length > 63 || !DNS_LABEL.test(label))
    ) {
        return { ok: false, reason: 'Hostname has an invalid DNS label.' }
    }
    const last = labels[labels.length - 1] ?? ''
    if (/^\d+$/.test(last)) {
        return { ok: false, reason: 'IP literals are not valid hostnames.' }
    }
    return { ok: true, hostname: ascii }
}

/** The public DNS name carrying the ownership challenge. */
export function statusDomainChallengeName(hostname: string): string {
    return `${STATUS_DOMAIN_CHALLENGE_LABEL}.${hostname}`
}

/** Build the public DNS challenge value for the given random hex token. */
export function statusDomainChallengeToken(
    type: StatusDomainChallengeType,
    hex: string
): string {
    if (type === 'cname') return `${hex}.${CNAME_TARGET_SUFFIX}`
    return `deployer-status-verify=${hex}`
}

export function normalizeTxtChallengeValue(value: string): string {
    return value.trim()
}

export function normalizeCnameTarget(value: string): string {
    const trimmed = value.trim().toLowerCase()
    return trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed
}

/** Whether one observed DNS value satisfies the persisted challenge. */
export function challengeValueMatches(
    type: StatusDomainChallengeType,
    expected: string,
    observed: string
): boolean {
    return type === 'cname'
        ? normalizeCnameTarget(observed) === normalizeCnameTarget(expected)
        : normalizeTxtChallengeValue(observed) ===
              normalizeTxtChallengeValue(expected)
}

export type StatusDomainCertificateMetadata = {
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date
    readonly notAfter: Date
    readonly sans: readonly string[]
}

export type CertificateValidationCode =
    | 'private_key_rejected'
    | 'certificate_invalid'
    | 'certificate_expired'
    | 'certificate_not_yet_valid'
    | 'certificate_hostname_mismatch'

export type CertificateValidation =
    | { readonly ok: true; readonly metadata: StatusDomainCertificateMetadata }
    | {
          readonly ok: false
          readonly code: CertificateValidationCode
          readonly reason: string
      }

export type CertificateMetadataInput = {
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date | string
    readonly notAfter: Date | string
    readonly sans: readonly string[]
}

function boundText(value: string, max: number): string {
    return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

function parseDate(value: Date | string): Date | null {
    const parsed = value instanceof Date ? value : new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function normalizeSans(input: readonly string[]): readonly string[] | null {
    if (!Array.isArray(input)) return null
    const sans: string[] = []
    for (const raw of input) {
        if (typeof raw !== 'string') return null
        const normalized = raw.trim().toLowerCase().replace(/\.$/, '')
        if (normalized === '' || normalized.length > 253) return null
        if (!SAN_NAME.test(normalized)) return null
        if (!sans.includes(normalized)) sans.push(normalized)
        if (sans.length > STATUS_DOMAIN_CERTIFICATE_SANS_MAX) return null
    }
    return sans
}

function validateNormalizedCertificate(input: {
    readonly hostname: string
    readonly subject: unknown
    readonly issuer: unknown
    readonly serial: unknown
    readonly fingerprintSha256: unknown
    readonly notBefore: Date | string
    readonly notAfter: Date | string
    readonly sans: readonly string[] | null
    readonly now: Date
    readonly requireSanMatch?: boolean
}): CertificateValidation {
    if (
        typeof input.subject !== 'string' ||
        input.subject.trim() === '' ||
        input.subject.length > 1000
    ) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate subject is missing or too long.',
        }
    }
    if (
        typeof input.issuer !== 'string' ||
        input.issuer.trim() === '' ||
        input.issuer.length > 1000
    ) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate issuer is missing or too long.',
        }
    }
    if (
        typeof input.serial !== 'string' ||
        input.serial.trim() === '' ||
        input.serial.length > 200
    ) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate serial is missing or too long.',
        }
    }
    const fingerprint =
        typeof input.fingerprintSha256 === 'string'
            ? input.fingerprintSha256.replace(/:/g, '').trim().toLowerCase()
            : ''
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate SHA-256 fingerprint is invalid.',
        }
    }
    const notBefore = parseDate(input.notBefore)
    const notAfter = parseDate(input.notAfter)
    if (notBefore === null || notAfter === null) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate validity dates are unreadable.',
        }
    }
    if (notAfter.getTime() <= notBefore.getTime()) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate expiry is not after its issue date.',
        }
    }
    if (notAfter.getTime() <= input.now.getTime()) {
        return {
            ok: false,
            code: 'certificate_expired',
            reason: 'Certificate has expired.',
        }
    }
    if (notBefore.getTime() > input.now.getTime() + NOT_BEFORE_SKEW_MS) {
        return {
            ok: false,
            code: 'certificate_not_yet_valid',
            reason: 'Certificate is not valid yet.',
        }
    }
    if (input.sans === null || input.sans.length === 0) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: 'Certificate has no valid DNS subjectAltName entries.',
        }
    }
    if (
        input.requireSanMatch !== false &&
        !certificateCoversHost(input.sans, input.hostname)
    ) {
        return {
            ok: false,
            code: 'certificate_hostname_mismatch',
            reason: `Certificate does not cover ${input.hostname}.`,
        }
    }
    return {
        ok: true,
        metadata: {
            subject: boundText(input.subject, 1000),
            issuer: boundText(input.issuer, 1000),
            serial: boundText(input.serial, 200),
            fingerprintSha256: fingerprint,
            notBefore,
            notAfter,
            sans: [...input.sans],
        },
    }
}

/** Validate certificate metadata returned by an injected ACME solver. */
export function validateStatusDomainCertificateMetadata(
    input: CertificateMetadataInput,
    hostname: string,
    now: Date
): CertificateValidation {
    const sans = normalizeSans(input.sans)
    return validateNormalizedCertificate({
        hostname,
        subject: input.subject,
        issuer: input.issuer,
        serial: input.serial,
        fingerprintSha256: input.fingerprintSha256,
        notBefore: input.notBefore,
        notAfter: input.notAfter,
        sans,
        now,
    })
}

function extractDnsSans(subjectAltName: string | undefined): readonly string[] {
    if (subjectAltName === undefined || subjectAltName === '') return []
    const found: string[] = []
    for (const entry of subjectAltName.split(',')) {
        const value = entry.trim()
        if (!value.startsWith('DNS:')) continue
        const raw = value.slice('DNS:'.length).trim()
        const normalized = raw.toLowerCase().replace(/\.$/, '')
        if (normalized === '' || normalized.length > 253) continue
        if (!SAN_NAME.test(normalized)) continue
        if (!found.includes(normalized)) found.push(normalized)
        if (found.length >= STATUS_DOMAIN_CERTIFICATE_SANS_MAX) break
    }
    return found
}

/**
 * Parse a public PEM certificate chain for manual install.
 *
 * Rejects any private-key marker/block, parses the leaf with
 * `X509Certificate` via the shared certificate utility, requires DNS SANs and
 * hostname coverage, rejects expired/not-yet-valid certificates, and returns
 * metadata only. The PEM string is never returned or persisted.
 */
export function parseStatusDomainCertificatePem(
    pem: string,
    hostname: string,
    now: Date
): CertificateValidation {
    if (PRIVATE_KEY_MARKER.test(pem)) {
        return {
            ok: false,
            code: 'private_key_rejected',
            reason: 'Private keys are not accepted; submit the public certificate chain only.',
        }
    }
    let parsed: ReturnType<typeof parseCertificateChain>
    try {
        parsed = parseCertificateChain(pem)
    } catch (error) {
        return {
            ok: false,
            code: 'certificate_invalid',
            reason: boundText(
                error instanceof Error
                    ? error.message
                    : 'Certificate chain could not be parsed.',
                500
            ),
        }
    }
    const sans = extractDnsSans(parsed.leafCertificate.subjectAltName)
    return validateNormalizedCertificate({
        hostname,
        subject: parsed.subject ?? '',
        issuer: parsed.issuer ?? '',
        serial: parsed.serialNumber,
        fingerprintSha256: parsed.fingerprintSha256,
        notBefore: parsed.notBefore,
        notAfter: parsed.notAfter,
        sans,
        now,
        requireSanMatch: true,
    })
}

/** Next renewal instant: the start of the expiring window before notAfter. */
export function statusDomainNextRenewalAt(notAfter: Date): Date {
    return new Date(notAfter.getTime() - RENEWAL_WINDOW_MS)
}

/** Derive persisted/visible TLS state and renewal status from the certificate. */
export function deriveStatusDomainTlsView(input: {
    readonly storedStatus: StatusDomainTlsStatus
    readonly notAfter: Date | null
    readonly now: Date
}): {
    readonly tlsStatus: StatusDomainTlsStatus
    readonly renewalStatus: StatusDomainRenewalStatus
} {
    const terminal = input.storedStatus
    if (
        input.notAfter === null ||
        (terminal !== 'issued' &&
            terminal !== 'expiring' &&
            terminal !== 'expired')
    ) {
        return {
            tlsStatus: terminal,
            renewalStatus: 'not_applicable',
        }
    }
    const remaining = input.notAfter.getTime() - input.now.getTime()
    if (remaining <= 0) {
        return { tlsStatus: 'expired', renewalStatus: 'expired' }
    }
    if (remaining <= RENEWAL_WINDOW_MS) {
        return { tlsStatus: 'expiring', renewalStatus: 'expiring' }
    }
    return { tlsStatus: 'issued', renewalStatus: 'valid' }
}

/** One-line bounded error text for persisted errors and audit summaries. */
export function boundStatusDomainError(value: string, max = 1000): string {
    return boundText(value, max)
}

export type StatusDomainRenewalDueDecision = {
    readonly due: boolean
    readonly nextRenewalAt: Date | null
    readonly reason: 'due' | 'no_certificate' | 'not_due'
}

/**
 * Decide whether a renewal may run now.
 *
 * A renewal is due when an issued certificate is inside the 30-day window
 * (derived expiring/expired), when the persisted next-renewal instant has
 * passed, or when a prior renewal attempt is still requested/pending/failed
 * (idempotent retry of the same ACME order). A domain with no certificate yet
 * must use the initial certificate request instead.
 */
export function statusDomainRenewalDue(input: {
    readonly tlsStatus: StatusDomainTlsStatus
    readonly certificateNotAfter: Date | null
    readonly tlsNextRenewalAt: Date | null
    readonly now: Date
}): StatusDomainRenewalDueDecision {
    if (input.certificateNotAfter === null) {
        return {
            due: false,
            nextRenewalAt: input.tlsNextRenewalAt,
            reason: 'no_certificate',
        }
    }
    const nextRenewalAt =
        input.tlsNextRenewalAt ??
        statusDomainNextRenewalAt(input.certificateNotAfter)
    const derived = deriveStatusDomainTlsView({
        storedStatus: input.tlsStatus,
        notAfter: input.certificateNotAfter,
        now: input.now,
    })
    const retrying =
        input.tlsStatus === 'requested' ||
        input.tlsStatus === 'pending' ||
        input.tlsStatus === 'failed'
    const due =
        retrying ||
        derived.renewalStatus === 'expiring' ||
        derived.renewalStatus === 'expired' ||
        input.now.getTime() >= nextRenewalAt.getTime()
    return {
        due,
        nextRenewalAt,
        reason: due ? 'due' : 'not_due',
    }
}
