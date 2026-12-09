import type {
    CdnCacheRule,
    CdnPurgeKind,
    CdnPurgeOutcome,
    CdnPurgeReasonCode,
} from '@deployer/nest-schema/global/runtime/cdn'

import type { CdnProviderOutcome } from './cdn.provider'

/**
 * CDN rules that need no collaborators.
 *
 * Cache-rule validation, purge-target validation and the published-host parse
 * are pure so the service, the adapter and the specs agree on what a rule or a
 * target means.
 */

export const CDN_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const
export const CDN_WRITE_ROLES = ['owner', 'maintainer', 'deployer'] as const
export const CDN_PLATFORM_ROLES = ['superAdmin', 'admin', 'operator'] as const

export const CDN_MAX_TTL_SECONDS = 31_536_000
export const CDN_PURGE_TIMEOUT_MS = 10_000

const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

/**
 * A cache rule must be unambiguous: a path prefix, a bounded TTL and no second
 * rule for the same pattern. Vary headers are NAMES only.
 */
export function validateCacheRules(
    rules: readonly CdnCacheRule[]
):
    | { readonly ok: true; readonly rules: CdnCacheRule[] }
    | { readonly ok: false; readonly reason: string } {
    if (rules.length > 200) {
        return { ok: false, reason: 'At most 200 cache rules are allowed' }
    }
    const seen = new Set<string>()
    const normalized: CdnCacheRule[] = []
    for (const rule of rules) {
        if (!rule.pattern.startsWith('/')) {
            return {
                ok: false,
                reason: `Rule '${rule.pattern}' must start with /`,
            }
        }
        if (
            !Number.isInteger(rule.ttlSeconds) ||
            rule.ttlSeconds < 0 ||
            rule.ttlSeconds > CDN_MAX_TTL_SECONDS
        ) {
            return {
                ok: false,
                reason: `Rule '${rule.pattern}' has a TTL outside 0..${String(CDN_MAX_TTL_SECONDS)} seconds`,
            }
        }
        if (seen.has(rule.pattern)) {
            return {
                ok: false,
                reason: `Rule '${rule.pattern}' appears more than once`,
            }
        }
        seen.add(rule.pattern)
        const varyHeaders = rule.varyHeaders
        if (varyHeaders !== undefined) {
            const names = new Set<string>()
            for (const header of varyHeaders) {
                if (!HEADER_NAME_PATTERN.test(header)) {
                    return {
                        ok: false,
                        reason: `'${header}' is not a valid header name`,
                    }
                }
                if (names.has(header.toLowerCase())) {
                    return {
                        ok: false,
                        reason: `Header '${header}' appears more than once in a rule`,
                    }
                }
                names.add(header.toLowerCase())
            }
        }
        normalized.push({
            pattern: rule.pattern,
            ttlSeconds: rule.ttlSeconds,
            cacheable: rule.cacheable,
            ...(varyHeaders === undefined
                ? {}
                : { varyHeaders: [...varyHeaders] }),
        })
    }
    return { ok: true, rules: normalized }
}

/** `all` is empty; a path starts with `/`; duplicates are refused before the call. */
export function validatePurgeTargets(input: {
    readonly kind: CdnPurgeKind
    readonly targets: readonly string[]
}): string | null {
    if (input.kind === 'all') {
        return input.targets.length === 0
            ? null
            : 'A purge of everything takes no targets'
    }
    if (input.targets.length === 0) {
        return `A ${input.kind} purge needs at least one target`
    }
    if (input.targets.length > 100) return 'At most 100 targets are allowed'
    if (
        input.kind === 'path' &&
        !input.targets.every((target) => target.startsWith('/'))
    ) {
        return 'Every path target must start with /'
    }
    if (new Set(input.targets).size !== input.targets.length) {
        return 'A target may appear only once'
    }
    return null
}

/** The provider's typed status mapped to the ledger vocabulary. */
export function purgeOutcomeOf(outcome: CdnProviderOutcome): {
    readonly outcome: CdnPurgeOutcome
    readonly reasonCode: CdnPurgeReasonCode | null
} {
    if (outcome.status === 'purged') {
        return { outcome: 'purged', reasonCode: null }
    }
    return { outcome: outcome.status, reasonCode: outcome.reasonCode }
}

const HOST_PATTERN = /Host\(\s*`([^`]+)`\s*\)/g

/**
 * Every host the active ingress publications serve.
 *
 * This is a READ of the one ingress's dataplane: the CDN never publishes a
 * router. A malformed document contributes no host rather than an invented one.
 */
export function publishedHostsOf(documents: readonly unknown[]): string[] {
    const hosts = new Set<string>()
    for (const document of documents) {
        const http = recordOf(document)?.http
        const routers = recordOf(http)?.routers
        const entries = recordOf(routers)
        if (entries === null) continue
        for (const router of Object.values(entries)) {
            const rule = recordOf(router)?.rule
            if (typeof rule !== 'string') continue
            HOST_PATTERN.lastIndex = 0
            let match: RegExpExecArray | null
            while ((match = HOST_PATTERN.exec(rule)) !== null) {
                const host = match[1]
                if (host !== undefined && host.trim() !== '') {
                    hosts.add(host.trim().toLowerCase())
                }
            }
        }
    }
    return [...hosts].sort((left, right) => left.localeCompare(right))
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}
