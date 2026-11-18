/**
 * DEPLOY-055 — log size limits.
 *
 * Two different bounds, both needed for storage to stay bounded:
 *  - one ROW may not be arbitrarily large (a container log dump, a stack trace);
 *  - a DOWNLOAD may not return everything, because a long build is megabytes and the client
 *    asked for a file, not for memory exhaustion.
 *
 * A truncated result is always MARKED: a log that silently stops mid-build reads as a build that
 * finished there.
 */

/** One log row is capped; the tail is dropped and named, never the head (the start is the context). */
export const MAX_LOG_MESSAGE_CHARS = 64_000

/** What a download may return before it is cut short. */
export const MAX_LOG_DOWNLOAD_BYTES = 2 * 1024 * 1024

export const LOG_TRUNCATION_SUFFIX = ' … [truncated]'

export const LOG_DOWNLOAD_TRUNCATION_MARKER =
    '… log download truncated: the file exceeded the download size limit'

export function truncateLogMessage(
    message: string,
    max = MAX_LOG_MESSAGE_CHARS
): string {
    if (message.length <= max) return message
    const head = message.slice(
        0,
        Math.max(0, max - LOG_TRUNCATION_SUFFIX.length)
    )
    return head + LOG_TRUNCATION_SUFFIX
}

export type DownloadableLogLine = {
    readonly timestamp: string
    readonly level: string
    readonly phase: string | null
    readonly step: string | null
    readonly message: string
}

/** One line of a downloaded log: time, level and the phase/step that produced it. */
export function formatLogLine(line: DownloadableLogLine): string {
    const scope = [line.phase, line.step].filter((part) => part !== null)
    return [
        `[${line.timestamp}]`,
        line.level.toUpperCase(),
        ...(scope.length > 0 ? [`${scope.join('/')}:`] : []),
        line.message,
    ].join(' ')
}

/**
 * Joins the lines a download will carry, stopping at the byte budget. The marker is appended
 * only when it still fits; `truncated` always tells the truth either way.
 */
export function clampLogText(
    lines: readonly string[],
    maxBytes = MAX_LOG_DOWNLOAD_BYTES
): { text: string; truncated: boolean } {
    const kept: string[] = []
    let bytes = 0
    for (const line of lines) {
        const size = Buffer.byteLength(line, 'utf8') + 1
        if (bytes + size > maxBytes) {
            const markerSize =
                Buffer.byteLength(LOG_DOWNLOAD_TRUNCATION_MARKER, 'utf8') + 1
            if (bytes + markerSize <= maxBytes) {
                kept.push(LOG_DOWNLOAD_TRUNCATION_MARKER)
            }
            return { text: kept.join('\n'), truncated: true }
        }
        kept.push(line)
        bytes += size
    }
    return { text: kept.join('\n'), truncated: false }
}
