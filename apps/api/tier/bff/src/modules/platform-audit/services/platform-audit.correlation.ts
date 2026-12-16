/** Maximum stored length of a request correlation identifier. */
export const AUDIT_CORRELATION_MAX = 200

/** W3C Trace Context traceparent: version-traceid-parentid-flags, lowercase hex. */
const TRACEPARENT_PATTERN =
    /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/
const TRACEPARENT_MAX = 400

/** Trim, reject blanks and truncate correlation identifiers. */
export function normalizeAuditCorrelationValue(
    value: string | null | undefined,
    max: number = AUDIT_CORRELATION_MAX
): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed.slice(0, max)
}

/** Return the trimmed traceparent only when it is a valid W3C traceparent header. */
export function normalizeAuditTraceparent(
    value: string | null | undefined
): string | null {
    if (value === null || value === undefined) return null
    const trimmed = value.trim()
    if (
        trimmed === '' ||
        trimmed.length > TRACEPARENT_MAX ||
        !TRACEPARENT_PATTERN.test(trimmed)
    ) {
        return null
    }
    return trimmed
}
