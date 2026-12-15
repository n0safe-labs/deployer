import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto'

import { TlsCertificateInvalid } from '../errors/tls-certificate-errors'

/** Metadata read from the leaf certificate of a PEM chain. */
export type ParsedCertificateChain = {
    readonly fingerprintSha256: string
    readonly serialNumber: string
    readonly issuer: string | null
    readonly subject: string | null
    readonly notBefore: Date
    readonly notAfter: Date
    readonly domains: string[]
    readonly leafCertificate: X509Certificate
}

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Normalize and validate a certificate hostname.
 *
 * Accepts a DNS hostname or a single leading wildcard (`*.example.com`), lowercases it
 * and strips one trailing dot. Schemes, paths, ports, whitespace and empty/overlong
 * names are rejected with `TlsCertificateInvalid`.
 */
export function normalizeCertificateHost(input: string): string {
    const trimmed = input.trim().toLowerCase()
    if (trimmed === '') {
        throw new TlsCertificateInvalid({ reason: 'Hostname is required.' })
    }
    if (/\s/.test(trimmed)) {
        throw new TlsCertificateInvalid({
            reason: `Hostname must not contain whitespace: '${input}'.`,
        })
    }
    if (
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        trimmed.includes(':') ||
        trimmed.includes('?') ||
        trimmed.includes('#') ||
        trimmed.includes('@')
    ) {
        throw new TlsCertificateInvalid({
            reason: `Hostname must be a bare DNS name without scheme, port or path: '${input}'.`,
        })
    }
    const host = trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed
    if (host === '' || host.length > 253) {
        throw new TlsCertificateInvalid({
            reason: `Hostname must be between 1 and 253 characters: '${input}'.`,
        })
    }
    const wildcard = host.startsWith('*.')
    const name = wildcard ? host.slice(2) : host
    if (name === '' || name.includes('*')) {
        throw new TlsCertificateInvalid({
            reason: `Hostname has an invalid wildcard: '${input}'.`,
        })
    }
    const labels = name.split('.')
    if (labels.some((label) => !DNS_LABEL.test(label))) {
        throw new TlsCertificateInvalid({
            reason: `Hostname is not a valid DNS name: '${input}'.`,
        })
    }
    return host
}

function splitPemBlocks(pem: string): { certificates: string[] } {
    if (typeof pem !== 'string' || pem.trim() === '') {
        throw new TlsCertificateInvalid({
            reason: 'Certificate chain PEM is required.',
        })
    }
    const certificates: string[] = []
    let remainder = pem
    for (const match of pem.matchAll(PEM_BLOCK)) {
        const label = match[1]
        if (label !== 'CERTIFICATE') {
            throw new TlsCertificateInvalid({
                reason: `Only CERTIFICATE PEM blocks are accepted in the certificate chain (found ${label ?? 'unknown'}).`,
            })
        }
        certificates.push(match[0])
        remainder = remainder.replace(match[0], '')
    }
    if (remainder.trim() !== '') {
        throw new TlsCertificateInvalid({
            reason: 'Certificate chain contains text outside PEM blocks.',
        })
    }
    if (certificates.length === 0) {
        throw new TlsCertificateInvalid({
            reason: 'Certificate chain must contain at least one CERTIFICATE PEM block.',
        })
    }
    return { certificates }
}

function parseDnsNames(certificate: X509Certificate): string[] {
    const san = certificate.subjectAltName ?? ''
    const domains: string[] = []
    for (const entry of san.split(',')) {
        const value = entry.trim()
        if (!value.startsWith('DNS:')) continue
        const raw = value.slice('DNS:'.length).trim()
        let domain: string
        try {
            domain = normalizeCertificateHost(raw)
        } catch {
            throw new TlsCertificateInvalid({
                reason: `Certificate subjectAltName contains an invalid DNS name '${raw}'.`,
            })
        }
        if (!domains.includes(domain)) domains.push(domain)
    }
    return domains
}

function commonNameOf(subject: string): string | null {
    const match = /(?:^|[,\n])\s*CN\s*=\s*([^,\n]+)/i.exec(subject)
    const value = match?.[1]?.trim() ?? ''
    return value === '' ? null : value
}

/**
 * Parse a PEM certificate chain and read the leaf's metadata.
 *
 * The leaf is the first CERTIFICATE block. Every block in the chain must be a parseable
 * CERTIFICATE. Domains are the certificate's DNS subjectAltName entries (lowercased,
 * deduplicated) plus a valid DNS common name when present.
 */
export function parseCertificateChain(pem: string): ParsedCertificateChain {
    const { certificates } = splitPemBlocks(pem)
    const parsed: X509Certificate[] = []
    for (const block of certificates) {
        try {
            parsed.push(new X509Certificate(block))
        } catch {
            throw new TlsCertificateInvalid({
                reason: 'Certificate chain contains an unparseable certificate.',
            })
        }
    }
    const leaf = parsed[0]
    if (leaf === undefined) {
        throw new TlsCertificateInvalid({
            reason: 'Certificate chain must contain at least one certificate.',
        })
    }
    const notBefore = new Date(leaf.validFrom)
    const notAfter = new Date(leaf.validTo)
    if (Number.isNaN(notBefore.getTime()) || Number.isNaN(notAfter.getTime())) {
        throw new TlsCertificateInvalid({
            reason: 'Certificate has unreadable validity dates.',
        })
    }
    const domains = parseDnsNames(leaf)
    const cn = commonNameOf(leaf.subject)
    if (cn !== null) {
        try {
            const normalizedCn = normalizeCertificateHost(cn)
            if (!domains.includes(normalizedCn)) domains.push(normalizedCn)
        } catch {
            // A non-hostname CN (e.g. a legacy organisation name) is ignored when SANs exist;
            // without any DNS name at all the certificate cannot cover a host.
        }
    }
    if (domains.length === 0) {
        throw new TlsCertificateInvalid({
            reason: 'Certificate contains no DNS names.',
        })
    }
    return {
        fingerprintSha256: leaf.fingerprint256.replace(/:/g, '').toLowerCase(),
        serialNumber: leaf.serialNumber,
        issuer: leaf.issuer === '' ? null : leaf.issuer,
        subject: leaf.subject === '' ? null : leaf.subject,
        notBefore,
        notAfter,
        domains,
        leafCertificate: leaf,
    }
}

/** Whether the certificate's DNS names cover `host` exactly or via a single-label wildcard. */
export function certificateCoversHost(
    certDomains: readonly string[],
    host: string
): boolean {
    const target = host.trim().toLowerCase().replace(/\.$/, '')
    if (target === '') return false
    for (const raw of certDomains) {
        const pattern = raw.trim().toLowerCase().replace(/\.$/, '')
        if (pattern === target) return true
        if (!pattern.startsWith('*.')) continue
        const suffix = pattern.slice(2)
        if (suffix === '' || !target.endsWith(`.${suffix}`)) continue
        const prefix = target.slice(0, target.length - suffix.length - 1)
        if (prefix !== '' && !prefix.includes('.')) return true
    }
    return false
}

/** Whether `privateKeyPem` is the private key paired with `certificate`. */
export function certificateMatchesPrivateKey(
    certificate: X509Certificate,
    privateKeyPem: string
): boolean {
    try {
        const key: KeyObject = createPrivateKey(privateKeyPem)
        return certificate.checkPrivateKey(key)
    } catch {
        return false
    }
}
