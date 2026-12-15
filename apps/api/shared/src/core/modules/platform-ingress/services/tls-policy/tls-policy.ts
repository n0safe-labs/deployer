/**
 * TLS policy — pure translation of the operator's TLS settings into Traefik
 * dynamic configuration and static ACME resolver arguments.
 *
 * The database and the file volume live in the services beside this file; this
 * module has no collaborators, so the behavior is testable as values in and
 * values out.
 */

import { TRAEFIK_ACME_RESOLVER } from '../lane-traefik-config/lane-traefik-config'

import type { AcmeSettings } from './tls-settings.service'
import type { LaneTraefikConfig } from '../lane-traefik-config/lane-traefik-config'

export const TLS_MIDDLEWARE_REDIRECT = 'tls-https-redirect'
export const TLS_MIDDLEWARE_HSTS = 'tls-hsts'

export type TlsPolicy = {
    minVersion: '1.2' | '1.3'
    cipherSuites: string[]
    hsts: {
        enabled: boolean
        maxAgeSeconds: number
        includeSubdomains: boolean
        preload: boolean
    }
    httpsRedirect: boolean
}

export type TlsPolicyCandidate = {
    readonly minVersion?: string
    readonly cipherSuites?: unknown
    readonly hsts?: unknown
    readonly httpsRedirect?: unknown
}

export type TlsCertificateFileRef = {
    host: string
    certFile: string
    keyFile: string
}

export const DEFAULT_TLS_POLICY: TlsPolicy = {
    minVersion: '1.2',
    cipherSuites: [],
    hsts: {
        enabled: true,
        maxAgeSeconds: 31_536_000,
        includeSubdomains: true,
        preload: false,
    },
    httpsRedirect: true,
}

const TLS_CIPHER_SUITE = /^TLS_[A-Z0-9_]+$/
const ACME_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** `example.com`/`.org`/`.net` are reserved for documentation: never a usable ACME contact. */
const RESERVED_EMAIL_DOMAIN = /(^|\.)example\.(com|net|org)$/i

/** Whether Let's Encrypt will accept this contact. Mirrors the Traefik supervisor's rule. */
export function isUsableAcmeEmail(email: string | undefined): boolean {
    const value = email?.trim()
    if (value === undefined || value === '') return false
    if (!ACME_EMAIL.test(value)) return false
    const domain = value.split('@')[1] ?? ''
    return !RESERVED_EMAIL_DOMAIN.test(domain)
}

/** An https:// URL with a host; the ACME client only talks to HTTPS directories. */
export function isHttpsDirectoryUrl(value: string | undefined): boolean {
    const trimmed = value?.trim() ?? ''
    if (!trimmed.startsWith('https://')) return false
    try {
        const url = new URL(trimmed)
        return url.protocol === 'https:' && url.hostname !== ''
    } catch {
        return false
    }
}

/** Validate the operator's TLS policy; null when valid, else one readable reason. */
export function validateTlsPolicy(policy: TlsPolicyCandidate): string | null {
    if (policy.minVersion !== '1.2' && policy.minVersion !== '1.3') {
        return 'TLS minimum version must be 1.2 or 1.3.'
    }
    if (!Array.isArray(policy.cipherSuites)) {
        return 'TLS cipher suites must be a list.'
    }
    const suites = policy.cipherSuites as unknown[]
    if (suites.length > 32) {
        return 'TLS cipher suites may list at most 32 entries.'
    }
    const seen = new Set<string>()
    for (const suite of suites) {
        if (typeof suite !== 'string') {
            return `Unsupported TLS cipher suite type "${typeof suite}".`
        }
        if (!TLS_CIPHER_SUITE.test(suite)) {
            return `Unsupported TLS cipher suite "${suite}".`
        }
        if (seen.has(suite)) {
            return `Duplicate TLS cipher suite "${suite}".`
        }
        seen.add(suite)
    }
    const hsts = policy.hsts
    if (hsts === null || typeof hsts !== 'object') {
        return 'HSTS settings are required.'
    }
    const hstsRecord = hsts as Record<string, unknown>
    if (
        typeof hstsRecord.enabled !== 'boolean' ||
        typeof hstsRecord.includeSubdomains !== 'boolean' ||
        typeof hstsRecord.preload !== 'boolean'
    ) {
        return 'HSTS toggles must be true or false.'
    }
    if (
        typeof hstsRecord.maxAgeSeconds !== 'number' ||
        !Number.isInteger(hstsRecord.maxAgeSeconds) ||
        hstsRecord.maxAgeSeconds < 0 ||
        hstsRecord.maxAgeSeconds > 63_072_000
    ) {
        return 'HSTS max age must be between 0 and 63072000 seconds.'
    }
    if (typeof policy.httpsRedirect !== 'boolean') {
        return 'HTTPS redirect must be true or false.'
    }
    return null
}

function attachMiddleware(
    router: LaneTraefikConfig['http']['routers'][string],
    name: string
): void {
    const current = router.middlewares ?? []
    if (current.includes(name)) return
    router.middlewares = [...current, name]
}

/**
 * Apply the TLS policy and uploaded certificate files onto a lane config.
 *
 * Pure: the input configuration is never mutated. Routers keep every route,
 * service, middleware and transport field they already carried; only the TLS
 * options, the policy middlewares and the certificate list are added or merged.
 */
export function applyTlsPolicyToLaneConfig(
    config: LaneTraefikConfig,
    input: {
        policy: TlsPolicy
        certificates: readonly TlsCertificateFileRef[]
    }
): LaneTraefikConfig {
    const { policy, certificates } = input
    const next = structuredClone(config)

    if (policy.httpsRedirect) {
        next.http.middlewares = {
            ...(next.http.middlewares ?? {}),
            [TLS_MIDDLEWARE_REDIRECT]: {
                redirectScheme: { scheme: 'https', permanent: true },
            },
        }
        for (const router of Object.values(next.http.routers)) {
            if (!router.entryPoints.includes('public')) continue
            attachMiddleware(router, TLS_MIDDLEWARE_REDIRECT)
        }
    }

    if (policy.hsts.enabled) {
        next.http.middlewares = {
            ...(next.http.middlewares ?? {}),
            [TLS_MIDDLEWARE_HSTS]: {
                headers: {
                    stsSeconds: policy.hsts.maxAgeSeconds,
                    stsIncludeSubdomains: policy.hsts.includeSubdomains,
                    stsPreload: policy.hsts.preload,
                    forceSTSHeader: true,
                },
            },
        }
        for (const router of Object.values(next.http.routers)) {
            const tlsRouter =
                router.tls !== undefined ||
                router.entryPoints.includes('public-tls')
            if (!tlsRouter) continue
            attachMiddleware(router, TLS_MIDDLEWARE_HSTS)
        }
    }

    const tls = next.tls ?? {}
    const existingOptions = tls.options ?? {}
    const existingDefault = existingOptions.default ?? {}
    const nextDefault = {
        ...existingDefault,
        minVersion:
            policy.minVersion === '1.3' ? 'VersionTLS13' : 'VersionTLS12',
    }
    if (policy.cipherSuites.length > 0) {
        nextDefault.cipherSuites = [...policy.cipherSuites]
    } else {
        delete nextDefault.cipherSuites
    }
    tls.options = { ...existingOptions, default: nextDefault }

    if (certificates.length > 0) {
        const byCertFile = new Map<
            string,
            { certFile: string; keyFile: string; stores?: string[] }
        >()
        for (const existing of tls.certificates ?? []) {
            byCertFile.set(existing.certFile, existing)
        }
        for (const certificate of certificates) {
            byCertFile.set(certificate.certFile, {
                certFile: certificate.certFile,
                keyFile: certificate.keyFile,
                stores: ['default'],
            })
        }
        tls.certificates = [...byCertFile.values()]
    }
    next.tls = tls
    return next
}

/**
 * Traefik static arguments for the ACME resolver. Refuses when a precondition
 * (a usable contact email, an HTTPS directory, or a DNS provider for DNS-01) is
 * missing instead of starting an ingress that cannot obtain certificates.
 */
export function buildAcmeResolverArgs(input: {
    settings: AcmeSettings
    resolverName?: string
    dnsProviderType?: string | null
    storagePath?: string
}): { ok: true; args: string[] } | { ok: false; reason: string } {
    const { settings } = input
    if (!isUsableAcmeEmail(settings.email)) {
        return {
            ok: false,
            reason: 'ACME needs a usable contact email address (not empty, malformed, or an example.com/net/org address).',
        }
    }
    if (!isHttpsDirectoryUrl(settings.caDirectoryUrl)) {
        return {
            ok: false,
            reason: 'ACME needs an https:// CA directory URL.',
        }
    }
    const trimmedResolver = input.resolverName?.trim() ?? ''
    const resolver =
        trimmedResolver === '' ? TRAEFIK_ACME_RESOLVER : trimmedResolver
    const prefix = `--certificatesresolvers.${resolver}.acme`
    const args = [
        `${prefix}.email=${settings.email.trim()}`,
        `${prefix}.caserver=${settings.caDirectoryUrl.trim()}`,
        `${prefix}.storage=${input.storagePath ?? '/acme/acme.json'}`,
    ]
    switch (settings.challenge) {
        case 'dns-01': {
            const provider = input.dnsProviderType?.trim() ?? ''
            if (provider === '') {
                return {
                    ok: false,
                    reason: 'DNS-01 needs a DNS provider account type',
                }
            }
            args.push(`${prefix}.dnschallenge.provider=${provider}`)
            break
        }
        case 'http-01':
            args.push(`${prefix}.httpchallenge.entrypoint=public`)
            break
        default:
            return { ok: false, reason: 'Unsupported ACME challenge type.' }
    }
    return { ok: true, args }
}
