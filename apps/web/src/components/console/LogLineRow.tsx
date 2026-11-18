'use client'

import { memo } from 'react'

import { formatAbsolute } from '@/lib/format/time'

import { formatLogTimestamp, type LogLevel } from './log-line'
import {
    highlightSegments,
    type HighlightedSegment,
    type MatchRange,
    type ParsedLogLine,
} from './parse'
import { consoleColor, consoleType } from './tokens'

import type { CSSProperties } from 'react'

const LEVEL_COLOR: Record<LogLevel, string> = {
    error: consoleColor.levelError,
    warn: consoleColor.levelWarn,
    info: consoleColor.levelInfo,
    debug: consoleColor.levelDebug,
}

function ansiStyle(segment: HighlightedSegment): CSSProperties {
    return {
        color: segment.style.fg,
        backgroundColor: segment.style.bg,
        fontWeight: segment.style.bold ? 700 : undefined,
        opacity: segment.style.dim ? 0.7 : undefined,
        fontStyle: segment.style.italic ? 'italic' : undefined,
        textDecoration: segment.style.underline ? 'underline' : undefined,
    }
}

/**
 * One log row: 2px level stripe, 92px tabular timestamp gutter, 8ch level chip,
 * message last. Memoised so an appended line does not re-render the other 4,999.
 *
 * `content-visibility: auto` lets the browser skip layout/paint for off-screen
 * rows while keeping them in the DOM, and a fixed 20px intrinsic box keeps the
 * scrollbar honest for unwrapped lines.
 */
export const LogLineRow = memo(function LogLineRow({
    prepared,
    ranges,
    matchOffset,
    currentMatch,
    timestamps,
    wrap,
    dimmed,
    cursor,
}: {
    prepared: ParsedLogLine
    ranges: readonly MatchRange[] | undefined
    /** Global index of this line's first match; -1 when it has none. */
    matchOffset: number
    /** Global index of the current match, or -1. */
    currentMatch: number
    timestamps: boolean
    wrap: boolean
    /** Search is active and this line does not match. */
    dimmed: boolean
    cursor: boolean
}) {
    const { line } = prepared
    const segments = highlightSegments(prepared.segments, ranges ?? [])

    return (
        <div
            data-line-id={line.id}
            data-cursor={cursor ? 'true' : undefined}
            data-current-match={
                currentMatch >= 0 &&
                matchOffset >= 0 &&
                currentMatch >= matchOffset &&
                currentMatch < matchOffset + (ranges?.length ?? 0)
                    ? 'true'
                    : undefined
            }
            className="flex w-full items-start gap-2 hover:bg-[var(--console-hover,#ffffff0d)]"
            style={{
                contentVisibility: 'auto',
                containIntrinsicSize: '20px',
                borderLeft: `2px solid ${LEVEL_COLOR[line.level]}`,
                background: cursor ? consoleColor.select : undefined,
                padding: '0 12px 0 10px',
                fontFamily: consoleType.fontFamily,
                fontSize: consoleType.fontSize,
                lineHeight: consoleType.lineHeight,
                color: consoleColor.fg,
            }}
        >
            {timestamps ? (
                <time
                    dateTime={line.at}
                    title={formatAbsolute(line.at)}
                    style={{
                        flex: `0 0 ${String(consoleType.gutter)}px`,
                        width: consoleType.gutter,
                        color: consoleColor.dim,
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                        userSelect: 'none',
                    }}
                >
                    {formatLogTimestamp(line.at)}
                </time>
            ) : null}

            <span
                title={line.stream}
                style={{
                    flex: '0 0 8ch',
                    width: '8ch',
                    color: LEVEL_COLOR[line.level],
                    fontSize: 11,
                    letterSpacing: '0.04em',
                    lineHeight: consoleType.lineHeight,
                    textTransform: 'uppercase',
                    userSelect: 'none',
                }}
            >
                {line.level}
            </span>

            <span
                style={{
                    flex: '1 1 auto',
                    minWidth: 0,
                    whiteSpace: wrap ? 'pre-wrap' : 'pre',
                    overflowWrap: wrap ? 'anywhere' : 'normal',
                    opacity: dimmed ? 0.55 : 1,
                }}
            >
                {segments.length === 0 ? (
                    <span style={{ color: consoleColor.dim }}> </span>
                ) : (
                    segments.map((segment, index) => {
                        if (segment.match < 0)
                            return (
                                <span key={index} style={ansiStyle(segment)}>
                                    {segment.text}
                                </span>
                            )
                        const isCurrent =
                            matchOffset >= 0 &&
                            matchOffset + segment.match === currentMatch
                        return (
                            <mark
                                key={index}
                                style={{
                                    ...ansiStyle(segment),
                                    background: isCurrent
                                        ? consoleColor.matchCurrent
                                        : consoleColor.match,
                                    color: consoleColor.matchFg,
                                    borderRadius: 2,
                                }}
                            >
                                {segment.text}
                            </mark>
                        )
                    })
                )}
            </span>
        </div>
    )
})
