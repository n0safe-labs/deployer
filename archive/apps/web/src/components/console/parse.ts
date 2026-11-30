/**
 * Parse-once layer for log lines.
 *
 * ANSI stripping and byte measurement are the two per-line costs that grow with
 * the buffer, so each `LogLine` object is parsed exactly once and memoised in a
 * `WeakMap`. The console ingests adapter output into its ring buffer, and rows
 * read those buffered objects, so a line is parsed once for its whole lifetime.
 */
import { parseAnsi, type AnsiSegment, type AnsiStyle } from './_lib/ansi'

import type { LogLine } from './log-line'

export interface MatchRange {
    start: number
    end: number
}

export interface ParsedLogLine {
    line: LogLine
    segments: AnsiSegment[]
    /** Message with every escape sequence removed; search, copy and export use this. */
    plain: string
    /** UTF-8 bytes of the rendered row plus a fixed per-row overhead. */
    bytes: number
}

export interface HighlightedSegment {
    text: string
    style: AnsiStyle
    /** Index of the match inside this line, or -1. */
    match: number
}

const encoder = new TextEncoder()
/** Object/React overhead per row, so the byte cap tracks memory, not only text. */
const ROW_OVERHEAD_BYTES = 96

const memo = new WeakMap<LogLine, ParsedLogLine>()

export function parseLogLine(line: LogLine): ParsedLogLine {
    const cached = memo.get(line)
    if (cached) return cached
    const segments = parseAnsi(line.message)
    const plain = segments.map((segment) => segment.text).join('')
    const prepared: ParsedLogLine = {
        line,
        segments,
        plain,
        bytes:
            ROW_OVERHEAD_BYTES +
            encoder.encode(`${line.at}\t${line.level}\t${plain}`).length,
    }
    memo.set(line, prepared)
    return prepared
}

/**
 * Split styled segments at match boundaries. Ranges are offsets against the
 * concatenated segment text, so a match may span a colour change; each resulting
 * segment carries the index of the range it belongs to.
 */
export function highlightSegments(
    segments: readonly AnsiSegment[],
    ranges: readonly MatchRange[]
): HighlightedSegment[] {
    if (ranges.length === 0)
        return segments.map((segment) => ({ ...segment, match: -1 }))

    const result: HighlightedSegment[] = []
    let offset = 0
    let rangeIndex = 0

    for (const segment of segments) {
        const segmentEnd = offset + segment.text.length
        let cursor = offset
        while (cursor < segmentEnd) {
            while (
                rangeIndex < ranges.length &&
                (ranges[rangeIndex]?.end ?? 0) <= cursor
            )
                rangeIndex += 1
            const range = ranges[rangeIndex]
            if (!range || range.start >= segmentEnd) {
                result.push({
                    text: segment.text.slice(cursor - offset),
                    style: segment.style,
                    match: -1,
                })
                cursor = segmentEnd
            } else if (range.start > cursor) {
                result.push({
                    text: segment.text.slice(cursor - offset, range.start - offset),
                    style: segment.style,
                    match: -1,
                })
                cursor = range.start
            } else {
                const end = Math.min(range.end, segmentEnd)
                result.push({
                    text: segment.text.slice(cursor - offset, end - offset),
                    style: segment.style,
                    match: rangeIndex,
                })
                cursor = end
            }
        }
        offset = segmentEnd
    }
    return result
}
