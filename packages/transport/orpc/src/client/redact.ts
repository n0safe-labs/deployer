/**
 * Remove credentials from any text an error or tool result may show.
 *
 * This is the additive merge of the three copies that used to live in the SDKs:
 * the `@deployer/sdk` / `@deployer/runtime-sdk` core (literal token removal plus
 * the `Bearer`/`Basic` and `x-api-key`/`authorization` spellings) and the MCP
 * server's patterns (known token shapes, JWTs, and `password|token|…=value`
 * pairs). The MCP patterns are kept verbatim and the SDK core is kept verbatim;
 * only the ordering is new, and it is load-bearing — see `redactSecret`.
 */

/**
 * Redact one string.
 *
 * Order matters, in two places:
 *
 *  1. The literal token runs first, by `split`/`join` (never a RegExp built
 *     from the token — a token may contain characters a pattern would break
 *     on), and only when it is at least 4 characters, so a short coincidental
 *     substring is not treated as the credential.
 *  2. The bearer spellings run BEFORE the `authorization:` spelling. The
 *     authorization pattern matches one non-space run, so on
 *     `Authorization: Bearer <secret>` it would happily replace `<secret>`'s
 *     predecessor — the word `Bearer` — and leave the secret itself in the
 *     text. Consuming the bearer credential first is what keeps that sentence
 *     from leaking.
 */
export function redactSecret(value: string, token?: string): string {
    let redacted = value
    if (token !== undefined && token.length >= 4) {
        redacted = redacted.split(token).join('[REDACTED]')
    }
    redacted = redacted.replace(
        /\b(Bearer|Basic)\s+[^\s,;]+/giu,
        '$1 [REDACTED]'
    )
    redacted = redacted.replace(
        /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/giu,
        '$1 [REDACTED]'
    )
    redacted = redacted.replace(
        /\b(dk_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[abprs]-[A-Za-z0-9-]{8,})/gu,
        '[REDACTED]'
    )
    redacted = redacted.replace(
        /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/gu,
        '[REDACTED]'
    )
    redacted = redacted.replace(
        /(x-api-key|authorization)(["']?\s*[:=]\s*["']?)[^\s"',;}]+/giu,
        '$1$2[REDACTED]'
    )
    redacted = redacted.replace(
        /\b(password|passwd|secret|token|api[-_]?key|authorization|client[-_]?secret)\b(\s*[:=]\s*)(["']?)[^\s"',;]{4,}/giu,
        '$1$2$3[REDACTED]'
    )
    return redacted
}

/** The MCP server's plural spelling of {@link redactSecret} without a token. */
export function redactSecrets(value: string, token?: string): string {
    return redactSecret(value, token)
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
 *
 * Only plain records are recursed into. A `Date`, an `Error` or any other
 * class instance is returned by reference: copying it into a plain object
 * would silently change its identity and drop its prototype, which is worse
 * than leaving a value that is not wire JSON untouched.
 */
export function redactValue(value: unknown, token?: string): unknown {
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
    return value
}

/** The SDK spelling of {@link redactValue}, kept for existing call sites. */
export const redactBody = redactValue

/** A short, single-line, credential-free form safe to put in a tool result. */
export function safeMessage(value: unknown, maxLength = 300): string | null {
    if (typeof value !== 'string') return null
    const compact = redactSecret(value)
        .replace(/\p{Cc}+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
    if (compact.length === 0) return null
    return compact.length <= maxLength
        ? compact
        : `${compact.slice(0, maxLength - 1)}…`
}
