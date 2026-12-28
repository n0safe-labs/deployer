import type { RuntimeLogsPage } from '@deployer/runtime-app-contracts'

import type { LogFrame } from '../../../network/doors/log-frames/log-frames'

/** One line exactly as the logs contract declares it. */
type RuntimeLogLine = RuntimeLogsPage['lines'][number]

/**
 * The container a read belongs to; the name is the engine's first name,
 * already slash-stripped.
 */
export type RuntimeLogContainer = {
    readonly id: string
    /** The display name; the parser falls back to the id when the port reported none. */
    readonly name?: string
}

/**
 * Docker prefixes each line with an RFC 3339 timestamp (nanosecond precision)
 * and one space when `timestamps` was requested. A line without the prefix is
 * still a log line — it was written by an engine that did not stamp it.
 */
const TIMESTAMP_PREFIX =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s(.*)$/s

/** Same rule the live log view uses: an error word is an error, a warning word a warning. */
export function runtimeLogLevelOf(text: string): RuntimeLogLine['level'] {
    if (/\b(error|fatal|panic)\b/i.test(text)) return 'error'
    if (/\b(warn|warning)\b/i.test(text)) return 'warn'
    return 'info'
}

/**
 * Docker stamps nanoseconds; a `Date` keeps milliseconds. Trim the fraction to
 * three digits before parsing so the instant is exact everywhere instead of
 * depending on the runtime's tolerance for extra digits.
 */
function parseTimestamp(value: string): Date | null {
    const normalized = value.replace(
        /\.(\d+)Z$/,
        (_, fraction: string) => `.${fraction.padEnd(3, '0').slice(0, 3)}Z`
    )
    const parsed = new Date(normalized)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function timestampOf(line: string, fallback: Date): { at: Date; text: string } {
    const match = TIMESTAMP_PREFIX.exec(line)
    if (match === null) return { at: fallback, text: line }
    const parsed = parseTimestamp(match[1] ?? '')
    return parsed === null
        ? { at: fallback, text: line }
        : { at: parsed, text: match[2] ?? '' }
}

/**
 * One engine frame as a contract line, or null when the frame is only
 * whitespace.
 *
 * The engine's RFC 3339 prefix is the event time; a frame without one is
 * stamped with `readAt`, the time this read happened. The stream comes from
 * the engine's framing (`LogFrame`), never from the text, because stderr is
 * not a level: a warning on stdout and a bare message on stderr are both what
 * the writer said.
 *
 * `id` combines the container, the event time and `index`, the frame's
 * position in THIS read, so two identical lines are distinct within a page.
 * A stream counts frames, not kept lines: a dropped blank frame still leaves
 * the next id distinct.
 */
export function parseRuntimeLogFrame(input: {
    readonly container: RuntimeLogContainer
    readonly frame: LogFrame
    readonly readAt: Date
    readonly index: number
}): RuntimeLogLine | null {
    const containerId = input.container.id
    const containerName = input.container.name ?? containerId
    const { at, text: raw } = timestampOf(input.frame.line, input.readAt)
    const text = raw.trimEnd()
    if (text.trim() === '') return null
    const timestamp = at.toISOString()
    return {
        id: `${containerId}:${timestamp}:${String(input.index)}`,
        containerId,
        containerName,
        at: timestamp,
        stream: input.frame.stream,
        level: runtimeLogLevelOf(text),
        text,
    }
}

/**
 * Parse one container's engine read into contract lines, dropping blank
 * frames while keeping their original index in the id.
 */
export function parseRuntimeLogFrames(input: {
    readonly container: RuntimeLogContainer
    readonly frames: readonly LogFrame[]
    readonly readAt: Date
}): RuntimeLogsPage['lines'] {
    return input.frames.flatMap((frame, index) => {
        const line = parseRuntimeLogFrame({
            container: input.container,
            frame,
            readAt: input.readAt,
            index,
        })
        return line === null ? [] : [line]
    })
}
