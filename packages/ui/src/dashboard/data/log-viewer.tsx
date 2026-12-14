'use client'

import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useId, useRef, useState } from 'react'

import { Switch } from '../input/switch'
import { cn } from '../lib/cn'
import { virtualDevtools } from '../lib/devtools-registry/devtools-registry'
import { formatNumber } from '../lib/format/format'

import {
    splitHighlight,
    tail,
    type LogLevel,
    type LogLine,
} from './log-model/log-model'

const LEVEL_CLASS: Record<LogLevel, string> = {
    debug: 'text-muted-foreground',
    info: '',
    warn: 'font-medium',
    error: 'text-fault',
}

const ROW_HEIGHT = 20

/**
 * Streaming or tailed output: monospace, one line per entry, scrolls inside itself.
 *
 * - **Follow tail** (on by default) keeps the newest line in view as `lines` grows; scrolling up
 *   by hand turns it off, so reading is never yanked away. Turn it back on with the switch.
 * - **Wrap lines** trades horizontal scrolling for wrapped text.
 * - `query` highlights matches (case-insensitive, literal); filtering is the caller's job.
 * - At most `maxLines` (default 5,000) are rendered, newest kept; it says so.
 * - Rows are virtualized with TanStack Virtual, so a 5,000-line build log keeps a flat DOM.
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
    const id = useId()
    const { visible, cut } = tail(lines, maxLines)

    const virtualizer = useVirtualizer({
        count: visible.length,
        getScrollElement: () => scroller.current,
        estimateSize: () => (wrap ? ROW_HEIGHT * 2 : ROW_HEIGHT),
        overscan: 12,
        getItemKey: (index) => visible[index]?.id ?? cut + index,
    })

    useEffect(() => {
        if (process.env.NODE_ENV === 'production') return
        virtualDevtools.register({
            id,
            title: label,
            fields: {
                rows: visible.length,
                total: lines.length,
                trimmed: cut,
                height,
                wrap,
                follow,
                rendered: virtualizer.getVirtualItems().length,
            },
        })
        return () => {
            virtualDevtools.unregister(id)
        }
    }, [
        id,
        label,
        visible.length,
        lines.length,
        cut,
        height,
        wrap,
        follow,
        virtualizer,
    ])

    useEffect(() => {
        const element = scroller.current
        if (follow && element) element.scrollTop = element.scrollHeight
    }, [follow, visible.length, virtualizer])

    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col overflow-hidden rounded-lg border',
                className
            )}
        >
            <div className="border-border flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b px-3 py-2">
                <p className="text-muted-foreground">
                    {formatNumber(lines.length)}{' '}
                    {lines.length === 1 ? 'line' : 'lines'}
                    {cut > 0
                        ? `, showing the last ${formatNumber(maxLines)}`
                        : ''}
                </p>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    <Switch
                        label="Follow tail"
                        checked={follow}
                        onCheckedChange={setFollow}
                    />
                    <Switch
                        label="Wrap lines"
                        checked={wrap}
                        onCheckedChange={setWrap}
                    />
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
                        element.scrollHeight -
                            element.scrollTop -
                            element.clientHeight <
                        24
                    if (!atBottom && follow) setFollow(false)
                }}
                className="overflow-auto font-mono text-sm leading-5"
            >
                {visible.length === 0 ? (
                    <p className="text-muted-foreground px-3 py-4 font-sans">
                        {emptyLabel}
                    </p>
                ) : (
                    <ol
                        className="relative py-2"
                        style={{
                            height: `${String(virtualizer.getTotalSize())}px`,
                        }}
                    >
                        {virtualizer.getVirtualItems().map((item) => {
                            const line = visible[item.index]
                            if (line === undefined) return null
                            const number = cut + item.index + 1
                            return (
                                <li
                                    key={item.key}
                                    ref={
                                        wrap
                                            ? virtualizer.measureElement
                                            : undefined
                                    }
                                    data-index={item.index}
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        insetInlineStart: 0,
                                        transform: `translateY(${String(item.start)}px)`,
                                        width: wrap ? '100%' : 'max-content',
                                        minWidth: '100%',
                                    }}
                                    className="hover:bg-muted/60 flex gap-3 px-3"
                                >
                                    {lineNumbers ? (
                                        <span
                                            aria-hidden
                                            className="text-muted-foreground w-12 shrink-0 text-end select-none"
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
                                            wrap
                                                ? 'break-words whitespace-pre-wrap'
                                                : 'whitespace-pre',
                                            line.level
                                                ? LEVEL_CLASS[line.level]
                                                : undefined
                                        )}
                                    >
                                        {line.level === 'error' ||
                                        line.level === 'warn' ? (
                                            <span className="sr-only">
                                                {line.level}:{' '}
                                            </span>
                                        ) : null}
                                        {splitHighlight(line.text, query).map(
                                            (segment, i) =>
                                                segment.match ? (
                                                    <mark
                                                        key={i}
                                                        className="bg-live-soft text-foreground rounded-sm"
                                                    >
                                                        {segment.text}
                                                    </mark>
                                                ) : (
                                                    <span key={i}>
                                                        {segment.text}
                                                    </span>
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
