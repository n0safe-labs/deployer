/**
 * Pure helpers for preview environments: address patterns, time to live, expiry math, branch
 * globs and variable diffs. No React, no clock of its own (callers pass `now`), so every function
 * is testable and a screen never contradicts itself between two renders.
 */

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

export const EXPIRING_SOON_MS = 2 * HOUR

// ── time to live ─────────────────────────────────────────────────────────────

export type TtlOption = '6h' | '24h' | '3d' | '7d' | 'merged'

export const TTL_OPTIONS: readonly { value: TtlOption; label: string }[] = [
    { value: '6h', label: '6 hours' },
    { value: '24h', label: '24 hours' },
    { value: '3d', label: '3 days' },
    { value: '7d', label: '7 days' },
    { value: 'merged', label: 'Until merged or closed' },
]

/** Hours a TTL lasts; `null` means it has no clock (it ends with the pull request). */
export function parseTtl(ttl: string): number | null {
    const match = /^(\d+)([hd])$/.exec(ttl.trim())
    if (match === null) return null
    const amount = Number(match[1])
    return match[2] === 'd' ? amount * 24 : amount
}

export function toTtlOption(value: string): TtlOption {
    return TTL_OPTIONS.find((option) => option.value === value)?.value ?? '24h'
}

export function ttlLabel(ttl: TtlOption): string {
    return TTL_OPTIONS.find((option) => option.value === ttl)?.label ?? ttl
}

// ── expiry ───────────────────────────────────────────────────────────────────

function parseTime(value: string | null | undefined): number | null {
    if (value === null || value === undefined) return null
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
}

/** Milliseconds left (negative once expired); `null` when the preview has no expiry. */
export function msUntilExpiry(expiresAt: string | null | undefined, now: number): number | null {
    const end = parseTime(expiresAt)
    return end === null ? null : end - now
}

export function isPastExpiry(expiresAt: string | null | undefined, now: number): boolean {
    const left = msUntilExpiry(expiresAt, now)
    return left !== null && left <= 0
}

/** Expires within `windowMs` (default 2 hours) and is not already gone. */
export function isExpiringSoon(
    expiresAt: string | null | undefined,
    now: number,
    windowMs: number = EXPIRING_SOON_MS
): boolean {
    const left = msUntilExpiry(expiresAt, now)
    return left !== null && left > 0 && left <= windowMs
}

/** Share of the lifetime still left, 0..100; `null` without an expiry. */
export function remainingPercent(
    createdAt: string,
    expiresAt: string | null | undefined,
    now: number
): number | null {
    const end = parseTime(expiresAt)
    const start = parseTime(createdAt)
    if (end === null || start === null) return null
    const total = end - start
    if (total <= 0) return 0
    return Math.min(100, Math.max(0, ((end - now) / total) * 100))
}

export type ExpiryTone = 'motion' | 'idle' | 'fault'

/** Orange while there is plenty of time (work in flight), red when it is nearly gone. */
export function expiryTone(percent: number): ExpiryTone {
    if (percent > 25) return 'motion'
    if (percent < 10) return 'fault'
    return 'idle'
}

/** "5h 12m", "2d 4h", "45 s"; "Expired" once past. */
export function formatCountdown(ms: number | null): string {
    if (ms === null) return 'No expiry'
    if (ms <= 0) return 'Expired'
    if (ms < MINUTE) return `${String(Math.ceil(ms / SECOND))} s`
    if (ms < HOUR) return `${String(Math.floor(ms / MINUTE))}m`
    if (ms < 24 * HOUR) {
        const hours = Math.floor(ms / HOUR)
        const minutes = Math.floor((ms % HOUR) / MINUTE)
        return `${String(hours)}h ${String(minutes).padStart(2, '0')}m`
    }
    const days = Math.floor(ms / (24 * HOUR))
    const hours = Math.floor((ms % (24 * HOUR)) / HOUR)
    return `${String(days)}d ${String(hours)}h`
}

// ── address pattern ──────────────────────────────────────────────────────────

export const DEFAULT_URL_PATTERN = 'pr-{number}.{service}.{domain}'

const TOKENS = ['number', 'service', 'branch', 'domain'] as const

/** Lowercase, dashes, at most 40 characters: safe as a DNS label. */
export function slugify(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/g, '')
}

export interface UrlPatternValues {
    number: number | string
    service: string
    branch?: string
    domain: string
}

/** Fills `{number}`, `{service}`, `{branch}` and `{domain}`; unknown tokens are left as written. */
export function renderUrlPattern(pattern: string, values: UrlPatternValues): string {
    return pattern.replace(/\{(\w+)\}/g, (whole, token: string) => {
        switch (token) {
            case 'number':
                return String(values.number)
            case 'service':
                return slugify(values.service) || 'service'
            case 'branch':
                return slugify(values.branch ?? '') || 'branch'
            case 'domain':
                return values.domain
            default:
                return whole
        }
    })
}

/** What is wrong with a pattern, in words that say what to do; `null` when it is fine. */
export function validateUrlPattern(pattern: string): string | null {
    const text = pattern.trim()
    if (text === '') return 'Enter an address pattern'
    const found = [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '')
    const unknown = found.find((token) => !(TOKENS as readonly string[]).includes(token))
    if (unknown !== undefined) {
        return `{${unknown}} is not a known token. Use {number}, {service}, {branch} or {domain}`
    }
    if (!found.includes('domain')) return 'Include {domain} so the address ends on your base domain'
    if (!found.includes('number') && !found.includes('branch')) {
        return 'Include {number} or {branch} so each preview gets its own address'
    }
    const stripped = text.replace(/\{\w+\}/g, 'x')
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(stripped)) {
        return 'Use lowercase letters, numbers, dots and dashes only'
    }
    return null
}

// ── branch globs ─────────────────────────────────────────────────────────────

/** `*` matches inside one path segment, `**` matches across segments; everything else is literal. */
export function globToRegExp(glob: string): RegExp {
    let source = ''
    for (let index = 0; index < glob.length; index += 1) {
        const char = glob.charAt(index)
        if (char === '*') {
            if (glob.charAt(index + 1) === '*') {
                source += '.*'
                index += 1
            } else {
                source += '[^/]*'
            }
        } else if (char === '?') {
            source += '[^/]'
        } else {
            source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
        }
    }
    return new RegExp(`^${source}$`)
}

export function matchesBranch(glob: string, branch: string): boolean {
    const pattern = glob.trim()
    if (pattern === '') return false
    return globToRegExp(pattern).test(branch)
}

export function matchesAnyBranch(globs: readonly string[], branch: string): boolean {
    return globs.some((glob) => matchesBranch(glob, branch))
}

// ── pull requests ────────────────────────────────────────────────────────────

/** `…/pull/123`, `…/pulls/123`, `…/merge_requests/123`; `null` when there is no number. */
export function prNumberFromUrl(url: string | null | undefined): number | null {
    if (url === null || url === undefined) return null
    const match = /\/(?:pulls?|merge_requests)\/(\d+)(?:[/?#]|$)/.exec(url)
    return match === null ? null : Number(match[1])
}

/** `pr-123.web.example.com` gives 123. */
export function prNumberFromHost(host: string): number | null {
    const match = /^pr-(\d+)[.-]/.exec(host)
    return match === null ? null : Number(match[1])
}

// ── variables ────────────────────────────────────────────────────────────────

export type VariableState = 'inherited' | 'overridden' | 'added' | 'not-copied'

export interface VariableDiffRow {
    key: string
    production: string | null
    preview: string | null
    state: VariableState
}

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/
export function isValidEnvKey(key: string): boolean {
    return ENV_KEY.test(key)
}

/**
 * Compares production with a preview. `copied` says whether the preview inherits production at
 * all; when it does not, every production key is "not copied".
 */
export function diffVariables(
    production: Readonly<Record<string, string>>,
    overrides: Readonly<Record<string, string>>,
    copied: boolean
): VariableDiffRow[] {
    const keys = new Set([...Object.keys(production), ...Object.keys(overrides)])
    const rows: VariableDiffRow[] = []
    for (const key of [...keys].sort()) {
        const prod = production[key] ?? null
        const over = overrides[key] ?? null
        if (over !== null && prod !== null) {
            rows.push({ key, production: prod, preview: over, state: 'overridden' })
        } else if (over !== null) {
            rows.push({ key, production: null, preview: over, state: 'added' })
        } else if (copied) {
            rows.push({ key, production: prod, preview: prod, state: 'inherited' })
        } else {
            rows.push({ key, production: prod, preview: null, state: 'not-copied' })
        }
    }
    return rows
}

/** Key/value rows from a form into a record: blank keys dropped, later rows win. */
export function overridesToRecord(
    rows: readonly { key: string; value: string }[]
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const row of rows) {
        const key = row.key.trim()
        if (key !== '') out[key] = row.value
    }
    return out
}
