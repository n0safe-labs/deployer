/**
 * Redacted audit detail (`WEB-079`).
 *
 * The audit row's `detail` is what the producer chose to record and is expected
 * to be value-free, but `audit:read` is a wider audience than any single
 * action's capability. So the viewer redacts by KEY before rendering: a secret
 * that leaked into a detail field is not shown because a producer forgot.
 */
const SENSITIVE =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|cookie|authorization|signature)/i

export type RedactedEntry =
    | { readonly key: string; readonly value: string; readonly redacted: false }
    | { readonly key: string; readonly value: null; readonly redacted: true }

const MAX_LENGTH = 200

function renderValue(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'string')
        return value.length > MAX_LENGTH
            ? `${value.slice(0, MAX_LENGTH)}…`
            : value
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    if (Array.isArray(value)) return value.map(renderValue).join(', ')
    return Object.keys(value as Record<string, unknown>).length === 0
        ? '{}'
        : '{…}'
}

/** One level of keys is what the producers write; a nested object is summarised, never dumped. */
export function redactDetail(
    detail: Record<string, unknown>
): RedactedEntry[] {
    return Object.entries(detail).map(([key, value]) =>
        SENSITIVE.test(key)
            ? { key, value: null, redacted: true }
            : { key, value: renderValue(value), redacted: false }
    )
}
