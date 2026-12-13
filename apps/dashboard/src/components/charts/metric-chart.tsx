'use client'

import { areaY, defineChart, lineY } from '@tanstack/charts'
import { Chart } from '@tanstack/charts/react'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { useEffect, useId, useMemo, useState } from 'react'

import { chartDevtools, cn, formatRelative } from '@deployer/ui/dashboard'

import { useT } from '@/i18n/provider'

export type ChartTone = 'live' | 'motion' | 'fault' | 'idle'

export interface ChartSeries {
    id: string
    /** Plain words: "CPU", "Memory". Used in the legend, the tooltip and the accessible summary. */
    label: string
    values: readonly number[]
    tone?: ChartTone
}

/**
 * SVG paint for a series. CSS variables keep the chart on the same theme tokens as the rest of
 * the console (including dark mode); a hard-coded hex would drift.
 */
const STROKE: Record<ChartTone, string> = {
    live: 'var(--live)',
    motion: 'var(--motion)',
    fault: 'var(--fault)',
    idle: 'var(--muted-foreground)',
}

const TONE_CLASS: Record<ChartTone, string> = {
    live: 'text-live',
    motion: 'text-motion',
    fault: 'text-fault',
    idle: 'text-muted-foreground',
}

interface Point {
    index: number
    value: number
}

/**
 * A time-series chart: lines (optionally filled), a y axis, and a comparison readout while the
 * pointer or keyboard focus moves across the plot. Drawing and interaction are TanStack Charts;
 * the legend, the accessible summary and the empty state stay ours.
 *
 * The numbers always appear as text too (the legend and the `aria-description`), because a
 * shape alone says nothing to a screen reader.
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
    const t = useT()
    const [hover, setHover] = useState<number | null>(null)
    const id = useId()
    const length = Math.max(0, ...series.map((entry) => entry.values.length))

    const top =
        max ??
        niceCeil(
            Math.max(min + 1, ...series.flatMap((entry) => [...entry.values]))
        )

    const effectSeries = series.map((entry) => entry.id).join(', ')

    useEffect(() => {
        if (process.env.NODE_ENV === 'production') return
        chartDevtools.register({
            id,
            title,
            fields: {
                series: effectSeries,
                points: length,
                window: times?.length ?? 0,
                height,
                filled,
                min,
                max: top,
            },
        })
        return () => {
            chartDevtools.unregister(id)
        }
    }, [id, title, effectSeries, length, times, height, filled, min, top])

    const definition = useMemo(() => {
        const marks = series.flatMap((entry) => {
            const points: Point[] = entry.values.map((value, index) => ({
                index,
                value,
            }))
            if (points.length < 2) return []
            const color = STROKE[entry.tone ?? 'live']
            const line = lineY(points, {
                x: 'index',
                y: 'value',
                stroke: color,
                strokeWidth: 1.75,
            })
            if (!filled) return [line]
            return [
                areaY(points, {
                    x: 'index',
                    y: 'value',
                    y1: min,
                    fill: color,
                    fillOpacity: 0.14,
                }),
                line,
            ]
        })

        return defineChart({
            marks,
            scales: {
                x: {
                    scale: scaleLinear,
                    axis: {
                        ticks: {
                            count: 2,
                            format: (value) => {
                                const index = Math.round(value)
                                const time = times?.[index]
                                if (time === undefined) return ''
                                return index === length - 1
                                    ? t('chart.now')
                                    : formatRelative(new Date(time))
                            },
                        },
                    },
                },
                y: {
                    scale: () => scaleLinear().domain([min, top]),
                    grid: true,
                    axis: {
                        ticks: {
                            count: 3,
                            format: (value) => format(value),
                        },
                    },
                },
            },
            focusRing: true,
            pointer: true,
            keyboard: true,
        })
    }, [series, times, filled, min, top, length, format, t])

    if (length < 2) {
        return (
            <p
                className="py-8 text-center text-sm text-muted-foreground"
                role="img"
                aria-label={t('chart.noDataLabel', { title })}
            >
                {t('chart.noData')}
            </p>
        )
    }

    const summary = series
        .map((entry) => {
            const last = entry.values[entry.values.length - 1]
            return last === undefined
                ? t('chart.seriesNoData', { label: entry.label })
                : t('chart.seriesNow', {
                      label: entry.label,
                      value: format(last),
                  })
        })
        .join(', ')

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
                            <span
                                key={entry.id}
                                className="inline-flex items-center gap-1.5"
                            >
                                <span
                                    aria-hidden
                                    className={cn(
                                        'inline-block h-0.5 w-3 bg-current',
                                        TONE_CLASS[entry.tone ?? 'live']
                                    )}
                                />
                                {entry.label}
                                <span className="font-medium text-foreground tabular-nums">
                                    {shown === undefined ? '—' : format(shown)}
                                </span>
                            </span>
                        )
                    })}
                    {hoverTime ? (
                        <span>{formatRelative(new Date(hoverTime))}</span>
                    ) : null}
                </span>
            </figcaption>
            <Chart
                definition={definition}
                height={height}
                initialWidth={640}
                ariaLabel={title}
                ariaDescription={`${summary}.`}
                className="block w-full touch-pan-y"
                onFocusChange={(point) => {
                    setHover(point?.datum.index ?? null)
                }}
            />
        </figure>
    )
}

/** Round up to 1, 2, 2.5, 5 × 10ⁿ so the top tick reads cleanly. */
export function niceCeil(value: number): number {
    if (value <= 0) return 1
    const exponent = Math.floor(Math.log10(value))
    const base = 10 ** exponent
    const fraction = value / base
    const step =
        fraction <= 1
            ? 1
            : fraction <= 2
              ? 2
              : fraction <= 2.5
                ? 2.5
                : fraction <= 5
                  ? 5
                  : 10
    return step * base
}
