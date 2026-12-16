/**
 * Bounded, redacted terminal history helpers (G10).
 *
 * Terminal input and command output can carry secrets (`--token`, passwords,
 * bearer headers, connection strings, private keys). History is persisted and
 * replayed across restarts, so every persisted event passes through this
 * redactor and size cap before it reaches the database. The live stream is not
 * altered: this protects durable storage, not the interactive screen.
 */

export const MAX_TERMINAL_HISTORY_EVENT_CHARS = 16_000
export const MAX_PERSISTED_TERMINAL_EVENTS_PER_SESSION = 500

const REDACTED = '[REDACTED]'

const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
    [
        /((?:--?)?(?:token|password|passwd|secret|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|authorization)\s*(?:=|:|\s)\s*)(?:(?:Bearer|Basic)\s+)?('[^']*'|"[^"]*"|[^\s;&|]+)/giu,
        `$1${REDACTED}`,
    ],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/giu, `$1 ${REDACTED}`],
    [
        /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
        REDACTED,
    ],
    [
        /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+):([^@\s/]+)@/giu,
        `$1:${REDACTED}@`,
    ],
    [
        /((?:DATABASE_URL|REDIS_URL|SECRET_KEY_BASE|API_KEY|ACCESS_TOKEN|PASSWORD)\s*=\s*)('[^']*'|"[^"]*"|[^\s;&|]+)/gu,
        `$1${REDACTED}`,
    ],
]

export type RedactionResult = {
    readonly text: string
    readonly redacted: boolean
}

/** Replace common secret shapes; returns whether anything changed. */
export function redactTerminalSecrets(input: string): RedactionResult {
    let text = input
    for (const [pattern, replacement] of SECRET_PATTERNS) {
        text = text.replace(pattern, replacement)
    }
    return { text, redacted: text !== input }
}

export type BoundedHistoryEvent = RedactionResult & {
    readonly truncated: boolean
}

/**
 * Redact then cap one persisted event payload. Truncation is flagged, never
 * silently hidden; the flag also covers input that was already redacted.
 */
export function boundTerminalHistoryData(input: string): BoundedHistoryEvent {
    const redaction = redactTerminalSecrets(input)
    const truncated = redaction.text.length > MAX_TERMINAL_HISTORY_EVENT_CHARS
    const text = truncated
        ? redaction.text.slice(0, MAX_TERMINAL_HISTORY_EVENT_CHARS)
        : redaction.text
    return {
        text,
        redacted: redaction.redacted || truncated,
        truncated,
    }
}

/** Redact an arbitrary metadata value (used by dev-session command history). */
export function redactHistoryValue(value: string): string {
    return redactTerminalSecrets(value).text
}
