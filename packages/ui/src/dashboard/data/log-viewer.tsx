'use client'

import { useEffect, useRef, useState } from 'react'

import { Switch } from '../input/switch'
import { cn } from '../lib/cn'
import { formatNumber } from '../lib/format'

import {
    splitHighlight,
    tail,
    type LogLevel,
    type LogLine,
} from './log-model'

const LEVEL_CLASS: Record<LogLevel, string> = {
    debug: 'text-muted-foreground',
    info: '',
    warn: 'font-medium',
    error: 'text-fault',
}

/**
 * Streaming or tailed output: monospace, one line per entry, scrolls inside itself.
 *
 * - **Follow tail** (on by default) keeps the newest line in view as `lines` grows; scrolling up
 *   by hand turns it off, so reading is never yanked away. Turn it back on with the switch.
 * - **Wrap lines** trades horizontal scrolling for wrapped text.
 * - `query` highlights matches (case-insensitive, literal); filtering is the caller's job.
 * - At most `maxLines` (default 5,000) are rendered, newest kept; it says so.
 *
 * ```tsx
 * <LogViewer label="Build log" lines={parseLogText(text)} lineNumbers query={q} />
 * ```
 */
export function LogViewer({
    lines,
    label,
    lineNumbers = false,
    query = '',
    maxLines = 5000,
    height = 'min(60dvh, 560px)',
    defaultFollow = true,
    defaultWrap = false,
    emptyLabel = 'No log output yet.',
    className,
}: {
    lines: readonly LogLine[]
    /** Names the log for screen readers: "Build log". */
    label: string
    lineNumbers?: boolean
    query?: string
    maxLines?: number
    /** Any CSS height. */
    height?: string
    defaultFollow?: boolean
    defaultWrap?: boolean
    emptyLabel?: string
    className?: string
}) {
    const [follow, setFollow] = useState(defaultFollow)
    const [wrap, setWrap] = useState(defaultWrap)
    const scroller = useRef<HTMLDivElement>(null)
    const { visible, cut } = tail(lines, maxLines)

    useEffect(() => {
        const element = scroller.current
        if (follow && element) element.scrollTop = element.scrollHeight
    }, [follow, visible.length])

    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col overflow-hidden rounded-lg border',
                className
            )}
        >
            <div className="border-border flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b px-3 py-2">
                <p className="text-muted-foreground">
                    {formatNumber(lines.length)} {lines.length === 1 ? 'line' : 'lines'}
                    {cut > 0 ? `, showing the last ${formatNumber(maxLines)}` : ''}
                </p>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <Switch label="Follow tail" checked={follow} onCheckedChange={setFollow} />
                    <Switch label="Wrap lines" checked={wrap} onCheckedChange={setWrap} />
                </div>
            </div>
            <div
                ref={scroller}
                role="log"
                aria-label={label}
                aria-live="off"
                tabIndex={0}
                style={{ height }}
                onScroll={(event) => {
                    const element = event.currentTarget
                    const atBottom =
                        element.scrollHeight - element.scrollTop - element.clientHeight < 24
                    if (!atBottom && follow) setFollow(false)
                }}
                className="overflow-auto py-2 font-mono text-sm leading-5"
            >
                {visible.length === 0 ? (
                    <p className="text-muted-foreground px-3 font-sans">{emptyLabel}</p>
                ) : (
                    <ol className={wrap ? undefined : 'min-w-max'}>
                        {visible.map((line, index) => {
                            const number = cut + index + 1
                            return (
                                <li
                                    key={line.id ?? number}
                                    className="hover:bg-muted/60 flex gap-3 px-3"
                                >
                                    {lineNumbers ? (
                                        <span
                                            aria-hidden
                                            className="text-muted-foreground w-12 shrink-0 text-right select-none"
                                        >
                                            {number}
                                        </span>
                                    ) : null}
                                    {line.at ? (
                                        <span className="text-muted-foreground shrink-0">
                                            {line.at}
                                        </span>
                                    ) : null}
                                    <span
                                        className={cn(
                                            'min-w-0 flex-1',
                                            wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre',
                                            line.level ? LEVEL_CLASS[line.level] : undefined
                                        )}
                                    >
                                        {line.level === 'error' || line.level === 'warn' ? (
                                            <span className="sr-only">{line.level}: </span>
                                        ) : null}
                                        {splitHighlight(line.text, query).map((segment, i) =>
                                            segment.match ? (
                                                <mark
                                                    key={i}
                                                    className="bg-live-soft text-foreground rounded-sm"
                                                >
                                                    {segment.text}
                                                </mark>
                                            ) : (
                                                <span key={i}>{segment.text}</span>
                                            )
                                        )}
                                    </span>
                                </li>
                            )
                        })}
                    </ol>
                )}
            </div>
        </div>
    )
}
