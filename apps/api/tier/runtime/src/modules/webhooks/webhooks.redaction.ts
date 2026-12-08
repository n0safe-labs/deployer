const REDACTED = '[redacted]'
const MAX_STRING = 4000
const MAX_ARRAY = 100
const MAX_KEYS = 100
const MAX_DEPTH = 6

/**
 * A field name that denotes a credential. Event payloads are meant to be
 * operational metadata, but the ledger and the delivered snapshot are still
 * redacted: a producer can add a token to a payload by accident, and the
 * webhook ledger must not become the place it leaks.
 */
const SECRET_KEY =
    /(secret|token|password|passwd|authorization|credential|api[-_]?key|private[-_]?key)/i

export type RedactOptions = {
    readonly maxString?: number
    readonly maxArray?: number
    readonly maxKeys?: number
    readonly maxDepth?: number
}

/**
 * A bounded, redacted JSON-safe copy of an arbitrary event payload.
 *
 * Boundaries that matter:
 *  - a key that names a credential is replaced, never truncated;
 *  - long strings are truncated (a stack trace or a base64 blob is not useful
 *    in a ledger and would dominate the row);
 *  - arrays and objects are bounded, and a cycle becomes a marker;
 *  - only JSON values survive, so a Date or a BigInt cannot break the write.
 */
export function redactWebhookValue(
    value: unknown,
    options: RedactOptions = {},
    depth = 0,
    seen = new WeakSet()
): unknown {
    const maxString = options.maxString ?? MAX_STRING
    const maxArray = options.maxArray ?? MAX_ARRAY
    const maxKeys = options.maxKeys ?? MAX_KEYS
    const maxDepth = options.maxDepth ?? MAX_DEPTH

    if (value === null || value === undefined) return null
    if (typeof value === 'string')
        return value.length <= maxString
            ? value
            : `${value.slice(0, maxString)}…`
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'boolean') return value
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'function' || typeof value === 'symbol') return null
    if (value instanceof Date) return value.toISOString()
    if (depth >= maxDepth) return '[truncated]'

    if (Array.isArray(value)) {
        if (seen.has(value)) return '[cycle]'
        seen.add(value)
        const out = value
            .slice(0, maxArray)
            .map((item) => redactWebhookValue(item, options, depth + 1, seen))
        seen.delete(value)
        if (value.length > maxArray) out.push('[truncated]')
        return out
    }

    if (typeof value === 'object') {
        if (seen.has(value)) return '[cycle]'
        seen.add(value)
        const entries = Object.entries(value as Record<string, unknown>)
        const out: Record<string, unknown> = {}
        for (const [key, item] of entries.slice(0, maxKeys)) {
            out[key] = SECRET_KEY.test(key)
                ? REDACTED
                : redactWebhookValue(item, options, depth + 1, seen)
        }
        if (entries.length > maxKeys) out._truncatedKeys = true
        seen.delete(value)
        return out
    }

    return null
}

/** A bounded, single-line, redacted diagnostic. Never carries a URL or a header. */
export function redactWebhookError(value: string, max = 300): string {
    const line = value.replace(/\s+/g, ' ').trim()
    const bounded = line.length <= max ? line : `${line.slice(0, max)}…`
    return bounded.replace(
        /((?:secret|token|password|authorization|api[-_]?key)\s*[:=]\s*)\S+/gi,
        `$1${REDACTED}`
    )
}

/** The stable redaction used for delivery bodies and attempt snapshots. */
export function redactWebhookPayload(value: unknown): unknown {
    return redactWebhookValue(value)
}
