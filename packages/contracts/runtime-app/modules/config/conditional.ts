/** Header names used by runtime conditional GET/long-poll responses. */
export const RUNTIME_IF_NONE_MATCH_HEADER = 'if-none-match'
export const RUNTIME_IF_MODIFIED_SINCE_HEADER = 'if-modified-since'
export const RUNTIME_ETAG_HEADER = 'etag'
export const RUNTIME_LAST_MODIFIED_HEADER = 'last-modified'

/** Server-issued watch history cursor format. */
export const RUNTIME_WATCH_CURSOR_PREFIX = 'wcur_'
export const RUNTIME_WATCH_CURSOR_MAX_LENGTH = 512
export const RUNTIME_WATCH_CURSOR_PATTERN = /^wcur_[A-Za-z0-9_-]{8,200}$/

/** Bounded config/flags history and long-poll vocabulary. */
export const RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT = 50
export const RUNTIME_WATCH_HISTORY_LIMIT_MAX = 100
export const RUNTIME_WATCH_POLL_WAIT_DEFAULT_MS = 0
export const RUNTIME_WATCH_POLL_WAIT_MAX_MS = 30_000
export const RUNTIME_WATCH_IF_NONE_MATCH_MAX_LENGTH = 512
export const RUNTIME_WATCH_IF_MODIFIED_SINCE_MAX_LENGTH = 64

export const RUNTIME_FLAG_EVALUATE_BATCH_MAX_ITEMS = 100
export const RUNTIME_FLAG_EVALUATE_BATCH_KEY_MAX_LENGTH = 120

/** True when `raw` is shaped like a server-issued opaque cursor. */
export function isOpaqueWatchCursorId(raw: unknown): raw is string {
    return (
        typeof raw === 'string' &&
        raw.length <= RUNTIME_WATCH_CURSOR_MAX_LENGTH &&
        RUNTIME_WATCH_CURSOR_PATTERN.test(raw)
    )
}

function splitOutsideQuotes(header: string): string[] {
    const tokens: string[] = []
    let current = ''
    let inQuotes = false
    let escaped = false
    for (const character of header) {
        if (escaped) {
            current += character
            escaped = false
            continue
        }
        if (inQuotes && character === '\\') {
            current += character
            escaped = true
            continue
        }
        if (character === '"') {
            inQuotes = !inQuotes
            current += character
            continue
        }
        if (character === ',' && !inQuotes) {
            if (current.trim() !== '') tokens.push(current.trim())
            current = ''
            continue
        }
        current += character
    }
    if (current.trim() !== '') tokens.push(current.trim())
    return tokens
}

/** Normalise an entity tag for weak comparison: strip `W/` and outer quotes. */
export function normalizeEntityTag(raw: string): string {
    let value = typeof raw === 'string' ? raw.trim() : ''
    if (/^W\//i.test(value)) value = value.slice(2).trim()
    if (
        value.length >= 2 &&
        value.startsWith('"') &&
        value.endsWith('"') &&
        !value.endsWith('\\"')
    ) {
        value = value.slice(1, -1)
    }
    return value
}

export function parseIfNoneMatchHeader(
    header: string | null | undefined
): string[] {
    if (typeof header !== 'string') return []
    const trimmed = header.trim()
    if (trimmed === '') return []
    return splitOutsideQuotes(trimmed)
}

/**
 * RFC 9110 weak comparison for If-None-Match: `*`, comma-separated tags, weak
 * `W/` prefixes and stronger/weaker forms of the same opaque tag all match.
 */
export function etagMatchesIfNoneMatch(
    currentEtag: string,
    header: string | null | undefined
): boolean {
    const tokens = parseIfNoneMatchHeader(header)
    if (tokens.length === 0) return false
    if (tokens.includes('*')) return true
    const current = normalizeEntityTag(currentEtag)
    if (current === '') return false
    return tokens.some((token) => normalizeEntityTag(token) === current)
}

/** Parse an HTTP-date (or ISO instant); malformed values are ignored. */
export function parseHttpDate(value: string | null | undefined): Date | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (trimmed === '' || trimmed.length > 64) return null
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) ? new Date(parsed) : null
}

/**
 * HTTP dates have one-second resolution: a resource is not modified when its
 * Last-Modified second is less than or equal to the conditional instant.
 * Malformed dates never satisfy the precondition.
 */
export function ifModifiedSinceMatches(
    currentLastModified: Date | string,
    header: string | null | undefined
): boolean {
    const headerDate = parseHttpDate(header)
    if (headerDate === null) return false
    const current =
        currentLastModified instanceof Date
            ? currentLastModified
            : new Date(currentLastModified)
    if (!Number.isFinite(current.getTime())) return false
    return (
        Math.floor(current.getTime() / 1000) <=
        Math.floor(headerDate.getTime() / 1000)
    )
}

export type RuntimeConditionalInput = {
    readonly etag: string
    readonly lastModified: Date | string
    readonly ifNoneMatch?: string | null
    readonly ifModifiedSince?: string | null
}

/**
 * Conditional GET evaluation. If-None-Match takes precedence over
 * If-Modified-Since whenever a non-blank If-None-Match is supplied. Malformed
 * conditional headers are ignored deterministically (the response is 200).
 */
export function evaluateConditionalNotModified(
    input: RuntimeConditionalInput
): boolean {
    const ifNoneMatch = input.ifNoneMatch ?? null
    if (typeof ifNoneMatch === 'string' && ifNoneMatch.trim() !== '') {
        return etagMatchesIfNoneMatch(input.etag, ifNoneMatch)
    }
    return ifModifiedSinceMatches(input.lastModified, input.ifModifiedSince)
}
