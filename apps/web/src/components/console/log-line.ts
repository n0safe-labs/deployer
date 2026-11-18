/**
 * One line DTO for every log surface. The console renders this and nothing else.
 *
 * `raw` keeps the original text when an adapter sanitised `message` (container
 * payload fallbacks, deployment phase prefixes); copy and download use the parsed
 * plain text, not `raw`.
 */
export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const

export type LogLevel = (typeof LOG_LEVELS)[number]

export interface LogLine {
    id: string
    /** ISO 8601 timestamp. */
    at: string
    level: LogLevel
    message: string
    /** `stdout` / `stderr` for container output; absent for run output. */
    stream?: string
    /** Original text when `message` is not verbatim. */
    raw?: string
}

export function isLogLevel(value: string): value is LogLevel {
    return (LOG_LEVELS as readonly string[]).includes(value)
}

/** Normalise any producer's level vocabulary onto the console's four words. */
export function levelFrom(value: string | null | undefined): LogLevel {
    switch (value?.toLowerCase()) {
        case 'error':
        case 'fatal':
        case 'panic':
        case 'critical':
            return 'error'
        case 'warn':
        case 'warning':
            return 'warn'
        case 'debug':
        case 'trace':
        case 'verbose':
            return 'debug'
        default:
            return 'info'
    }
}

/** `HH:MM:SS.mmm` in UTC, the app's log convention. Invalid input stays visible. */
export function formatLogTimestamp(at: string): string {
    const date = new Date(at)
    if (Number.isNaN(date.getTime())) return '--:--:--'
    return date.toISOString().slice(11, 23)
}
