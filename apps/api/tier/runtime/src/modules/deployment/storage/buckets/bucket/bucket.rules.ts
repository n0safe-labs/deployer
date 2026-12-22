/**
 * Pure validation and derivation rules for a managed bucket.
 *
 * Everything here takes values and returns a value: the service composes these
 * with I/O, the controller never re-derives them, and a spec can pin the
 * boundaries without a database or a network.
 */

import type {
    StorageBucketCorsRule,
    StorageBucketLifecycleRule,
} from '@deployer/runtime-contracts/modules/storage-buckets'

export type RuleResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: string }

export const MAX_BUCKET_NAME_LENGTH = 63
export const MIN_BUCKET_NAME_LENGTH = 3
export const MAX_BUCKET_KEY_LENGTH = 1024
export const MAX_PREFIX_LENGTH = 512
export const MAX_CORS_RULES = 20
export const MAX_LIFECYCLE_RULES = 20
export const MIN_PRESIGN_SECONDS = 1
export const MAX_PRESIGN_SECONDS = 604_800
export const MAX_RETENTION_DAYS = 3650

const IPV4_SHAPE = /^\d{1,3}(?:\.\d{1,3}){3}$/
const CORS_METHODS = ['GET', 'PUT', 'POST', 'DELETE', 'HEAD'] as const

/**
 * A DNS-ish bucket name: 3–63 characters, lowercase letters, digits, dashes and
 * dots, starting and ending alphanumeric. Underscores and uppercase are refused
 * because MinIO and S3 disagree about them and a workload URL must be portable.
 */
export function validateBucketName(raw: unknown): RuleResult<string> {
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Bucket name must be a string' }
    }
    const name = raw.trim()
    if (
        name.length < MIN_BUCKET_NAME_LENGTH ||
        name.length > MAX_BUCKET_NAME_LENGTH
    ) {
        return {
            ok: false,
            reason: `Bucket name must be ${String(MIN_BUCKET_NAME_LENGTH)}-${String(MAX_BUCKET_NAME_LENGTH)} characters`,
        }
    }
    if (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(name)) {
        return {
            ok: false,
            reason: 'Bucket name must be lowercase letters, digits, dots or dashes, starting and ending with a letter or digit',
        }
    }
    if (name.includes('..')) {
        return {
            ok: false,
            reason: 'Bucket name must not contain two consecutive dots',
        }
    }
    if (IPV4_SHAPE.test(name)) {
        return {
            ok: false,
            reason: 'Bucket name must not look like an IP address',
        }
    }
    return { ok: true, value: name }
}

/** A key namespace inside a bucket: no leading/trailing slash, no `.`/`..` segments. */
export function normalizeBucketPrefix(raw: unknown): RuleResult<string | null> {
    if (raw === undefined || raw === null || raw === '') {
        return { ok: true, value: null }
    }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Bucket prefix must be a string' }
    }
    if (raw.length > MAX_PREFIX_LENGTH) {
        return {
            ok: false,
            reason: `Bucket prefix must be at most ${String(MAX_PREFIX_LENGTH)} characters`,
        }
    }
    const segments = raw
        .trim()
        .replace(/^\/+/, '')
        .replace(/\/+$/, '')
        .split('/')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        return {
            ok: false,
            reason: 'Bucket prefix must not contain . or .. segments',
        }
    }
    const value = segments.filter((segment) => segment !== '').join('/')
    return { ok: true, value: value === '' ? null : value }
}

export function validateRetentionDays(raw: unknown): RuleResult<number | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (
        typeof raw !== 'number' ||
        !Number.isSafeInteger(raw) ||
        raw < 1 ||
        raw > MAX_RETENTION_DAYS
    ) {
        return {
            ok: false,
            reason: `Retention must be a whole number of days between 1 and ${String(MAX_RETENTION_DAYS)}`,
        }
    }
    return { ok: true, value: raw }
}

export function validateCorsRules(
    raw: unknown
): RuleResult<StorageBucketCorsRule[]> {
    if (raw === undefined || raw === null) return { ok: true, value: [] }
    if (!Array.isArray(raw)) {
        return { ok: false, reason: 'CORS rules must be an array' }
    }
    if (raw.length === 0) return { ok: true, value: [] }
    if (raw.length > MAX_CORS_RULES) {
        return {
            ok: false,
            reason: `At most ${String(MAX_CORS_RULES)} CORS rules are accepted`,
        }
    }
    const rules: StorageBucketCorsRule[] = []
    for (const [index, candidate] of raw.entries()) {
        const rule = validateCorsRule(candidate, index)
        if (!rule.ok) return rule
        rules.push(rule.value)
    }
    return { ok: true, value: rules }
}

function validateCorsRule(
    raw: unknown,
    index: number
): RuleResult<StorageBucketCorsRule> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} must be an object`,
        }
    }
    const candidate = raw as Record<string, unknown>
    const origins = candidate.allowedOrigins
    if (
        !Array.isArray(origins) ||
        origins.length === 0 ||
        origins.length > 20
    ) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} needs 1-20 allowed origins`,
        }
    }
    const normalizedOrigins: string[] = []
    for (const origin of origins) {
        const checked = validateCorsOrigin(origin, index)
        if (!checked.ok) return checked
        if (!normalizedOrigins.includes(checked.value)) {
            normalizedOrigins.push(checked.value)
        }
    }

    const methods = candidate.allowedMethods
    if (!Array.isArray(methods) || methods.length === 0 || methods.length > 5) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} needs 1-5 allowed methods`,
        }
    }
    const normalizedMethods: string[] = []
    for (const method of methods) {
        if (
            typeof method !== 'string' ||
            !(CORS_METHODS as readonly string[]).includes(method)
        ) {
            return {
                ok: false,
                reason: `CORS rule ${String(index + 1)} has an unsupported method (use GET, PUT, POST, DELETE or HEAD)`,
            }
        }
        if (!normalizedMethods.includes(method)) normalizedMethods.push(method)
    }

    const id = candidate.id
    if (id !== undefined && (typeof id !== 'string' || id.length > 64)) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} id must be at most 64 characters`,
        }
    }

    const allowedHeaders = validateHeaderList(
        candidate.allowedHeaders,
        `CORS rule ${String(index + 1)} allowed headers`
    )
    if (!allowedHeaders.ok) return allowedHeaders
    const exposeHeaders = validateHeaderList(
        candidate.exposeHeaders,
        `CORS rule ${String(index + 1)} expose headers`
    )
    if (!exposeHeaders.ok) return exposeHeaders

    const maxAge = candidate.maxAgeSeconds
    if (
        maxAge !== undefined &&
        (typeof maxAge !== 'number' ||
            !Number.isSafeInteger(maxAge) ||
            maxAge < 0 ||
            maxAge > 86_400)
    ) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} max age must be 0-86400 seconds`,
        }
    }

    return {
        ok: true,
        value: {
            ...(typeof id === 'string' ? { id } : {}),
            allowedOrigins: normalizedOrigins,
            allowedMethods:
                normalizedMethods as StorageBucketCorsRule['allowedMethods'],
            ...(allowedHeaders.value.length > 0
                ? { allowedHeaders: allowedHeaders.value }
                : {}),
            ...(exposeHeaders.value.length > 0
                ? { exposeHeaders: exposeHeaders.value }
                : {}),
            ...(typeof maxAge === 'number' ? { maxAgeSeconds: maxAge } : {}),
        },
    }
}

function validateCorsOrigin(raw: unknown, index: number): RuleResult<string> {
    if (typeof raw !== 'string' || raw.trim() === '') {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} has an empty origin`,
        }
    }
    const origin = raw.trim()
    if (origin === '*') return { ok: true, value: '*' }
    if (origin.length > 512) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} origin is longer than 512 characters`,
        }
    }
    let url: URL
    try {
        url = new URL(origin)
    } catch {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} origin must be * or an http(s) origin`,
        }
    }
    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        url.username !== '' ||
        url.password !== '' ||
        url.pathname.replace(/\/+$/, '') !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        return {
            ok: false,
            reason: `CORS rule ${String(index + 1)} origin must be a scheme, host and optional port (no path, query or credentials)`,
        }
    }
    return { ok: true, value: url.origin }
}

function validateHeaderList(raw: unknown, label: string): RuleResult<string[]> {
    if (raw === undefined || raw === null) return { ok: true, value: [] }
    if (!Array.isArray(raw) || raw.length > 50) {
        return { ok: false, reason: `${label} must be at most 50 entries` }
    }
    const headers: string[] = []
    for (const header of raw) {
        if (
            typeof header !== 'string' ||
            header.length === 0 ||
            header.length > 256 ||
            !/^[A-Za-z0-9*._-]+$/.test(header)
        ) {
            return {
                ok: false,
                reason: `${label} contains an invalid header name`,
            }
        }
        if (!headers.includes(header)) headers.push(header)
    }
    return { ok: true, value: headers }
}

export function validateLifecycleRules(
    raw: unknown
): RuleResult<StorageBucketLifecycleRule[]> {
    if (raw === undefined || raw === null) return { ok: true, value: [] }
    if (!Array.isArray(raw)) {
        return { ok: false, reason: 'Lifecycle rules must be an array' }
    }
    if (raw.length === 0) return { ok: true, value: [] }
    if (raw.length > MAX_LIFECYCLE_RULES) {
        return {
            ok: false,
            reason: `At most ${String(MAX_LIFECYCLE_RULES)} lifecycle rules are accepted`,
        }
    }
    const rules: StorageBucketLifecycleRule[] = []
    for (const [index, candidate] of raw.entries()) {
        if (
            typeof candidate !== 'object' ||
            candidate === null ||
            Array.isArray(candidate)
        ) {
            return {
                ok: false,
                reason: `Lifecycle rule ${String(index + 1)} must be an object`,
            }
        }
        const rule = candidate as Record<string, unknown>
        const days = rule.expirationDays
        if (
            typeof days !== 'number' ||
            !Number.isSafeInteger(days) ||
            days < 1 ||
            days > MAX_RETENTION_DAYS
        ) {
            return {
                ok: false,
                reason: `Lifecycle rule ${String(index + 1)} expiration must be 1-${String(MAX_RETENTION_DAYS)} days`,
            }
        }
        if (
            rule.id !== undefined &&
            (typeof rule.id !== 'string' || rule.id.length > 64)
        ) {
            return {
                ok: false,
                reason: `Lifecycle rule ${String(index + 1)} id must be at most 64 characters`,
            }
        }
        const prefix = normalizeBucketPrefix(rule.prefix)
        if (!prefix.ok) return prefix
        rules.push({
            ...(typeof rule.id === 'string' ? { id: rule.id } : {}),
            ...(prefix.value === null ? {} : { prefix: prefix.value }),
            ...(typeof rule.enabled === 'boolean'
                ? { enabled: rule.enabled }
                : {}),
            expirationDays: days,
        })
    }
    return { ok: true, value: rules }
}

/**
 * The configuration actually sent to S3: the explicit lifecycle rules plus the
 * retention column expressed as one rule. Retention wins over a rule that uses
 * the same id, so a screen edit cannot leave a stale expiry behind.
 */
export function buildLifecycleConfiguration(input: {
    readonly rules: readonly StorageBucketLifecycleRule[]
    readonly retentionDays: number | null
    readonly prefix: string | null
}): RuleResult<StorageBucketLifecycleRule[]> {
    const retained = input.retentionDays
    const withoutRetention = input.rules.filter(
        (rule) => rule.id !== 'retention'
    )
    const rules =
        retained === null
            ? [...withoutRetention]
            : [
                  ...withoutRetention,
                  {
                      id: 'retention',
                      ...(input.prefix === null
                          ? {}
                          : { prefix: input.prefix }),
                      enabled: true,
                      expirationDays: retained,
                  },
              ]
    return validateLifecycleRules(rules)
}

export function validateBucketKey(raw: unknown): RuleResult<string> {
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Object key must be a string' }
    }
    const key = raw.trim()
    if (key === '') {
        return { ok: false, reason: 'Object key is required' }
    }
    if (key.length > MAX_BUCKET_KEY_LENGTH) {
        return {
            ok: false,
            reason: `Object key must be at most ${String(MAX_BUCKET_KEY_LENGTH)} characters`,
        }
    }
    if (key.startsWith('/')) {
        return { ok: false, reason: 'Object key must not start with a slash' }
    }
    if (key.split('/').some((segment) => segment === '..')) {
        return { ok: false, reason: 'Object key must not contain .. segments' }
    }
    for (const character of key) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x1f || code === 0x7f) {
            return {
                ok: false,
                reason: 'Object key must not contain control characters',
            }
        }
    }
    return { ok: true, value: key }
}

export function validatePresignInput(input: {
    readonly key: unknown
    readonly expiresSeconds: unknown
}): RuleResult<{ readonly key: string; readonly expiresSeconds: number }> {
    const key = validateBucketKey(input.key)
    if (!key.ok) return key
    const expiry = input.expiresSeconds
    if (
        typeof expiry !== 'number' ||
        !Number.isSafeInteger(expiry) ||
        expiry < MIN_PRESIGN_SECONDS ||
        expiry > MAX_PRESIGN_SECONDS
    ) {
        return {
            ok: false,
            reason: `Presigned URL expiry must be a whole number between ${String(MIN_PRESIGN_SECONDS)} and ${String(MAX_PRESIGN_SECONDS)} seconds`,
        }
    }
    return {
        ok: true,
        value: { key: key.value, expiresSeconds: expiry },
    }
}

/** A listing prefix: relative to the bucket prefix, optional trailing slash, no navigation. */
export function validateObjectListPrefix(
    raw: unknown
): RuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Object prefix must be a string' }
    }
    const trimmed = raw.trim()
    if (trimmed === '') return { ok: true, value: null }
    if (trimmed.length > MAX_PREFIX_LENGTH) {
        return {
            ok: false,
            reason: `Object prefix must be at most ${String(MAX_PREFIX_LENGTH)} characters`,
        }
    }
    if (trimmed.startsWith('/')) {
        return {
            ok: false,
            reason: 'Object prefix must not start with a slash',
        }
    }
    // eslint-disable-next-line no-control-regex -- reject control characters in bucket values
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
        return {
            ok: false,
            reason: 'Object prefix must not contain control characters',
        }
    }
    const segments = trimmed.split('/')
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        return {
            ok: false,
            reason: 'Object prefix must not contain . or .. segments',
        }
    }
    const value = segments.filter((segment) => segment !== '').join('/')
    if (value === '') return { ok: true, value: null }
    return {
        ok: true,
        value: trimmed.endsWith('/') ? `${value}/` : value,
    }
}

export function validateListDelimiter(raw: unknown): RuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'List delimiter must be a string' }
    }
    const value = raw.trim()
    if (value === '') return { ok: true, value: null }
    // eslint-disable-next-line no-control-regex -- reject control characters in bucket values
    if (value.length > 16 || /[\u0000-\u001f\u007f]/.test(value)) {
        return {
            ok: false,
            reason: 'List delimiter must be at most 16 control-free characters',
        }
    }
    return { ok: true, value }
}

export function validateContinuationToken(
    raw: unknown
): RuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Continuation token must be a string' }
    }
    const value = raw.trim()
    if (value === '') return { ok: true, value: null }
    // eslint-disable-next-line no-control-regex -- reject control characters in bucket values
    if (value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) {
        return { ok: false, reason: 'Continuation token is invalid' }
    }
    return { ok: true, value }
}

const BASE64_SHAPE =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export function validateUploadBase64(
    raw: unknown,
    maxBytes: number
): RuleResult<{ readonly base64: string; readonly estimatedBytes: number }> {
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Upload body must be base64 text' }
    }
    if (raw.length > Math.ceil(maxBytes / 3) * 4) {
        return {
            ok: false,
            reason: `Upload exceeds the ${String(maxBytes)} byte limit; use a presigned PUT URL for larger objects`,
        }
    }
    if (!BASE64_SHAPE.test(raw)) {
        return {
            ok: false,
            reason: 'Upload body is not valid base64',
        }
    }
    const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0
    const estimatedBytes = (raw.length / 4) * 3 - padding
    if (estimatedBytes > maxBytes) {
        return {
            ok: false,
            reason: `Upload exceeds the ${String(maxBytes)} byte limit; use a presigned PUT URL for larger objects`,
        }
    }
    return { ok: true, value: { base64: raw, estimatedBytes } }
}

export function validateObjectContentType(
    raw: unknown
): RuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Content type must be a string' }
    }
    // eslint-disable-next-line no-control-regex -- reject control characters in bucket values
    if (/[\u0000-\u001f\u007f]/.test(raw)) {
        return {
            ok: false,
            reason: 'Content type must be at most 256 control-free characters',
        }
    }
    const value = raw.trim()
    if (value === '') return { ok: true, value: null }
    if (value.length > 256) {
        return {
            ok: false,
            reason: 'Content type must be at most 256 control-free characters',
        }
    }
    return { ok: true, value }
}

export function validateExpectedEtag(raw: unknown): RuleResult<string | null> {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string') {
        return { ok: false, reason: 'Expected ETag must be a string' }
    }
    const value = raw.trim().replace(/^"|"$/g, '')
    if (value === '') return { ok: true, value: null }
    // eslint-disable-next-line no-control-regex -- reject control characters in bucket values
    if (value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) {
        return { ok: false, reason: 'Expected ETag is invalid' }
    }
    return { ok: true, value }
}

/** S3 answers with keys prefixed by the bucket namespace; the browser shows relative keys. */
export function relativeBucketKey(
    key: string,
    bucketPrefix: string | null
): string {
    if (bucketPrefix === null || bucketPrefix === '') return key
    return key.startsWith(`${bucketPrefix}/`)
        ? key.slice(bucketPrefix.length + 1)
        : key
}

/** What a health probe says about the row's status. Absent is `failed`, not `degraded`. */
export function deriveBucketStatusFromProbe(probe: {
    readonly exists: boolean
    readonly status: number
    readonly reason: string | null
}): {
    readonly status: 'ready' | 'degraded' | 'failed'
    readonly reason: string | null
} {
    if (probe.exists) return { status: 'ready', reason: null }
    if (probe.status === 404) {
        return {
            status: 'failed',
            reason:
                probe.reason ??
                'The bucket does not exist on the object-storage backend',
        }
    }
    return {
        status: 'degraded',
        reason:
            probe.reason ??
            `The object-storage backend answered HTTP ${String(probe.status)}`,
    }
}

/**
 * A bounded sentence safe to store and return. S3 errors already omit the
 * Authorization header; this strips a signature/credential query parameter a
 * transport or a provider could have embedded in its message anyway.
 */
export function safeBucketErrorText(cause: unknown): string {
    const raw =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'string'
              ? cause
              : 'Unknown object-storage error'
    return raw
        .replace(
            /(X-Amz-(?:Signature|Credential|Security-Token)=)[^&\s"']+/gi,
            '$1[redacted]'
        )
        .replace(
            /(authorization\s*[:=]\s*)(?:Bearer\s+|Basic\s+)?\S+/gi,
            '$1[redacted]'
        )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300)
}

/** The sealed payload: a secret, and the session token a temporary credential needs. */
export type BucketCredentialMaterial = {
    readonly secretAccessKey: string
    readonly sessionToken: string | null
}

export function encodeCredentialMaterial(
    material: BucketCredentialMaterial
): string {
    return JSON.stringify({
        secretAccessKey: material.secretAccessKey,
        ...(material.sessionToken === null
            ? {}
            : { sessionToken: material.sessionToken }),
    })
}

/** Decode a sealed value; a legacy/plain secret is accepted as the secret alone. */
export function decodeCredentialMaterial(
    stored: string
): BucketCredentialMaterial | null {
    const value = stored.trim()
    if (value === '') return null
    if (value.startsWith('{')) {
        try {
            const parsed: unknown = JSON.parse(value)
            if (
                typeof parsed === 'object' &&
                parsed !== null &&
                typeof (parsed as { secretAccessKey?: unknown })
                    .secretAccessKey === 'string'
            ) {
                const token = (parsed as { sessionToken?: unknown })
                    .sessionToken
                return {
                    secretAccessKey: (parsed as { secretAccessKey: string })
                        .secretAccessKey,
                    sessionToken: typeof token === 'string' ? token : null,
                }
            }
            return null
        } catch {
            return null
        }
    }
    return { secretAccessKey: value, sessionToken: null }
}
