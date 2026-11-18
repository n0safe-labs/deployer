'use client'

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'

import { formatBytes, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
    countLinesAfter,
    countLogLevels,
    filterLogLines,
    matchLogLines,
    type LogSearchState,
} from './log-search'
import { LogLineRow } from './LogLineRow'
import { LogToolbar, type CopyScope } from './LogToolbar'
import { parseLogLine, type ParsedLogLine } from './parse'
import { consoleColor, consoleType } from './tokens'

import type { LogSourceState, LogSourceStatus } from './use-log-source'
import type { KeyboardEvent, ReactNode } from 'react'

export interface LogConsoleProps {
    source: LogSourceState
    /** Console-owned view state. The route usually backs this with the URL. */
    state: LogSearchState
    onStateChange: (next: LogSearchState) => void
    /** Accessible name of the log region, e.g. `Logs of api-7f9c`. */
    label: string
    /** The mount's target picker (container, run, replica). */
    target?: ReactNode
    /** Height of the console box. Page mounts pass `100%`; panels a fixed size. */
    height?: string | number
    downloadName?: string
    className?: string
}

const BOTTOM_THRESHOLD_PX = 24

function statusSentence(source: LogSourceState): string {
    const sentences: Record<LogSourceStatus, string> = {
        idle: 'No target selected.',
        connecting: `Connecting to ${source.label}…`,
        live: `Streaming ${source.label}.`,
        paused: `Paused at ${source.label}.`,
        ended: `${source.label} finished — this output is final.`,
        error: `Disconnected from ${source.label}. Buffered lines are kept.`,
        unavailable: `Log streaming is unavailable for ${source.label}.`,
    }
    return sentences[source.status]
}

function formatLines(
    lines: readonly ParsedLogLine[],
    timestamps: boolean
): string {
    return lines
        .map(({ line, plain }) => {
            const parts: string[] = []
            if (timestamps) parts.push(line.at)
            parts.push(`[${line.level}]`)
            if (line.stream === 'stderr') parts.push('[stderr]')
            parts.push(plain)
            return parts.join(' ')
        })
        .join('\n')
}

function downloadNameFor(label: string): string {
    const slug = label
        .toLowerCase()
        .replace(/[^a-z0-9.-]+/gu, '-')
        .replace(/^-+|-+$/gu, '')
    return `${slug === '' ? 'logs' : slug}-logs.txt`
}

/** Scroll the first element matching `selector` into the viewport, keeping page scroll still. */
function reveal(
    viewport: HTMLDivElement | null,
    selector: string
): void {
    const element = viewport?.querySelector<HTMLElement>(selector)
    if (!viewport || !element) return
    const box = viewport.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    if (rect.top >= box.top && rect.bottom <= box.bottom) return
    viewport.scrollTop += rect.top - box.top - box.height / 3
}

/**
 * The one log surface. Four mounts (engine logs, run detail, service Logs tab,
 * container tab) render this with a `useLogSource` adapter; activity events do
 * not, because an event is not a log line.
 *
 * Everything visible is here: one `role="log"` region, level stripe + word,
 * highlight-first search with `n`/`N`, follow with a new-lines pill, wrap and
 * timestamp toggles, scoped copy, visible-only download, clear, and a byte-capped
 * ring buffer whose limit is stated in the target row.
 */
export function LogConsole({
    source,
    state,
    onStateChange,
    label,
    target,
    height = '100%',
    downloadName,
    className,
}: LogConsoleProps) {
    const viewportRef = useRef<HTMLDivElement | null>(null)
    const searchRef = useRef<HTMLInputElement | null>(null)
    const copyTimerRef = useRef<number | null>(null)

    const [copyScope, setCopyScope] = useState<CopyScope>('visible')
    const [copied, setCopied] = useState(false)
    const [matchIndex, setMatchIndex] = useState(0)
    const [cursor, setCursor] = useState(-1)
    const [anchorId, setAnchorId] = useState<string | null>(null)

    const deferredQuery = useDeferredValue(state.q)

    const parsed = useMemo(
        () => source.lines.map((line) => parseLogLine(line)),
        [source.lines]
    )
    const counts = useMemo(() => countLogLevels(parsed), [parsed])
    const levelFiltered = useMemo(
        () => filterLogLines(parsed, state.levels),
        [parsed, state.levels]
    )
    const matches = useMemo(
        () => matchLogLines(levelFiltered, deferredQuery),
        [deferredQuery, levelFiltered]
    )
    const searchFiltered = useMemo(
        () =>
            deferredQuery.trim() === ''
                ? levelFiltered
                : levelFiltered.filter((prepared) =>
                      matches.perLine.has(prepared.line.id)
                  ),
        [deferredQuery, levelFiltered, matches]
    )
    const rows = state.onlyMatches ? searchFiltered : levelFiltered

    const searching = deferredQuery.trim() !== ''
    const currentMatch =
        matches.total === 0 ? -1 : matchIndex % matches.total
    const cursorIndex =
        rows.length === 0 ? -1 : Math.min(cursor, rows.length - 1)
    const canFollow = source.targetId !== null && !source.final
    const newLineCount = state.follow
        ? 0
        : countLinesAfter(source.lines, anchorId)

    const matchOffsets = useMemo(() => {
        const offsets = new Map<string, number>()
        for (const match of matches.flat) {
            if (!offsets.has(match.lineId))
                offsets.set(match.lineId, match.index)
        }
        return offsets
    }, [matches])

    const patch = (values: Partial<LogSearchState>) => {
        onStateChange({ ...state, ...values })
    }

    const pauseFollow = () => {
        setAnchorId(source.lines[source.lines.length - 1]?.id ?? null)
        patch({ follow: false })
    }

    const resumeFollow = () => {
        setAnchorId(null)
        patch({ follow: true })
    }

    const toggleFollow = () => {
        if (state.follow) pauseFollow()
        else resumeFollow()
    }

    useEffect(() => {
        const viewport = viewportRef.current
        if (viewport && state.follow) viewport.scrollTop = viewport.scrollHeight
    }, [source.lines, state.follow])

    useEffect(() => {
        if (currentMatch < 0) return
        reveal(viewportRef.current, '[data-current-match="true"]')
    }, [currentMatch, matches])

    useEffect(() => {
        if (cursorIndex < 0) return
        reveal(viewportRef.current, '[data-cursor="true"]')
    }, [cursorIndex])

    useEffect(
        () => () => {
            if (copyTimerRef.current !== null)
                window.clearTimeout(copyTimerRef.current)
        },
        []
    )

    const stepMatch = (delta: number) => {
        if (matches.total === 0) return
        setMatchIndex(
            (previous) =>
                (previous + delta + matches.total) % matches.total
        )
    }

    const onScroll = () => {
        const viewport = viewportRef.current
        if (!viewport) return
        const atBottom =
            viewport.scrollHeight -
                viewport.scrollTop -
                viewport.clientHeight <=
            BOTTOM_THRESHOLD_PX
        if (atBottom && !state.follow) resumeFollow()
        else if (!atBottom && state.follow) pauseFollow()
    }

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const targetElement = event.target
        const inField =
            targetElement instanceof HTMLInputElement ||
            targetElement instanceof HTMLTextAreaElement ||
            targetElement instanceof HTMLSelectElement

        if (event.key === 'Escape') {
            if (state.q !== '') patch({ q: '', onlyMatches: false })
            else viewportRef.current?.focus()
            return
        }
        if (inField) return

        switch (event.key) {
            case '/':
                event.preventDefault()
                searchRef.current?.focus()
                break
            case 'n':
                event.preventDefault()
                stepMatch(1)
                break
            case 'N':
                event.preventDefault()
                stepMatch(-1)
                break
            case 'j':
                event.preventDefault()
                setCursor((previous) =>
                    rows.length === 0
                        ? -1
                        : Math.min(previous + 1, rows.length - 1)
                )
                break
            case 'k':
                event.preventDefault()
                setCursor((previous) =>
                    rows.length === 0 ? -1 : Math.max(previous - 1, 0)
                )
                break
            case 'f':
                if (canFollow) toggleFollow()
                break
            case 'w':
                patch({ wrap: !state.wrap })
                break
            case 'g':
                if (viewportRef.current) viewportRef.current.scrollTop = 0
                break
            case 'G':
                if (viewportRef.current)
                    viewportRef.current.scrollTop =
                        viewportRef.current.scrollHeight
                break
            default:
                break
        }
    }

    const copy = () => {
        const scope =
            copyScope === 'buffered'
                ? parsed
                : copyScope === 'filtered'
                  ? searchFiltered
                  : rows
        if (scope.length === 0) return
        void navigator.clipboard
            .writeText(formatLines(scope, state.timestamps))
            .then(() => {
                setCopied(true)
                if (copyTimerRef.current !== null)
                    window.clearTimeout(copyTimerRef.current)
                copyTimerRef.current = window.setTimeout(() => {
                    setCopied(false)
                }, 1500)
            })
    }

    const download = () => {
        if (rows.length === 0) return
        const text = formatLines(rows, state.timestamps)
        const url = URL.createObjectURL(
            new Blob([text], { type: 'text/plain;charset=utf-8' })
        )
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = downloadName ?? downloadNameFor(label)
        anchor.click()
        URL.revokeObjectURL(url)
    }

    const clear = () => {
        source.clear()
        setCursor(-1)
        setMatchIndex(0)
        setAnchorId(null)
    }

    const droppedNote =
        source.dropped > 0
            ? ` · ${formatNumber(source.dropped)} older dropped`
            : ''

    return (
        <div
            className={cn(
                'relative flex min-h-0 flex-col overflow-hidden rounded-lg',
                className
            )}
            style={{
                height,
                border: `1px solid ${consoleColor.rule}`,
                background: consoleColor.bg,
                color: consoleColor.fg,
                fontFamily: consoleType.fontFamily,
                fontSize: consoleType.fontSize,
                lineHeight: consoleType.lineHeight,
            }}
            onKeyDown={onKeyDown}
        >
            <div
                className="flex flex-wrap items-center gap-2"
                style={{
                    padding: '6px 10px',
                    borderBottom: `1px solid ${consoleColor.rule}`,
                    fontSize: 12,
                }}
            >
                {target}
                <span style={{ color: consoleColor.dim }}>
                    {statusSentence(source)}
                </span>
                <span
                    className="ml-auto"
                    title={`The buffer keeps the newest ${formatNumber(source.cap.maxLines)} lines or ${formatBytes(source.cap.maxBytes)}; older lines are dropped.`}
                    style={{ color: consoleColor.dim }}
                >
                    {formatNumber(source.lines.length)} lines ·{' '}
                    {formatBytes(source.bytes)} of{' '}
                    {formatBytes(source.cap.maxBytes)} buffered
                    {droppedNote}
                </span>
                {source.status === 'error' ? (
                    <button
                        type="button"
                        onClick={source.reconnect}
                        style={{
                            border: `1px solid ${consoleColor.rule}`,
                            borderRadius: 4,
                            padding: '2px 8px',
                            color: consoleColor.accent,
                            background: 'transparent',
                            cursor: 'pointer',
                        }}
                    >
                        Reconnect
                    </button>
                ) : null}
            </div>

            <LogToolbar
                state={state}
                onPatch={patch}
                counts={counts}
                matchCount={matches.total}
                matchIndex={currentMatch}
                onPrevMatch={() => {
                    stepMatch(-1)
                }}
                onNextMatch={() => {
                    stepMatch(1)
                }}
                searchRef={searchRef}
                copyScope={copyScope}
                onCopyScopeChange={setCopyScope}
                onCopy={copy}
                copied={copied}
                onDownload={download}
                onClear={clear}
                canFollow={canFollow}
                onToggleFollow={toggleFollow}
                hasLines={source.lines.length > 0}
            />

            <div
                ref={viewportRef}
                role="log"
                aria-live="off"
                aria-label={label}
                tabIndex={0}
                onScroll={onScroll}
                className="min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:outline-[var(--console-accent,#38bdf8)]"
                style={{ padding: '4px 0', outlineOffset: -2 }}
            >
                {rows.length === 0 ? (
                    <p
                        style={{
                            margin: 0,
                            padding: '12px',
                            color: consoleColor.dim,
                            whiteSpace: 'normal',
                        }}
                    >
                        {source.lines.length === 0
                            ? source.status === 'connecting'
                                ? `Connecting to ${source.label}…`
                                : source.final
                                  ? `No output was recorded for ${source.label}.`
                                  : `No output yet for ${source.label}.`
                            : state.levels.length === 0
                              ? 'No levels selected. Turn a level back on to see output.'
                              : searching
                                ? `No lines match “${deferredQuery.trim()}” in the buffered window.`
                                : 'No lines to show.'}
                    </p>
                ) : (
                    <div
                        style={{
                            width: state.wrap ? undefined : 'max-content',
                            minWidth: '100%',
                        }}
                    >
                        {rows.map((prepared) => (
                            <LogLineRow
                                key={prepared.line.id}
                                prepared={prepared}
                                ranges={matches.perLine.get(prepared.line.id)}
                                matchOffset={
                                    matchOffsets.get(prepared.line.id) ?? -1
                                }
                                currentMatch={currentMatch}
                                timestamps={state.timestamps}
                                wrap={state.wrap}
                                dimmed={
                                    searching &&
                                    !matches.perLine.has(prepared.line.id)
                                }
                                cursor={
                                    cursorIndex >= 0 &&
                                    rows[cursorIndex]?.line.id ===
                                        prepared.line.id
                                }
                            />
                        ))}
                    </div>
                )}
            </div>

            {!state.follow && newLineCount > 0 ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
                    <button
                        type="button"
                        onClick={() => {
                            resumeFollow()
                        }}
                        className="pointer-events-auto"
                        style={{
                            border: `1px solid ${consoleColor.accent}`,
                            borderRadius: 999,
                            padding: '4px 12px',
                            background: consoleColor.bg,
                            color: consoleColor.accent,
                            cursor: 'pointer',
                            fontSize: 12,
                        }}
                    >
                        {formatNumber(newLineCount)} new{' '}
                        {newLineCount === 1 ? 'line' : 'lines'} — jump to latest
                    </button>
                </div>
            ) : null}
        </div>
    )
}
