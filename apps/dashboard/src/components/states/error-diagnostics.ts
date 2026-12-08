/**
 * What an error boundary is allowed to say about a thrown value.
 *
 * Next forwards a thrown value as-is: it may be an `Error`, an oRPC error with a HTTP status and
 * a code, a plain object, or a string. Everything here is pure and defensive, so the boundary can
 * render diagnostics without trusting the shape and without ever printing a response body.
 */

export interface ErrorDiagnostics {
    status?: number
    code?: string
    correlationId?: string
    digest?: string
    details?: string
    notFound: boolean
}

type Fields = Record<string, unknown>

/** A message longer than this is cut; it is a hint for the operator, not a log. */
const MAX_DETAILS = 160

/**
 * Anything that could carry a secret, a URL or a body is not safe to quote. A stack marker means
 * the value is a stack, not a message. There is no partial redaction: an unsafe message is dropped
 * whole, because a half-redacted one still invites quoting the wrong thing.
 */
const UNSAFE_DETAILS = /[\r\n{]|bearer|password|token=|https?:\/\//iu
const STACK_MARKER = ' at '

function record(value: unknown): Fields | null {
    return typeof value === 'object' && value !== null
        ? (value as Fields)
        : null
}

function text(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

function count(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

function shortMessage(value: unknown): string | undefined {
    const message = text(value)
    if (message === undefined) return undefined
    if (UNSAFE_DETAILS.test(message) || message.includes(STACK_MARKER)) {
        return undefined
    }
    return message.slice(0, MAX_DETAILS)
}

/**
 * Read the failure from the thrown value, its `data` and its `cause` only. The order is the order
 * the fields are defined in: the top-level value wins over the wrapped one.
 */
export function toDiagnostics(error: unknown): ErrorDiagnostics {
    const root = record(error)
    const data = root === null ? null : record(root.data)
    const cause = root === null ? null : record(root.cause)
    const causeData = cause === null ? null : record(cause.data)
    const sources = [root, data, cause, causeData].filter(
        (source): source is Fields => source !== null
    )

    const pickNumber = (key: string): number | undefined => {
        for (const source of sources) {
            const value = count(source[key])
            if (value !== undefined) return value
        }
        return undefined
    }

    const pickText = (key: string): string | undefined => {
        for (const source of sources) {
            const value = text(source[key])
            if (value !== undefined) return value
        }
        return undefined
    }

    let details: string | undefined
    for (const source of sources) {
        details = shortMessage(source.message)
        if (details !== undefined) break
    }

    const status = pickNumber('status')
    const code = pickText('code')
    const notFound =
        sources.some((source) => count(source.status) === 404) ||
        sources.some((source) => text(source.code) === 'NOT_FOUND')

    const diagnostics: ErrorDiagnostics = { notFound }
    if (status !== undefined) diagnostics.status = status
    if (code !== undefined) diagnostics.code = code
    const correlationId = pickText('correlationId')
    if (correlationId !== undefined) diagnostics.correlationId = correlationId
    const digest = pickText('digest')
    if (digest !== undefined) diagnostics.digest = digest
    if (details !== undefined) diagnostics.details = details
    return diagnostics
}

/** The word the status means, for the boundary's metadata line. */
export function statusWord(status?: number): string {
    if (status === 401) return 'Sign-in required'
    if (status === 403) return 'Not allowed'
    if (status === 404) return 'Not found'
    if (status === 408) return 'Timed out'
    if (status === 429) return 'Too many requests'
    if (status !== undefined && status >= 500 && status <= 599) {
        return 'Server error'
    }
    return 'Failed'
}

/**
 * The text behind "Copy diagnostics". Deterministic: same diagnostics, pathname and moment give
 * the same text. It never reads the URL search, so a query parameter, header, cookie or body
 * cannot end up in a bug report.
 */
export function diagnosticsText(
    diagnostics: ErrorDiagnostics,
    pathname: string,
    at: Date
): string {
    const path = pathname.split('?')[0]?.split('#')[0] ?? ''
    const lines = [
        'Error diagnostics',
        `When: ${at.toISOString()}`,
        `Path: ${path}`,
    ]
    if (diagnostics.status !== undefined) {
        lines.push(
            `Status: ${String(diagnostics.status)} (${statusWord(diagnostics.status)})`
        )
    }
    if (diagnostics.code !== undefined) {
        lines.push(`Code: ${diagnostics.code}`)
    }
    if (diagnostics.digest !== undefined) {
        lines.push(`Reference: ${diagnostics.digest}`)
    }
    if (diagnostics.correlationId !== undefined) {
        lines.push(`Correlation: ${diagnostics.correlationId}`)
    }
    if (diagnostics.details !== undefined) {
        lines.push(`Details: ${diagnostics.details}`)
    }
    return lines.join('\n')
}
