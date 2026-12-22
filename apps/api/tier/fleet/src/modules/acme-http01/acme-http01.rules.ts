import { createHash, createPublicKey, X509Certificate } from 'node:crypto'
import { domainToASCII } from 'node:url'

import type {
    AcmeHttp01OrderCheckpoint,
    AcmeHttp01OrderStatus,
} from '@deployer/schema/global/fleet/acme-http01'

export const ACME_HTTP01_MANUAL_PATH =
    'Check the ACME CA configuration and network path for this hostname, then retry the order; if HTTP-01 cannot be served, install a CA-issued certificate manually in Certificates / Status page → Custom domains.'
export const ACME_HTTP01_WILDCARD_MANUAL_PATH =
    'Use DNS-01 wildcard issuance in Certificates (wildcard enabled) or install a CA-issued certificate manually.'
export const ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH =
    'Bind an HTTP-01 challenge handler on /.well-known/acme-challenge/<token> and retry, or install a CA-issued certificate manually.'

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const ASCII_HOSTNAME =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const CHALLENGE_TOKEN = /^[A-Za-z0-9_-]{1,255}$/
const PRIVATE_KEY_BLOCK =
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi

export type HostnameNormalization =
    | { readonly ok: true; readonly hostname: string }
    | {
          readonly ok: false
          readonly reason: string
          readonly wildcard?: boolean
      }

/** Trim, lowercase, drop one trailing dot, reject wildcard and convert IDN labels to ASCII. */
export function canonicalizeHttp01Hostname(
    input: string
): HostnameNormalization {
    if (typeof input !== 'string') {
        return { ok: false, reason: 'Hostname is required.' }
    }
    let raw = input.trim().toLowerCase()
    if (raw === '') return { ok: false, reason: 'Hostname is required.' }
    if (raw.startsWith('*.')) {
        return {
            ok: false,
            wildcard: true,
            reason: `Wildcard hostname '${input.trim()}' is not supported by HTTP-01.`,
        }
    }
    if (raw.includes('*')) {
        return {
            ok: false,
            wildcard: true,
            reason: `Wildcard hostname '${input.trim()}' is not supported by HTTP-01.`,
        }
    }
    if (raw.length > 253) {
        return { ok: false, reason: 'Hostname must be at most 253 characters.' }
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
    if (
        raw === '' ||
        raw.startsWith('.') ||
        raw.endsWith('.') ||
        raw.includes('..')
    ) {
        return { ok: false, reason: 'Hostname has an empty label.' }
    }
    if (/[\u0080-\uffff]/.test(raw)) {
        raw = domainToASCII(raw).toLowerCase()
        if (raw === '') {
            return { ok: false, reason: 'Hostname is not a valid IDN.' }
        }
    }
    if (!ASCII_HOSTNAME.test(raw) || raw.length > 253) {
        return {
            ok: false,
            reason: 'Hostname must be a multi-label DNS name using letters, digits and dashes.',
        }
    }
    if (raw.split('.').some((label) => !DNS_LABEL.test(label))) {
        return { ok: false, reason: 'Hostname has an invalid DNS label.' }
    }
    return { ok: true, hostname: raw }
}

/** Strip a port from an HTTP Host header before matching challenge tokens. */
export function hostnameFromHostHeader(
    header: string | null | undefined
): string | null {
    if (header === undefined || header === null) return null
    let raw = header.trim().toLowerCase()
    if (raw === '') return null
    if (raw.startsWith('[')) {
        const end = raw.indexOf(']')
        if (end === -1) return null
        raw = raw.slice(0, end + 1)
    } else {
        const colon = raw.indexOf(':')
        if (colon !== -1) raw = raw.slice(0, colon)
    }
    const parsed = canonicalizeHttp01Hostname(raw)
    return parsed.ok ? parsed.hostname : null
}

export type DomainsNormalization =
    | {
          readonly ok: true
          readonly hostname: string
          readonly domains: string[]
      }
    | {
          readonly ok: false
          readonly kind: 'invalid' | 'wildcard'
          readonly reason: string
          readonly domain: string | null
      }

export function normalizeHttp01Domains(
    domains: readonly string[],
    hostnameInput?: string | null
): DomainsNormalization {
    if (domains.length === 0) {
        return {
            ok: false,
            kind: 'invalid',
            reason: 'At least one domain is required.',
            domain: null,
        }
    }
    if (domains.length > 100) {
        return {
            ok: false,
            kind: 'invalid',
            reason: 'An order may carry at most 100 domains.',
            domain: null,
        }
    }
    const normalized: string[] = []
    for (const domain of domains) {
        const parsed = canonicalizeHttp01Hostname(domain)
        if (!parsed.ok) {
            return {
                ok: false,
                kind: parsed.wildcard === true ? 'wildcard' : 'invalid',
                reason: parsed.reason,
                domain,
            }
        }
        if (!normalized.includes(parsed.hostname))
            normalized.push(parsed.hostname)
    }
    const firstNormalized = normalized[0]
    if (firstNormalized === undefined) {
        return {
            ok: false,
            kind: 'invalid',
            reason: 'At least one domain is required.',
            domain: null,
        }
    }
    let hostname = firstNormalized
    if (hostnameInput !== undefined && hostnameInput !== null) {
        const parsedHost = canonicalizeHttp01Hostname(hostnameInput)
        if (!parsedHost.ok) {
            return {
                ok: false,
                kind: parsedHost.wildcard === true ? 'wildcard' : 'invalid',
                reason: parsedHost.reason,
                domain: hostnameInput,
            }
        }
        if (!normalized.includes(parsedHost.hostname)) {
            return {
                ok: false,
                kind: 'invalid',
                reason: `Primary hostname '${parsedHost.hostname}' must be one of the requested domains.`,
                domain: hostnameInput,
            }
        }
        hostname = parsedHost.hostname
    }
    return { ok: true, hostname, domains: normalized }
}

export function acmeHttp01RequestFingerprint(input: {
    readonly hostname: string
    readonly domains: readonly string[]
    readonly directoryUrl: string
    readonly contactEmail: string
    readonly ownerKind: string | null
    readonly ownerId: string | null
}): string {
    const canonical = JSON.stringify({
        hostname: input.hostname,
        domains: [...input.domains].sort(),
        directoryUrl: input.directoryUrl,
        contactEmail: input.contactEmail.trim().toLowerCase(),
        ownerKind: input.ownerKind,
        ownerId: input.ownerId,
    })
    return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export function isValidChallengeToken(token: string): boolean {
    return CHALLENGE_TOKEN.test(token)
}

export function redactAcmeHttp01Detail(
    value: unknown,
    maxLength = 900
): string {
    const raw =
        value instanceof Error
            ? value.message
            : typeof value === 'string'
              ? value
              : (() => {
                    try {
                        return JSON.stringify(value)
                    } catch {
                        return String(value)
                    }
                })()
    const redacted = raw
        .replace(PRIVATE_KEY_BLOCK, '[redacted private key]')
        .replace(
            /(account[_-]?key|private[_-]?key|authorization)\s*[:=]\s*\S+/gi,
            '$1=[redacted]'
        )
        .replace(/\s+/g, ' ')
        .trim()
    const limit = Math.max(1, maxLength)
    return redacted.length <= limit
        ? redacted
        : `${redacted.slice(0, limit - 3)}...`
}

export function isTerminalOrderStatus(status: AcmeHttp01OrderStatus): boolean {
    return (
        status === 'valid' ||
        status === 'invalid' ||
        status === 'refused' ||
        status === 'failed' ||
        status === 'expired'
    )
}

export function isActiveOrderStatus(status: AcmeHttp01OrderStatus): boolean {
    return status === 'pending' || status === 'ready' || status === 'processing'
}

export function checkpointRank(checkpoint: AcmeHttp01OrderCheckpoint): number {
    const order: readonly AcmeHttp01OrderCheckpoint[] = [
        'created',
        'account_ready',
        'order_created',
        'authorization_fetched',
        'challenge_ready',
        'challenge_responded',
        'authorized',
        'finalized',
        'certificate_downloaded',
        'completed',
    ]
    return order.indexOf(checkpoint)
}

export function mapRemoteOrderStatus(
    status: string
): AcmeHttp01OrderStatus | null {
    switch (status) {
        case 'pending':
        case 'ready':
        case 'processing':
        case 'valid':
        case 'invalid':
            return status
        case 'expired':
            return 'expired'
        default:
            return null
    }
}

function certificateDnsNames(cert: X509Certificate): string[] {
    const names = new Set<string>()
    const san = cert.subjectAltName ?? ''
    for (const match of san.matchAll(/DNS:([^,\s]+)/gi)) {
        const value = match[1]?.trim().toLowerCase()
        if (value !== undefined && value !== '') names.add(value)
    }
    if (names.size === 0) {
        const subject = cert.subject
        for (const line of subject.split(/\r?\n/)) {
            const match = /^\s*CN=([^\r\n]+)$/i.exec(line)
            const value = match?.[1]?.trim().toLowerCase()
            if (value !== undefined && value !== '') names.add(value)
        }
    }
    return [...names]
}

export function certificateCoversHostname(
    sanOrCn: string,
    hostname: string
): boolean {
    const candidate = sanOrCn.trim().toLowerCase()
    const host = hostname.trim().toLowerCase()
    if (candidate === host) return true
    if (!candidate.startsWith('*.')) return false
    const suffix = candidate.slice(2)
    if (host === suffix) return false
    if (!host.endsWith(`.${suffix}`)) return false
    const prefix = host.slice(0, host.length - suffix.length - 1)
    return prefix.length > 0 && !prefix.includes('.')
}

function pemCertificates(pem: string): string[] {
    return [
        ...pem.matchAll(
            /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
        ),
    ].map((match) => match[0])
}

export type CertificateValidationSuccess = {
    readonly ok: true
    readonly metadata: {
        readonly subject: string
        readonly issuer: string
        readonly serial: string
        readonly fingerprintSha256: string
        readonly notBefore: Date
        readonly notAfter: Date
        readonly sans: string[]
    }
    readonly pem: string
}

export type CertificateValidationFailure = {
    readonly ok: false
    readonly code: string
    readonly detail: string
}

export type CertificateValidationResult =
    CertificateValidationSuccess | CertificateValidationFailure

/**
 * Validate an issued certificate chain against the requested domains, the
 * persisted private key and the runtime clock. A parse error, bad chain
 * signature, key mismatch, hostname mismatch or invalid validity window is a
 * typed refusal and the caller must not store it as valid.
 */
export function validateIssuedAcmeHttp01Certificate(input: {
    readonly pem: string
    readonly domains: readonly string[]
    readonly privateKeyPem: string
    readonly now: Date
}): CertificateValidationResult {
    const pems = pemCertificates(input.pem)
    if (pems.length === 0) {
        return {
            ok: false,
            code: 'certificate_parse_failed',
            detail: 'ACME certificate download contained no PEM certificate block.',
        }
    }
    const leafPem = pems[0]
    if (leafPem === undefined) {
        return {
            ok: false,
            code: 'certificate_parse_failed',
            detail: 'ACME certificate download contained no PEM certificate block.',
        }
    }
    let leaf: X509Certificate
    try {
        leaf = new X509Certificate(leafPem)
    } catch (error) {
        return {
            ok: false,
            code: 'certificate_parse_failed',
            detail: redactAcmeHttp01Detail(
                `ACME certificate could not be parsed: ${error instanceof Error ? error.message : String(error)}`
            ),
        }
    }

    let publicKeyDer: Buffer
    let leafPublicKeyDer: Buffer
    try {
        publicKeyDer = Buffer.from(
            createPublicKey(input.privateKeyPem).export({
                type: 'spki',
                format: 'der',
            })
        )
        leafPublicKeyDer = Buffer.from(
            leaf.publicKey.export({ type: 'spki', format: 'der' })
        )
    } catch (error) {
        return {
            ok: false,
            code: 'certificate_key_mismatch',
            detail: redactAcmeHttp01Detail(
                `Could not compare certificate and private keys: ${error instanceof Error ? error.message : String(error)}`
            ),
        }
    }
    if (!publicKeyDer.equals(leafPublicKeyDer)) {
        return {
            ok: false,
            code: 'certificate_key_mismatch',
            detail: 'Issued certificate public key does not match the persisted private key.',
        }
    }

    const issuerPem = pems[1]
    if (issuerPem !== undefined) {
        try {
            const issuer = new X509Certificate(issuerPem)
            if (!leaf.verify(issuer.publicKey)) {
                return {
                    ok: false,
                    code: 'certificate_signature_invalid',
                    detail: 'Issued certificate signature does not verify against the downloaded issuer certificate.',
                }
            }
        } catch (error) {
            return {
                ok: false,
                code: 'certificate_signature_invalid',
                detail: redactAcmeHttp01Detail(
                    `Issued certificate chain signature could not be verified: ${error instanceof Error ? error.message : String(error)}`
                ),
            }
        }
    } else if (leaf.issuer === leaf.subject) {
        try {
            if (!leaf.verify(leaf.publicKey)) {
                return {
                    ok: false,
                    code: 'certificate_signature_invalid',
                    detail: 'Self-signed certificate signature does not verify.',
                }
            }
        } catch (error) {
            return {
                ok: false,
                code: 'certificate_signature_invalid',
                detail: redactAcmeHttp01Detail(
                    `Certificate signature could not be verified: ${error instanceof Error ? error.message : String(error)}`
                ),
            }
        }
    }

    const notBefore = new Date(leaf.validFrom)
    const notAfter = new Date(leaf.validTo)
    if (Number.isNaN(notBefore.getTime()) || Number.isNaN(notAfter.getTime())) {
        return {
            ok: false,
            code: 'certificate_parse_failed',
            detail: 'Issued certificate validity dates could not be parsed.',
        }
    }
    if (input.now.getTime() < notBefore.getTime()) {
        return {
            ok: false,
            code: 'certificate_not_yet_valid',
            detail: `Issued certificate is not valid before ${notBefore.toISOString()}.`,
        }
    }
    if (input.now.getTime() >= notAfter.getTime()) {
        return {
            ok: false,
            code: 'certificate_expired',
            detail: `Issued certificate expired at ${notAfter.toISOString()}.`,
        }
    }

    const sans = certificateDnsNames(leaf)
    const missing = input.domains.filter(
        (domain) =>
            !sans.some((entry) => certificateCoversHostname(entry, domain))
    )
    if (missing.length > 0) {
        return {
            ok: false,
            code: 'certificate_hostname_mismatch',
            detail: `Issued certificate does not cover requested hostname(s): ${missing.join(', ')}.`,
        }
    }

    const fingerprintSha256 = leaf.fingerprint256
        .replace(/:/g, '')
        .toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(fingerprintSha256)) {
        return {
            ok: false,
            code: 'certificate_parse_failed',
            detail: 'Issued certificate SHA-256 fingerprint could not be computed.',
        }
    }

    return {
        ok: true,
        pem: input.pem.trim(),
        metadata: {
            subject: leaf.subject.slice(0, 1000),
            issuer: leaf.issuer.slice(0, 1000),
            serial: leaf.serialNumber.slice(0, 200),
            fingerprintSha256,
            notBefore,
            notAfter,
            sans: sans.slice(0, 100),
        },
    }
}
