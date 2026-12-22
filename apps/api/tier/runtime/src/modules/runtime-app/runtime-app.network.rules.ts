import type { RuntimeAppHostnameStatus } from '@deployer/schema/global/runtime/runtime-app-h04-edge'

/** Hostname request limits read from env with bounded defaults. */
export const RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD_DEFAULT = 20
export const RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE_DEFAULT = 10
export const RUNTIME_APP_HOSTNAME_CREATE_RATE_WINDOW_MS = 60_000
export const HOSTNAME_MAX_LENGTH = 253
export const PATH_PREFIX_MAX_LENGTH = 255
export const TLS_EXPIRING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

export const VERIFICATION_RECORD_PREFIX = '_deployer-verify'

export type RuntimeAppHostnameVerificationStatus =
    'verified' | 'pending' | 'unverified' | 'unknown'

export type RuntimeAppTlsStatus =
    'valid' | 'expiring' | 'expired' | 'missing' | 'pending' | 'unknown'

export type RuntimeAppHostnameScheme = 'https' | 'http'

export type RuntimeAppNetworkRuleResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: string; readonly message: string }

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/

function hasControlOrSpace(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        if (code <= 0x20 || code === 0x7f) return true
    }
    return false
}

function fail<T>(
    reason: string,
    message: string
): RuntimeAppNetworkRuleResult<T> {
    return { ok: false, reason, message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toDate(value: unknown): Date | null {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
}

function isReservedHostname(host: string): boolean {
    return (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === 'local' ||
        host.endsWith('.local') ||
        host === 'internal' ||
        host.endsWith('.internal') ||
        host === 'invalid' ||
        host.endsWith('.invalid') ||
        IPV4_PATTERN.test(host) ||
        host.includes(':') ||
        host.startsWith('[')
    )
}

/**
 * Normalize and validate a public DNS hostname.
 *
 * Lowercased, 1..253 chars, dot-separated DNS labels (no wildcard, scheme,
 * path, userinfo, port or reserved/private names). Returns typed reasons so
 * callers can map them to 400 responses without leaking caller input.
 */
export function normalizeHostname(
    raw: unknown
): RuntimeAppNetworkRuleResult<string> {
    if (typeof raw !== 'string') {
        return fail('hostname_invalid', 'Hostname must be a string')
    }
    const host = raw.trim().toLowerCase()
    if (host.length === 0) {
        return fail('hostname_required', 'Hostname is required')
    }
    if (host.length > HOSTNAME_MAX_LENGTH) {
        return fail(
            'hostname_too_long',
            `Hostname must be at most ${String(HOSTNAME_MAX_LENGTH)} characters`
        )
    }
    if (host.includes('*')) {
        return fail('hostname_wildcard', 'Wildcard hostnames are not allowed')
    }
    if (
        host.includes('://') ||
        host.includes('/') ||
        host.includes('?') ||
        host.includes('#') ||
        host.includes('@') ||
        hasControlOrSpace(host)
    ) {
        return fail('hostname_invalid', 'Hostname must contain only DNS labels')
    }
    const labels = host.split('.')
    if (labels.length < 2) {
        return fail(
            'hostname_invalid',
            'Hostname must be a fully qualified DNS name'
        )
    }
    for (const label of labels) {
        if (!DNS_LABEL_PATTERN.test(label)) {
            return fail(
                'hostname_invalid',
                'Hostname contains an invalid DNS label'
            )
        }
    }
    if (isReservedHostname(host)) {
        return fail(
            'hostname_reserved',
            'Hostname is reserved or not a public DNS name'
        )
    }
    return { ok: true, value: host }
}

/** Normalize a route path prefix: starts with `/`, no `..`, <= 255 chars. */
export function normalizePathPrefix(
    raw: unknown
): RuntimeAppNetworkRuleResult<string> {
    if (raw === undefined || raw === null) {
        return { ok: true, value: '/' }
    }
    if (typeof raw !== 'string') {
        return fail('invalid_path_prefix', 'Path prefix must be a string')
    }
    const path = raw.trim()
    if (path.length === 0) {
        return fail('invalid_path_prefix', 'Path prefix must not be empty')
    }
    if (path.length > PATH_PREFIX_MAX_LENGTH) {
        return fail(
            'invalid_path_prefix',
            `Path prefix must be at most ${String(PATH_PREFIX_MAX_LENGTH)} characters`
        )
    }
    if (!path.startsWith('/')) {
        return fail('invalid_path_prefix', 'Path prefix must start with /')
    }
    if (
        hasControlOrSpace(path) ||
        path.includes('?') ||
        path.includes('#') ||
        path.includes('..')
    ) {
        return fail(
            'invalid_path_prefix',
            'Path prefix must not contain spaces, queries, fragments or .. segments'
        )
    }
    return { ok: true, value: path }
}

export function normalizeScheme(
    raw: unknown
): RuntimeAppNetworkRuleResult<RuntimeAppHostnameScheme> {
    if (raw === undefined || raw === null) {
        return { ok: true, value: 'https' }
    }
    if (typeof raw !== 'string') {
        return fail('invalid_scheme', 'Scheme must be https or http')
    }
    const scheme = raw.trim().toLowerCase()
    if (scheme === 'https' || scheme === 'http') {
        return { ok: true, value: scheme }
    }
    return fail('invalid_scheme', 'Scheme must be https or http')
}

export function mappingHostOf(
    domain: string,
    subdomain: string | null | undefined
): string {
    const normalizedDomain = domain.trim().toLowerCase()
    const normalizedSubdomain = subdomain?.trim().toLowerCase() ?? ''
    return normalizedSubdomain === ''
        ? normalizedDomain
        : `${normalizedSubdomain}.${normalizedDomain}`
}

export type ParsedRouteMatcher = {
    readonly hosts: readonly string[]
    readonly pathPrefix: string
}

/** Tolerant parse of `ingress_routes.matcher` jsonb. */
export function parseRouteMatcher(raw: unknown): ParsedRouteMatcher {
    let value = raw
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value)
        } catch {
            return { hosts: [], pathPrefix: '/' }
        }
    }
    if (!isRecord(value)) return { hosts: [], pathPrefix: '/' }
    const hosts: string[] = []
    const seenHosts = new Set<string>()
    if (Array.isArray(value.hosts)) {
        for (const candidate of value.hosts) {
            const normalized = normalizeHostname(candidate)
            if (!normalized.ok) continue
            if (seenHosts.has(normalized.value)) continue
            seenHosts.add(normalized.value)
            hosts.push(normalized.value)
        }
    }
    const pathResult = normalizePathPrefix(value.pathPrefix)
    return {
        hosts,
        pathPrefix: pathResult.ok ? pathResult.value : '/',
    }
}

export type TlsDerivationInput = {
    readonly status?: string | null
    readonly notBefore?: unknown
    readonly notAfter?: unknown
    readonly now: Date
}

export type TlsDerivation = {
    readonly status: RuntimeAppTlsStatus
    readonly reason: string | null
}

/**
 * Derive TLS status from certificate bounds/status and current time.
 * Expiring means at most 30 days remain. Missing/unknown are honest states.
 */
export function deriveTlsStatus(input: TlsDerivationInput): TlsDerivation {
    const rawStatus =
        typeof input.status === 'string'
            ? input.status.trim().toLowerCase()
            : ''
    if (rawStatus === 'revoked') {
        return { status: 'missing', reason: 'certificate_revoked' }
    }
    if (rawStatus === 'superseded') {
        return { status: 'missing', reason: 'certificate_superseded' }
    }
    if (rawStatus === 'missing') {
        return { status: 'missing', reason: 'certificate_missing' }
    }
    if (rawStatus === 'pending') {
        return { status: 'pending', reason: 'certificate_pending' }
    }
    const notBefore = toDate(input.notBefore)
    const notAfter = toDate(input.notAfter)
    if (notBefore !== null && input.now.getTime() < notBefore.getTime()) {
        return { status: 'pending', reason: 'certificate_not_yet_valid' }
    }
    if (notAfter !== null) {
        if (input.now.getTime() >= notAfter.getTime()) {
            return { status: 'expired', reason: 'certificate_expired' }
        }
        if (
            notAfter.getTime() - input.now.getTime() <=
            TLS_EXPIRING_WINDOW_MS
        ) {
            return { status: 'expiring', reason: null }
        }
        return { status: 'valid', reason: null }
    }
    switch (rawStatus) {
        case 'valid':
            return { status: 'valid', reason: null }
        case 'expiring':
            return { status: 'expiring', reason: null }
        case 'expired':
            return { status: 'expired', reason: 'certificate_expired' }
        case '':
            return { status: 'unknown', reason: 'certificate_unknown' }
        default:
            return { status: 'unknown', reason: 'certificate_unknown' }
    }
}

/** Milliseconds until a certificate expires (negative once expired). */
export function msUntilTlsExpiry(
    notAfter: Date | string | null | undefined,
    now: Date
): number | null {
    const date = toDate(notAfter)
    return date === null ? null : date.getTime() - now.getTime()
}

export function isTlsExpiringWithin(
    notAfter: Date | string | null | undefined,
    now: Date,
    windowMs = TLS_EXPIRING_WINDOW_MS
): boolean {
    const remaining = msUntilTlsExpiry(notAfter, now)
    return remaining !== null && remaining > 0 && remaining <= windowMs
}

/** Clean a certificate SAN/domain list, falling back to the host when empty. */
export function certificateSanList(
    domains: unknown,
    fallbackHost?: string | null
): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    if (Array.isArray(domains)) {
        for (const domain of domains) {
            if (typeof domain !== 'string') continue
            const normalized = domain.trim().toLowerCase()
            if (normalized === '' || seen.has(normalized)) continue
            seen.add(normalized)
            result.push(normalized)
        }
    }
    if (result.length === 0 && typeof fallbackHost === 'string') {
        const normalized = fallbackHost.trim().toLowerCase()
        if (normalized !== '') result.push(normalized)
    }
    return result
}

export function composeUrl(input: {
    readonly scheme: RuntimeAppHostnameScheme
    readonly host: string
    readonly pathPrefix: string
}): string {
    const path = input.pathPrefix.startsWith('/')
        ? input.pathPrefix
        : `/${input.pathPrefix}`
    return `${input.scheme}://${input.host}${path}`
}

/**
 * Map project domain verification statuses (pending|verified|failed and
 * tolerant aliases) into the network read vocabulary.
 */
export function mapVerificationStatus(
    raw: unknown
): RuntimeAppHostnameVerificationStatus {
    if (typeof raw !== 'string') return 'unknown'
    switch (raw.trim().toLowerCase()) {
        case 'verified':
            return 'verified'
        case 'pending':
        case 'awaiting':
            return 'pending'
        case 'failed':
        case 'unverified':
            return 'unverified'
        default:
            return 'unknown'
    }
}

/** Map a persisted runtime-app hostname request status into verification. */
export function mapHostnameRequestVerificationStatus(
    status: RuntimeAppHostnameStatus | null | undefined
): RuntimeAppHostnameVerificationStatus {
    switch (status) {
        case 'verified':
        case 'verified_unrouted':
            return 'verified'
        case 'pending_verification':
            return 'pending'
        case 'failed':
        case 'refused':
            return 'unverified'
        default:
            return 'unknown'
    }
}

export function verificationRecordNameFor(host: string): string {
    return `${VERIFICATION_RECORD_PREFIX}.${host}`
}

function normalizeTxtValue(value: string): string {
    let normalized = value.trim()
    if (
        normalized.length >= 2 &&
        normalized.startsWith('"') &&
        normalized.endsWith('"')
    ) {
        normalized = normalized.slice(1, -1).trim()
    }
    return normalized
}

/** Normalize DNS TXT answers (chunks joined per record) into record values. */
export function normalizeTxtRecords(records: unknown): string[] {
    if (!Array.isArray(records)) return []
    const values: string[] = []
    for (const record of records) {
        if (Array.isArray(record)) {
            const chunks = record.filter(
                (chunk): chunk is string => typeof chunk === 'string'
            )
            if (chunks.length === 0) continue
            const value = normalizeTxtValue(chunks.join(''))
            if (value !== '') values.push(value)
        } else if (typeof record === 'string') {
            const value = normalizeTxtValue(record)
            if (value !== '') values.push(value)
        }
    }
    return values
}

/** Exact token match against normalized TXT record values. */
export function matchTxtToken(
    records: unknown,
    token: string
): 'match' | 'mismatch' {
    const expected = normalizeTxtValue(token)
    if (expected === '') return 'mismatch'
    return normalizeTxtRecords(records).includes(expected)
        ? 'match'
        : 'mismatch'
}

export function sanitizeDnsErrorReason(error: unknown): string {
    if (isRecord(error) && typeof error.code === 'string') {
        const code = error.code.trim()
        if (/^[A-Za-z0-9_-]{1,64}$/.test(code)) return code
    }
    return 'dns_lookup_failed'
}

export type HostnameLimits = {
    readonly maxPerWorkload: number
    readonly createRatePerMinute: number
}

function positiveIntFromEnv(
    env: Record<string, string | undefined>,
    name: string,
    fallback: number,
    max: number
): number {
    const raw = env[name]
    if (raw === undefined) return fallback
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed) || parsed < 1) return fallback
    return Math.min(parsed, max)
}

export function readHostnameLimits(
    env: Record<string, string | undefined> = process.env,
    overrides: Partial<HostnameLimits> = {}
): HostnameLimits {
    return {
        maxPerWorkload:
            overrides.maxPerWorkload ??
            positiveIntFromEnv(
                env,
                'RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD',
                RUNTIME_APP_HOSTNAMES_MAX_PER_WORKLOAD_DEFAULT,
                1_000
            ),
        createRatePerMinute:
            overrides.createRatePerMinute ??
            positiveIntFromEnv(
                env,
                'RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE',
                RUNTIME_APP_HOSTNAME_CREATE_RATE_PER_MINUTE_DEFAULT,
                1_000
            ),
    }
}
