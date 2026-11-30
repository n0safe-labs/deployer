'use client'

import { useId, useMemo, useState } from 'react'

import { cn, formatRelative } from '@deployer/ui/dashboard'

import type { PointerEvent } from 'react'

export type ChartTone = 'live' | 'motion' | 'fault' | 'idle'

export interface ChartSeries {
    id: string
    /** Plain words: "CPU", "Memory". Used in the legend, the tooltip and the accessible summary. */
    label: string
    values: readonly number[]
    tone?: ChartTone
}

const STROKE: Record<ChartTone, string> = {
    live: 'text-live',
    motion: 'text-motion',
    fault: 'text-fault',
    idle: 'text-muted-foreground',
}

const WIDTH = 640
const PAD = { top: 10, right: 8, bottom: 22, left: 44 }

/**
 * A time-series chart: lines (optionally filled), a y axis with three ticks, an x axis with the
 * first and last time, and a crosshair that reads out every series at the pointer.
 *
 * Pure SVG, no library. The numbers always appear as text too (the legend and the
 * `aria-label` summary), because a shape alone says nothing to a screen reader.
 */
export function MetricChart({
    title,
    series,
    times,
    format = (value) => String(Math.round(value * 10) / 10),
    height = 180,
    max,
    min = 0,
    filled = true,
    className,
}: {
    /** What the chart shows, e.g. "CPU use, last hour". */
    title: string
    series: readonly ChartSeries[]
    /** One ISO timestamp per point, oldest first; same length as the series. */
    times?: readonly string[]
    /** Value to text, with the unit ("42%", "1.2 GiB"). */
    format?: (value: number) => string
    height?: number
    /** Top of the scale; defaults to the largest value, rounded up. */
    max?: number
    min?: number
    filled?: boolean
    className?: string
}) {
    const gradient = useId()
    const [hover, setHover] = useState<number | null>(null)
    const length = Math.max(0, ...series.map((entry) => entry.values.length))

    const scale = useMemo(() => {
        const top =
            max ??
            niceCeil(Math.max(min + 1, ...series.flatMap((entry) => [...entry.values])))
        return { top, span: Math.max(1e-9, top - min) }
    }, [series, max, min])

    if (length < 2) {
        return (
            <p className="py-8 text-center text-sm text-muted-foreground" role="img" aria-label={`${title}: no data`}>
                No data for this period.
            </p>
        )
    }

    const innerW = WIDTH - PAD.left - PAD.right
    const innerH = height - PAD.top - PAD.bottom
    const x = (index: number) => PAD.left + (index / (length - 1)) * innerW
    const y = (value: number) =>
        PAD.top + innerH - ((Math.min(scale.top, Math.max(min, value)) - min) / scale.span) * innerH

    const ticks = [0, 0.5, 1].map((fraction) => min + scale.span * fraction)
    const summary = series
        .map((entry) => {
            const last = entry.values[entry.values.length - 1]
            return `${entry.label} ${last === undefined ? 'no data' : format(last)} now`
        })
        .join(', ')

    const onMove = (event: PointerEvent<SVGSVGElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const ratio = (event.clientX - rect.left) / rect.width
        const px = ratio * WIDTH
        const index = Math.round(((px - PAD.left) / innerW) * (length - 1))
        setHover(Math.min(length - 1, Math.max(0, index)))
    }

    const hoverTime = hover === null ? undefined : times?.[hover]

    return (
        <figure className={cn('space-y-2', className)}>
            <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <span className="text-sm font-medium">{title}</span>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {series.map((entry) => {
                        const shown =
                            hover === null
                                ? entry.values[entry.values.length - 1]
                                : entry.values[hover]
                        return (
                            <span key={entry.id} className="inline-flex items-center gap-1.5">
                                <span
                                    aria-hidden
                                    className={cn('inline-block h-0.5 w-3 bg-current', STROKE[entry.tone ?? 'live'])}
                                />
                                {entry.label}
                                <span className="font-medium text-foreground tabular-nums">
                                    {shown === undefined ? '—' : format(shown)}
                                </span>
                            </span>
                        )
                    })}
                    {hoverTime ? <span>{formatRelative(new Date(hoverTime))}</span> : null}
                </span>
            </figcaption>
            <svg
                role="img"
                aria-label={`${title}. ${summary}.`}
                viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
                className="block h-auto w-full touch-pan-y"
                onPointerMove={onMove}
                onPointerLeave={() => setHover(null)}
            >
                <defs>
                    <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
                        <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
                    </linearGradient>
                </defs>
                {ticks.map((tick) => (
                    <g key={tick}>
                        <line
                            x1={PAD.left}
                            x2={WIDTH - PAD.right}
                            y1={y(tick)}
                            y2={y(tick)}
                            className="stroke-border"
                            strokeWidth={1}
                            strokeDasharray={tick === min ? undefined : '3 4'}
                        />
                        <text
                            x={PAD.left - 6}
                            y={y(tick) + 3.5}
                            textAnchor="end"
                            className="fill-muted-foreground text-[10px] tabular-nums"
                        >
                            {format(tick)}
                        </text>
                    </g>
                ))}
                {times && times.length > 1 ? (
                    <>
                        <text x={PAD.left} y={height - 6} className="fill-muted-foreground text-[10px]">
                            {formatRelative(new Date(times[0] as string))}
                        </text>
                        <text
                            x={WIDTH - PAD.right}
                            y={height - 6}
                            textAnchor="end"
                            className="fill-muted-foreground text-[10px]"
                        >
                            now
                        </text>
                    </>
                ) : null}
                {series.map((entry) => {
                    const points = entry.values.map((value, index) => `${x(index)},${y(value)}`)
                    const line = `M${points.join('L')}`
                    const area = `${line}L${x(entry.values.length - 1)},${y(min)}L${x(0)},${y(min)}Z`
                    return (
                        <g key={entry.id} className={STROKE[entry.tone ?? 'live']}>
                            {filled ? <path d={area} fill={`url(#${gradient})`} /> : null}
                            <path
                                d={line}
                                fill="none"
                                stroke="currentColor"
                                strokeWidth={1.75}
                                strokeLinejoin="round"
                                strokeLinecap="round"
                            />
                        </g>
                    )
                })}
                {hover === null ? null : (
                    <g>
                        <line
                            x1={x(hover)}
                            x2={x(hover)}
                            y1={PAD.top}
                            y2={PAD.top + innerH}
                            className="stroke-foreground/40"
                            strokeWidth={1}
                        />
                        {series.map((entry) => {
                            const value = entry.values[hover]
                            if (value === undefined) return null
                            return (
                                <circle
                                    key={entry.id}
                                    cx={x(hover)}
                                    cy={y(value)}
                                    r={3.5}
                                    className={cn('fill-card stroke-current', STROKE[entry.tone ?? 'live'])}
                                    strokeWidth={2}
                                />
                            )
                        })}
                    </g>
                )}
            </svg>
        </figure>
    )
}

/** Round up to 1, 2, 2.5, 5 × 10ⁿ so the top tick reads cleanly. */
export function niceCeil(value: number): number {
    if (value <= 0) return 1
    const exponent = Math.floor(Math.log10(value))
    const base = 10 ** exponent
    const fraction = value / base
    const step = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10
    return step * base
}
