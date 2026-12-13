/**
 * Remove the token (and conventional credential spellings) from any text an
 * error may show. Upstream messages are otherwise passed through: they are the
 * agent's explanation and the caller needs them.
 */
export function redactSecret(value: string, token: string | undefined): string {
    let redacted = value
    // `split`/`join` treats the token literally; a RegExp built from it would
    // break on characters a token may legitimately contain.
    if (token !== undefined && token.length >= 4) {
        redacted = redacted.split(token).join('[REDACTED]')
    }
    redacted = redacted.replace(
        /\b(Bearer|Basic)\s+[^\s,;]+/giu,
        '$1 [REDACTED]'
    )
    redacted = redacted.replace(
        /(x-api-key|authorization)(["']?\s*[:=]\s*["']?)[^\s"',;}]+/giu,
        '$1$2[REDACTED]'
    )
    return redacted
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null) return false
    const prototype = Reflect.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/**
 * Redact every string in a decoded body without mutating the caller's value.
 * Bodies are server-controlled, so redacting the message we write is not
 * enough.
 */
export function redactValue(
    value: unknown,
    token: string | undefined
): unknown {
    if (typeof value === 'string') return redactSecret(value, token)
    if (Array.isArray(value)) {
        return value.map((item) => redactValue(item, token))
    }
    if (isPlainRecord(value)) {
        const result: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(value)) {
            result[key] = redactValue(entry, token)
        }
        return result
    }
    // Dates, Errors and stream-like values are not wire JSON; copying them
    // into a plain record would change their identity and meaning.
    return value
}
