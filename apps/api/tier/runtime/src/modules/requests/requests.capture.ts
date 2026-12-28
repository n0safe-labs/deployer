import { isRecord } from '@n0safe-labs/type-guards'

/**
 * Bounded, redacted request/response capture.
 *
 * ── REDACTION IS FIRST, THE CAP IS SECOND ───────────────────────────────────
 * A value is inspected and redacted BEFORE it is shortened, so a cap can never
 * leave the first half of an `Authorization` header in the store. The same rule
 * applies to bodies: a JSON document's secret fields are replaced by
 * `[redacted]`, then the remaining text is capped.
 *
 * ── WHAT IS CAPTURED ────────────────────────────────────────────────────────
 * Traefik emits headers only when the access log is configured with
 * `fields.headers` (the platform ingress spec does). It does NOT emit request or
 * response bodies; the body fields remain supported for a proxy/plugin capture
 * path. Absence is `null`, which the drawer says differently from "captured and
 * empty". Every map is bounded by count and value length so one request cannot
 * bloat the store.
 */

/** A body larger than this is cut and flagged; the rest of the event is unaffected. */
export const REQUEST_CAPTURE_MAX_BODY_BYTES = 8 * 1024
/** At most this many headers per direction. */
export const REQUEST_CAPTURE_MAX_HEADERS = 50
/** A single header name + value is cut at this length. */
export const REQUEST_CAPTURE_MAX_HEADER_VALUE = 1024

/**
 * Header names that are credentials by definition. Matching is case-insensitive
 * and deliberately broad (`api[-_]?key`, `*token*`, `*session*`, `*secret*`) so
 * vendor spellings such as `X-Goog-Api-Key` or `X-Custom-Token` never persist.
 */
const SENSITIVE_HEADER =
    /^(?:(?:proxy-)?authorization|cookie|set-cookie|.*(?:api[-_]?key|auth|session|csrf|xsrf|token|secret|credential|passw(?:or)?d).*)$/i

const SENSITIVE_BODY_KEY =
    /(pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|session)/i

/**
 * Query/form pair keys: the body key rule plus standalone credential keys like
 * `?key=`, `?auth=`, or `?signature=` that are not prefixed by a vendor name.
 */
const SENSITIVE_FORM_KEY =
    /(?:pass(?:word|phrase)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|session|csrf|xsrf|(?:^|[-_])(?:key|auth|sig|signature|pwd)(?:$|[-_]))/i

const JWT = /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const BASIC = /\bBasic\s+[A-Za-z0-9+/=]+/gi
const PEM_PRIVATE_KEY =
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
/** AWS access key ids: `AKIA…` (long-lived) and `ASIA…` (temporary). */
const AWS_ACCESS_KEY = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g
/** GitHub tokens: ghp_/gho_/ghu_/ghs_/ghr_. */
const GITHUB_TOKEN = /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g
/** Slack tokens: xoxb/xoxp/xoxa/xoxo/xoxr/xoxs. */
const SLACK_TOKEN = /\bxox[aboprs]-[A-Za-z0-9-]{10,}\b/g
const STRIPE_KEY = /\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b/g
/** Google API keys: `AIza` plus 35 characters. */
const GOOGLE_API_KEY = /\bAIza[0-9A-Za-z_-]{35}\b/g

/**
 * Known credential shapes, applied to EVERY string (a JSON value and plain
 * text alike). Key-based redaction alone misses a token under a harmless key.
 */
const SECRET_SHAPES: readonly {
    readonly pattern: RegExp
    readonly replacement: string
}[] = [
    {
        pattern: PEM_PRIVATE_KEY,
        replacement: '[redacted private key]',
    },
    { pattern: BEARER, replacement: 'Bearer [redacted]' },
    { pattern: BASIC, replacement: 'Basic [redacted]' },
    { pattern: JWT, replacement: '[redacted]' },
    { pattern: AWS_ACCESS_KEY, replacement: '[redacted]' },
    { pattern: GITHUB_TOKEN, replacement: '[redacted]' },
    { pattern: SLACK_TOKEN, replacement: '[redacted]' },
    { pattern: STRIPE_KEY, replacement: '[redacted]' },
    { pattern: GOOGLE_API_KEY, replacement: '[redacted]' },
]

/**
 * `key=value` pairs in a form-encoded body or a URL inside a string, including
 * the first query pair after `?` and fragment pairs after `#`.
 */
const FORM_PAIR = /(^|[?&#;])([^=&\s;?#]+)=([^&;?#\s]*)/g

function redactFormPairs(text: string): string {
    return text.replace(FORM_PAIR, (match, separator: string, key: string) =>
        SENSITIVE_FORM_KEY.test(key)
            ? `${separator}${key}=[redacted]`
            : match
    )
}

/** Replace known credential shapes and sensitive form-encoded values. */
function redactSecretShapes(text: string): string {
    let output = text
    for (const { pattern, replacement } of SECRET_SHAPES) {
        output = output.replace(pattern, replacement)
    }
    return redactFormPairs(output)
}

export type CapturedHeaders = {
    readonly headers: Record<string, string> | null
    readonly truncated: boolean
}

export type CapturedBody = {
    readonly text: string | null
    readonly truncated: boolean
}

export type RequestCapture = {
    readonly requestHeaders: Record<string, string> | null
    readonly responseHeaders: Record<string, string> | null
    readonly requestBody: string | null
    readonly responseBody: string | null
    readonly truncated: boolean
}

/**
 * A credential header name is replaced whole, whatever its casing or length.
 * Other headers still have credential shapes and sensitive URL/form pairs
 * removed: legacy or malicious records can place tokens in `Referer`,
 * `Location`, or an arbitrary header name. Redaction happens before the cap.
 */
export function redactHeaderValue(name: string, value: string): string {
    if (SENSITIVE_HEADER.test(name.trim())) return '[redacted]'
    return redactSecretShapes(value)
}

function headerEntries(value: unknown): [string, string][] {
    if (!isRecord(value)) return []
    return Object.entries(value).flatMap(([name, raw]) => {
        if (typeof raw === 'string') return [[name, raw]]
        if (Array.isArray(raw)) {
            const first = raw.find((entry) => typeof entry === 'string')
            return typeof first === 'string' ? [[name, first]] : []
        }
        if (typeof raw === 'number' || typeof raw === 'boolean') {
            return [[name, String(raw)]]
        }
        return []
    })
}

function boundedHeaders(
    value: unknown,
    prefix?: 'request_' | 'response_'
): CapturedHeaders {
    const entries =
        prefix === undefined
            ? headerEntries(value)
            : Object.entries(isRecord(value) ? value : {}).flatMap(
                  ([name, raw]) => {
                      if (!name.toLowerCase().startsWith(prefix)) return []
                      if (name.slice(prefix.length).toLowerCase() === 'body') {
                          return []
                      }
                      const header = headerEntries({ [name]: raw })
                      return header.map(([key, entry]) => [
                          key.slice(prefix.length),
                          entry,
                      ])
                  }
              )
    if (entries.length === 0) return { headers: null, truncated: false }

    let truncated = false
    const headers: Record<string, string> = {}
    for (const [name = '', raw = ''] of entries.slice(
        0,
        REQUEST_CAPTURE_MAX_HEADERS
    )) {
        const redacted = redactHeaderValue(name, raw)
        const value =
            redacted.length <= REQUEST_CAPTURE_MAX_HEADER_VALUE
                ? redacted
                : redacted.slice(0, REQUEST_CAPTURE_MAX_HEADER_VALUE)
        if (value.length !== redacted.length) truncated = true
        headers[name] = value
    }
    if (entries.length > REQUEST_CAPTURE_MAX_HEADERS) truncated = true
    return { headers, truncated }
}

function redactJsonValue(value: unknown, depth: number): unknown {
    if (depth > 6) return '[truncated]'
    if (Array.isArray(value)) {
        return value
            .slice(0, 100)
            .map((entry) => redactJsonValue(entry, depth + 1))
    }
    // A string value is redacted by SHAPE too: a JWT under `note` is still a
    // credential. This is the branch the JSON path used to skip.
    if (typeof value === 'string') return redactSecretShapes(value)
    if (!isRecord(value)) return value
    const output: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        output[key] = SENSITIVE_BODY_KEY.test(key)
            ? '[redacted]'
            : redactJsonValue(entry, depth + 1)
    }
    return output
}

function textBody(value: unknown): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    return null
}

/**
 * Redact then cap a body.
 *
 * A JSON body is redacted structurally (keys are matched and every string value
 * has credential shapes removed); any other text — including a form-encoded
 * body — has the same shapes and sensitive `key=value` pairs replaced.
 */
export function redactBody(raw: string): CapturedBody {
    let redacted = redactSecretShapes(raw)
    try {
        const parsed: unknown = JSON.parse(raw)
        if (isRecord(parsed) || Array.isArray(parsed)) {
            redacted = JSON.stringify(redactJsonValue(parsed, 0))
        }
    } catch {
        // Not JSON: the shape redaction above is the whole rule.
    }

    const bytes = Buffer.from(redacted, 'utf8')
    if (bytes.byteLength <= REQUEST_CAPTURE_MAX_BODY_BYTES) {
        return { text: redacted, truncated: false }
    }
    return {
        text: bytes
            .subarray(0, REQUEST_CAPTURE_MAX_BODY_BYTES)
            .toString('utf8'),
        truncated: true,
    }
}

function bodyFrom(
    source: Record<string, unknown>,
    ...keys: string[]
): CapturedBody {
    for (const key of keys) {
        const value = textBody(source[key])
        if (value !== null) return redactBody(value)
    }
    return { text: null, truncated: false }
}

/**
 * The capture of one access-log record, or null when the record carries none.
 *
 * Header maps may be emitted as a nested object (`RequestHeaders`) or flattened
 * (`request_User-Agent`). Bodies use the same two spellings. The result is
 * redacted and bounded; it never contains the raw value that was read.
 */
export function captureOfAccessLogRecord(
    source: Record<string, unknown>
): RequestCapture | null {
    const nestedRequest = boundedHeaders(source.RequestHeaders)
    const nestedResponse = boundedHeaders(source.ResponseHeaders)
    const flatRequest =
        nestedRequest.headers === null
            ? boundedHeaders(source, 'request_')
            : { headers: null, truncated: false }
    const flatResponse =
        nestedResponse.headers === null
            ? boundedHeaders(source, 'response_')
            : { headers: null, truncated: false }

    const requestHeaders = nestedRequest.headers ?? flatRequest.headers
    const responseHeaders = nestedResponse.headers ?? flatResponse.headers
    const requestBody = bodyFrom(
        source,
        'request_body',
        'RequestBody',
        'requestBody'
    )
    const responseBody = bodyFrom(
        source,
        'response_body',
        'ResponseBody',
        'responseBody'
    )

    if (
        requestHeaders === null &&
        responseHeaders === null &&
        requestBody.text === null &&
        responseBody.text === null
    ) {
        return null
    }

    return {
        requestHeaders,
        responseHeaders,
        requestBody: requestBody.text,
        responseBody: responseBody.text,
        truncated:
            nestedRequest.truncated ||
            nestedResponse.truncated ||
            flatRequest.truncated ||
            flatResponse.truncated ||
            requestBody.truncated ||
            responseBody.truncated,
    }
}
