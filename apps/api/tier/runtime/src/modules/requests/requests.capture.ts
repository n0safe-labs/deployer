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
 * Traefik only emits these when the access log is configured with
 * `fields.headers` (and, for bodies, a body field). Absence is `null`, which the
 * drawer says differently from "captured and empty". Every map is bounded by
 * count and value length so one request cannot bloat the store.
 */

/** A body larger than this is cut and flagged; the rest of the event is unaffected. */
export const REQUEST_CAPTURE_MAX_BODY_BYTES = 8 * 1024
/** At most this many headers per direction. */
export const REQUEST_CAPTURE_MAX_HEADERS = 50
/** A single header name + value is cut at this length. */
export const REQUEST_CAPTURE_MAX_HEADER_VALUE = 1024

const SENSITIVE_HEADER =
    /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|x-session-id|x-secret.*|.*-secret.*|.*-token.*)$/i

const SENSITIVE_BODY_KEY =
    /(pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|session)/i

const JWT = /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi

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

/** A header value that carries a credential is replaced, whatever its length. */
export function redactHeaderValue(name: string, value: string): string {
    return SENSITIVE_HEADER.test(name.trim()) ? '[redacted]' : value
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
 * A JSON body is redacted structurally (keys are matched, nested values are
 * walked to a bounded depth); any other text has JWTs and bearer tokens replaced.
 */
export function redactBody(raw: string): CapturedBody {
    let redacted = raw
        .replace(BEARER, 'Bearer [redacted]')
        .replace(JWT, '[redacted]')
    try {
        const parsed: unknown = JSON.parse(raw)
        if (isRecord(parsed) || Array.isArray(parsed)) {
            redacted = JSON.stringify(redactJsonValue(parsed, 0))
        }
    } catch {
        // Not JSON: the pattern redaction above is the whole rule.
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
