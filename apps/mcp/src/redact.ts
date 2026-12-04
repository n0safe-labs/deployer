/** Credential-shaped text is removed before it reaches a tool result or an error. */
const SECRET_PATTERNS: readonly { pattern: RegExp; replacement: string }[] = [
    {
        pattern: /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/giu,
        replacement: '$1 [REDACTED]',
    },
    {
        pattern:
            /\b(dk_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[abprs]-[A-Za-z0-9-]{8,})/gu,
        replacement: '[REDACTED]',
    },
    {
        pattern:
            /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/gu,
        replacement: '[REDACTED]',
    },
    {
        pattern:
            /\b(password|passwd|secret|token|api[-_]?key|authorization|client[-_]?secret)\b(\s*[:=]\s*)(["']?)[^\s"',;]{4,}/giu,
        replacement: '$1$2$3[REDACTED]',
    },
]

export function redactSecrets(value: string): string {
    let result = value
    for (const { pattern, replacement } of SECRET_PATTERNS) {
        result = result.replace(pattern, replacement)
    }
    return result
}

/** A short, single-line, credential-free form safe to put in a tool result. */
export function safeMessage(value: unknown, maxLength = 300): string | null {
    if (typeof value !== 'string') return null
    const compact = redactSecrets(value)
        .replace(/\p{Cc}+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
    if (compact.length === 0) return null
    return compact.length <= maxLength
        ? compact
        : `${compact.slice(0, maxLength - 1)}…`
}
