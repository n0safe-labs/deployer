/**
 * Small pure helpers the Access screens share. No React, so they have a spec.
 */

/** "Chrome on Linux" from a raw user agent; the raw string for anything unrecognised. */
export function describeDevice(userAgent: string | null): string {
    if (userAgent === null || userAgent.trim() === '') return 'Unknown device'
    const browser = userAgent.includes('Edg/')
        ? 'Edge'
        : userAgent.includes('Firefox/')
          ? 'Firefox'
          : userAgent.includes('Chrome/')
            ? 'Chrome'
            : userAgent.includes('Safari/')
              ? 'Safari'
              : null
    const system = userAgent.includes('Windows')
        ? 'Windows'
        : userAgent.includes('Android')
          ? 'Android'
          : /iPhone|iPad/.test(userAgent)
            ? 'iOS'
            : userAgent.includes('Mac OS X')
              ? 'macOS'
              : userAgent.includes('Linux')
                ? 'Linux'
                : null
    if (browser !== null && system !== null) return `${browser} on ${system}`
    return browser ?? system ?? userAgent
}

/** The word for a risk level in the permission editor. */
export const RISK_WORD: Readonly<Record<string, string>> = {
    read: 'Read',
    write: 'Write',
    admin: 'Admin',
    destructive: 'Destructive',
    reveal: 'Reveal',
}

/** `audit-2026-11-20.csv`: the file name of an export. */
export function auditExportFilename(now: Date): string {
    return `audit-${now.toISOString().slice(0, 10)}.csv`
}

/**
 * Did the failure mean "you may not read this" rather than "the server could not answer"?
 *
 * A denied read cannot succeed on retry, so the screen states the denial instead of the
 * retryable `ReadError` box. oRPC carries the code on the error and sometimes the HTTP status
 * under `data`.
 */
export function isForbiddenError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'FORBIDDEN') return true
    if (candidate.status === 403) return true
    if (candidate.data?.status === 403) return true
    return candidate.data?.code === 'FORBIDDEN'
}

/** The lifetimes offered when minting a key, capped by what the server allows. */
export function expiryChoices(maxDays: number): number[] {
    return [7, 30, 90, 180, 365].filter((days) => days <= maxDays)
}

/** A role name the identity service accepts: a lowercase slug. */
export const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/

/**
 * A role name drafted from its label: "Release manager" becomes `release-manager`. Always a name
 * the identity service accepts, or `''` when the label holds nothing usable.
 */
export function roleSlug(label: string): string {
    const slug = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^[^a-z]+/, '')
        .replace(/-+$/, '')
        .slice(0, 32)
        .replace(/-+$/, '')
    return ROLE_NAME_PATTERN.test(slug) ? slug : ''
}
