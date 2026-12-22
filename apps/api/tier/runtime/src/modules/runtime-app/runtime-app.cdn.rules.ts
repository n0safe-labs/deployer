import { createHash } from 'node:crypto'

import type { CdnPurgeKind } from '@deployer/schema/global/runtime/cdn'
import type { RuntimeAppCdnPurgeStatus } from '@deployer/schema/global/runtime/runtime-app-h04-cdn'

/**
 * Pure H04 CDN purge self-service rules: request validation, canonical
 * fingerprint, target-to-host resolution, provider target mapping and host
 * result status aggregation. No database or network access here.
 */

export const RUNTIME_APP_CDN_PURGE_MAX_TARGETS = 100
export const RUNTIME_APP_CDN_PURGE_RATE_LIMIT_PER_HOUR = 30

export const CDN_CONFIGURATION_DEPENDENCY = 'cdn-configuration'
export const CDN_PROVIDER_DEPENDENCY = 'cdn-purge-provider'

export const CDN_CONFIGURATION_MANUAL_PATH =
    'Operator → Runtime → CDN: add a CDN configuration for the host (cdn_configurations) before purging.'
export const CDN_PROVIDER_MANUAL_PATH =
    'Set CDN_PURGE_ENDPOINT and CDN_PURGE_TOKEN for the runtime and configure an HTTP purge provider in Operator → Runtime → CDN.'

export const CDN_TAG_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/
export const CDN_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/

// eslint-disable-next-line no-control-regex -- reject control characters in CDN targets
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/

export type RuntimeAppCdnPurgeKind = 'all' | 'urls' | 'tags' | 'prefix'

export type RuntimeAppCdnPurgeRequestInput = {
    readonly kind?: unknown
    readonly urls?: unknown
    readonly tags?: unknown
    readonly prefixes?: unknown
    readonly dryRun?: unknown
}

export type ValidatedCdnPurgeUrl = {
    readonly raw: string
    readonly normalizedUrl: string
    readonly host: string
    readonly path: string
}

export type ValidatedCdnPurgeRequest = {
    readonly kind: RuntimeAppCdnPurgeKind
    readonly dryRun: boolean
    readonly urls: readonly ValidatedCdnPurgeUrl[]
    readonly tags: readonly string[]
    readonly prefixes: readonly string[]
    /** Ledger-facing targets: trimmed URLs, tags or prefixes. */
    readonly targets: readonly string[]
}

export type ValidatePurgeRequestResult =
    | { readonly ok: true; readonly request: ValidatedCdnPurgeRequest }
    | { readonly ok: false; readonly reason: string }

export type ProviderPurgeKind = CdnPurgeKind

export type ResolvedHostPurgeTarget = {
    readonly host: string
    readonly providerKind: ProviderPurgeKind
    readonly providerTargets: readonly string[]
    readonly targets: readonly string[]
}

export type ResolveTargetHostsResult = {
    readonly hosts: readonly ResolvedHostPurgeTarget[]
    readonly unmanagedHosts: readonly string[]
}

export type CdnHostResultStatus = 'purged' | 'failed' | 'refused'

export type RuntimeAppCdnHostResult = {
    readonly host: string
    readonly configId: string | null
    readonly provider: string | null
    readonly status: CdnHostResultStatus
    readonly reasonCode: string | null
    readonly detail: Record<string, unknown>
}

export type CdnPurgeAggregateStatus = Exclude<
    RuntimeAppCdnPurgeStatus,
    'pending'
>

export type CdnPurgeAggregation = {
    readonly status: CdnPurgeAggregateStatus
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
}

export type IdempotencyKeyValidation =
    | { readonly ok: true; readonly key: string | null }
    | { readonly ok: false; readonly reason: string; readonly message: string }

function isPurgeKind(value: unknown): value is RuntimeAppCdnPurgeKind {
    return (
        value === 'all' ||
        value === 'urls' ||
        value === 'tags' ||
        value === 'prefix'
    )
}

function asStringArray(
    value: unknown,
    field: string
):
    | { readonly ok: true; readonly values: readonly string[] }
    | {
          readonly ok: false
          readonly reason: string
      } {
    if (value === undefined) return { ok: true, values: [] }
    if (!Array.isArray(value)) {
        return { ok: false, reason: `${field} must be an array` }
    }
    const values: string[] = []
    for (const entry of value) {
        if (typeof entry !== 'string') {
            return { ok: false, reason: `${field} must contain strings` }
        }
        values.push(entry)
    }
    return { ok: true, values }
}

export function parsePurgeUrl(
    raw: string
):
    | { readonly ok: true; readonly url: ValidatedCdnPurgeUrl }
    | { readonly ok: false; readonly reason: string } {
    const candidate = raw.trim()
    if (candidate === '') {
        return { ok: false, reason: 'A URL target must not be empty' }
    }
    if (CONTROL_CHAR_PATTERN.test(candidate)) {
        return {
            ok: false,
            reason: 'A URL target must not contain control characters',
        }
    }
    if (!/^https?:\/\//i.test(candidate)) {
        return {
            ok: false,
            reason: `URL target '${candidate}' must be an absolute http(s) URL`,
        }
    }
    let parsed: URL
    try {
        parsed = new URL(candidate)
    } catch {
        return {
            ok: false,
            reason: `URL target '${candidate}' is not a valid URL`,
        }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
            ok: false,
            reason: `URL target '${candidate}' must use http or https`,
        }
    }
    if (parsed.username !== '' || parsed.password !== '') {
        return {
            ok: false,
            reason: 'URL targets must not include credentials',
        }
    }
    if (parsed.hash !== '') {
        return {
            ok: false,
            reason: 'URL targets must not include a fragment',
        }
    }
    const host = parsed.hostname.trim().toLowerCase().replace(/\.$/u, '')
    if (host === '' || CONTROL_CHAR_PATTERN.test(host)) {
        return {
            ok: false,
            reason: `URL target '${candidate}' has no valid host`,
        }
    }
    let decodedPath: string
    try {
        decodedPath = decodeURIComponent(parsed.pathname)
    } catch {
        return {
            ok: false,
            reason: `URL target '${candidate}' has an invalid path encoding`,
        }
    }
    const rawPath =
        candidate.replace(/^https?:\/\/[^/?#]*/i, '').split(/[?#]/, 1)[0] ?? ''
    let decodedRawPath: string
    try {
        decodedRawPath = decodeURIComponent(rawPath)
    } catch {
        return {
            ok: false,
            reason: `URL target '${candidate}' has an invalid path encoding`,
        }
    }
    const hasTraversal = (path: string) =>
        path.split('/').some((part) => part === '..')
    if (
        hasTraversal(parsed.pathname) ||
        hasTraversal(rawPath) ||
        hasTraversal(decodedPath) ||
        hasTraversal(decodedRawPath) ||
        parsed.pathname.includes('\\') ||
        decodedPath.includes('\\') ||
        rawPath.includes('\\')
    ) {
        return {
            ok: false,
            reason: 'URL targets must not contain parent-directory segments',
        }
    }
    const path = `${parsed.pathname === '' ? '/' : parsed.pathname}${parsed.search}`
    return {
        ok: true,
        url: {
            raw: candidate,
            normalizedUrl: `${parsed.protocol}//${host}${path}`,
            host,
            path,
        },
    }
}

export function validatePurgeRequest(
    input: RuntimeAppCdnPurgeRequestInput
): ValidatePurgeRequestResult {
    if (!isPurgeKind(input.kind)) {
        return {
            ok: false,
            reason: "kind must be one of 'all', 'urls', 'tags' or 'prefix'",
        }
    }
    if (input.dryRun !== undefined && typeof input.dryRun !== 'boolean') {
        return { ok: false, reason: 'dryRun must be a boolean' }
    }
    const rawUrls = asStringArray(input.urls, 'urls')
    if (!rawUrls.ok) return rawUrls
    const rawTags = asStringArray(input.tags, 'tags')
    if (!rawTags.ok) return rawTags
    const rawPrefixes = asStringArray(input.prefixes, 'prefixes')
    if (!rawPrefixes.ok) return rawPrefixes

    const kind = input.kind
    const dryRun = input.dryRun === true
    if (kind === 'all') {
        if (
            rawUrls.values.length > 0 ||
            rawTags.values.length > 0 ||
            rawPrefixes.values.length > 0
        ) {
            return { ok: false, reason: 'An all purge takes no targets' }
        }
        return {
            ok: true,
            request: {
                kind,
                dryRun,
                urls: [],
                tags: [],
                prefixes: [],
                targets: [],
            },
        }
    }

    if (kind === 'urls') {
        if (rawTags.values.length > 0 || rawPrefixes.values.length > 0) {
            return {
                ok: false,
                reason: 'A urls purge accepts only urls targets',
            }
        }
        if (rawUrls.values.length === 0) {
            return {
                ok: false,
                reason: 'A urls purge needs at least one target',
            }
        }
        if (rawUrls.values.length > RUNTIME_APP_CDN_PURGE_MAX_TARGETS) {
            return {
                ok: false,
                reason: `At most ${String(RUNTIME_APP_CDN_PURGE_MAX_TARGETS)} targets are allowed`,
            }
        }
        const urls: ValidatedCdnPurgeUrl[] = []
        const seen = new Set<string>()
        for (const raw of rawUrls.values) {
            const parsed = parsePurgeUrl(raw)
            if (!parsed.ok) return { ok: false, reason: parsed.reason }
            if (seen.has(parsed.url.normalizedUrl)) {
                return {
                    ok: false,
                    reason: 'A target may appear only once',
                }
            }
            seen.add(parsed.url.normalizedUrl)
            urls.push(parsed.url)
        }
        return {
            ok: true,
            request: {
                kind,
                dryRun,
                urls,
                tags: [],
                prefixes: [],
                targets: urls.map((entry) => entry.raw),
            },
        }
    }

    if (kind === 'tags') {
        if (rawUrls.values.length > 0 || rawPrefixes.values.length > 0) {
            return {
                ok: false,
                reason: 'A tags purge accepts only tags targets',
            }
        }
        if (rawTags.values.length === 0) {
            return {
                ok: false,
                reason: 'A tags purge needs at least one target',
            }
        }
        if (rawTags.values.length > RUNTIME_APP_CDN_PURGE_MAX_TARGETS) {
            return {
                ok: false,
                reason: `At most ${String(RUNTIME_APP_CDN_PURGE_MAX_TARGETS)} targets are allowed`,
            }
        }
        const tags: string[] = []
        const seen = new Set<string>()
        for (const raw of rawTags.values) {
            const tag = raw.trim()
            if (!CDN_TAG_PATTERN.test(tag)) {
                return {
                    ok: false,
                    reason: `Tag target '${tag}' must match [A-Za-z0-9._:-]{1,128}`,
                }
            }
            if (seen.has(tag)) {
                return {
                    ok: false,
                    reason: 'A target may appear only once',
                }
            }
            seen.add(tag)
            tags.push(tag)
        }
        return {
            ok: true,
            request: {
                kind,
                dryRun,
                urls: [],
                tags,
                prefixes: [],
                targets: tags,
            },
        }
    }

    if (rawUrls.values.length > 0 || rawTags.values.length > 0) {
        return {
            ok: false,
            reason: 'A prefix purge accepts only prefixes targets',
        }
    }
    if (rawPrefixes.values.length === 0) {
        return {
            ok: false,
            reason: 'A prefix purge needs at least one target',
        }
    }
    if (rawPrefixes.values.length > RUNTIME_APP_CDN_PURGE_MAX_TARGETS) {
        return {
            ok: false,
            reason: `At most ${String(RUNTIME_APP_CDN_PURGE_MAX_TARGETS)} targets are allowed`,
        }
    }
    const prefixes: string[] = []
    const seen = new Set<string>()
    for (const raw of rawPrefixes.values) {
        const prefix = raw.trim()
        if (prefix === '' || !prefix.startsWith('/')) {
            return {
                ok: false,
                reason: `Prefix target '${prefix}' must start with /`,
            }
        }
        if (CONTROL_CHAR_PATTERN.test(prefix)) {
            return {
                ok: false,
                reason: 'Prefix targets must not contain control characters',
            }
        }
        if (seen.has(prefix)) {
            return {
                ok: false,
                reason: 'A target may appear only once',
            }
        }
        seen.add(prefix)
        prefixes.push(prefix)
    }
    return {
        ok: true,
        request: {
            kind,
            dryRun,
            urls: [],
            tags: [],
            prefixes,
            targets: prefixes,
        },
    }
}

export function canonicalJson(value: unknown): string {
    const normalize = (entry: unknown): unknown => {
        if (Array.isArray(entry)) return entry.map(normalize)
        if (entry !== null && typeof entry === 'object') {
            return Object.fromEntries(
                Object.entries(entry as Record<string, unknown>)
                    .filter(([, item]) => item !== undefined)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, item]) => [key, normalize(item)])
            )
        }
        return entry
    }
    return JSON.stringify(normalize(value))
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

/**
 * Canonical request fingerprint. Target arrays are sorted so equivalent
 * unordered target sets share the same fingerprint; dryRun is excluded.
 */
export function cdnPurgeRequestFingerprint(
    request: ValidatedCdnPurgeRequest
): string {
    return sha256Hex(
        canonicalJson({
            kind: request.kind,
            urls: request.urls.map((entry) => entry.normalizedUrl).sort(),
            tags: [...request.tags].sort(),
            prefixes: [...request.prefixes].sort(),
        })
    )
}

export function validateIdempotencyKey(
    raw: string | null | undefined
): IdempotencyKeyValidation {
    if (raw === undefined || raw === null) return { ok: true, key: null }
    if (typeof raw !== 'string') {
        return {
            ok: false,
            reason: 'invalid_idempotency_key',
            message: 'Idempotency key must be a string',
        }
    }
    const key = raw.trim()
    if (!CDN_IDEMPOTENCY_KEY_PATTERN.test(key)) {
        return {
            ok: false,
            reason: 'invalid_idempotency_key',
            message:
                'Idempotency key must be 1 to 200 characters matching [A-Za-z0-9._:-]',
        }
    }
    return { ok: true, key }
}

/**
 * Resolve the purge request against the app's own hosts. For URL purges each
 * URL host must be owned by the app; tags, prefixes and all fan out across
 * every own host. URLs are mapped to their path+query for the CDN provider.
 */
export function resolveTargetHosts(input: {
    readonly request: ValidatedCdnPurgeRequest
    readonly appHosts: readonly string[]
}): ResolveTargetHostsResult {
    const appHosts = [
        ...new Set(
            input.appHosts
                .map((host) => host.trim().toLowerCase().replace(/\.$/u, ''))
                .filter((host) => host !== '')
        ),
    ].sort((left, right) => left.localeCompare(right))
    const appHostSet = new Set(appHosts)

    if (input.request.kind === 'all') {
        return {
            hosts: appHosts.map((host) => ({
                host,
                providerKind: 'all',
                providerTargets: [],
                targets: [],
            })),
            unmanagedHosts: [],
        }
    }
    if (input.request.kind === 'tags') {
        return {
            hosts: appHosts.map((host) => ({
                host,
                providerKind: 'tag',
                providerTargets: [...input.request.tags],
                targets: [...input.request.tags],
            })),
            unmanagedHosts: [],
        }
    }
    if (input.request.kind === 'prefix') {
        return {
            hosts: appHosts.map((host) => ({
                host,
                providerKind: 'path',
                providerTargets: [...input.request.prefixes],
                targets: [...input.request.prefixes],
            })),
            unmanagedHosts: [],
        }
    }

    const byHost = new Map<
        string,
        { readonly paths: string[]; readonly raw: string[] }
    >()
    const unmanaged = new Set<string>()
    for (const url of input.request.urls) {
        if (!appHostSet.has(url.host)) {
            unmanaged.add(url.host)
            continue
        }
        const entry = byHost.get(url.host) ?? { paths: [], raw: [] }
        entry.paths.push(url.path)
        entry.raw.push(url.raw)
        byHost.set(url.host, entry)
    }
    const hosts: ResolvedHostPurgeTarget[] = [...byHost.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([host, entry]) => ({
            host,
            providerKind: 'path' as const,
            providerTargets: [...new Set(entry.paths)],
            targets: entry.raw,
        }))
    return {
        hosts,
        unmanagedHosts: [...unmanaged].sort((left, right) =>
            left.localeCompare(right)
        ),
    }
}

export function aggregateHostResults(
    results: readonly RuntimeAppCdnHostResult[]
): CdnPurgeAggregation {
    if (results.length === 0) {
        return {
            status: 'refused',
            refusalCode: 'cdn_host_unmanaged',
            dependency: CDN_CONFIGURATION_DEPENDENCY,
            manualPath: CDN_CONFIGURATION_MANUAL_PATH,
            error: 'No app host or CDN configuration matched this purge request',
        }
    }
    const notConfigured = results.find(
        (result) =>
            result.status === 'refused' &&
            result.reasonCode === 'not_configured'
    )
    if (notConfigured !== undefined) {
        return {
            status: 'refused',
            refusalCode: 'cdn_provider_unavailable',
            dependency: CDN_PROVIDER_DEPENDENCY,
            manualPath: CDN_PROVIDER_MANUAL_PATH,
            error: `CDN purge provider is not configured for host '${notConfigured.host}'`,
        }
    }
    const purged = results.filter((result) => result.status === 'purged')
    if (purged.length === results.length) {
        return {
            status: 'succeeded',
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
        }
    }
    if (purged.length > 0) {
        return {
            status: 'partial',
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
        }
    }
    const allRefused = results.every((result) => result.status === 'refused')
    if (allRefused) {
        const first = results[0]
        if (first === undefined) {
            return {
                status: 'refused',
                refusalCode: 'cdn_purge_refused',
                dependency: CDN_PROVIDER_DEPENDENCY,
                manualPath: CDN_PROVIDER_MANUAL_PATH,
                error: 'CDN purge was refused',
            }
        }
        const reasonCode = first.reasonCode ?? 'cdn_purge_refused'
        if (reasonCode === 'cdn_host_unmanaged') {
            return {
                status: 'refused',
                refusalCode: 'cdn_host_unmanaged',
                dependency: CDN_CONFIGURATION_DEPENDENCY,
                manualPath: CDN_CONFIGURATION_MANUAL_PATH,
                error: 'One or more purge hosts have no CDN configuration',
            }
        }
        if (reasonCode === 'cdn_configuration_disabled') {
            return {
                status: 'refused',
                refusalCode: 'cdn_configuration_disabled',
                dependency: CDN_CONFIGURATION_DEPENDENCY,
                manualPath: CDN_CONFIGURATION_MANUAL_PATH,
                error: 'One or more purge hosts have a disabled CDN configuration',
            }
        }
        return {
            status: 'refused',
            refusalCode:
                reasonCode === 'invalid_target'
                    ? 'cdn_provider_rejected'
                    : reasonCode,
            dependency: CDN_PROVIDER_DEPENDENCY,
            manualPath: CDN_PROVIDER_MANUAL_PATH,
            error: `CDN purge was refused: ${reasonCode}`,
        }
    }
    const failedHosts = results
        .filter((result) => result.status !== 'purged')
        .map((result) => result.host)
    return {
        status: 'failed',
        refusalCode: null,
        dependency: null,
        manualPath: null,
        error: `CDN purge failed for host(s): ${failedHosts.join(', ')}`,
    }
}
