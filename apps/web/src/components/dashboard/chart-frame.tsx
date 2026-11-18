'use client'

import { ChartNoAxesColumn } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from 'recharts'

import {
    ChartContainer,
    ChartLegend,
    ChartLegendContent,
    ChartTooltip,
    ChartTooltipContent,
    type ChartConfig,
} from '@n0safe-labs/ui/components/shadcn/chart'

import { formatBytes, formatPercent } from '@/lib/format'
import { formatTime } from '@/lib/format/date'
import { formatDuration } from '@/lib/format/time'
import { cn } from '@/lib/utils'

import { MARKER_AXIS_WIDTH } from './chart-geometry'
import { EmptyState } from './EmptyState'
import { statusToneClasses, statusToneFrom, type StatusTone } from './status'

/**
 * The one chart entry point. Four kinds, one unit each, zeroed Y, `null` as a
 * gap (never `0`), and a `<details>` table as the text alternative so the
 * numbers stay reachable without the plot.
 *
 * AUDIT 4.7 / wave-3 06 §Charts / wave-4 23 §3.
 */

export type ChartKind = 'count' | 'percent' | 'duration' | 'share' | 'rate'

/** Semantic series colours first; `--chart-1..3` only for neutral series (`--chart-4/5` retired). */
export type ChartSeriesTone = StatusTone | 'chart-1' | 'chart-2' | 'chart-3'

export interface ChartRow {
    /** Bucket label in words, e.g. "Tue 14:00". */
    label: string
    /** Series key → value. Absent or `null` is a gap, never zero. */
    values: Readonly<Record<string, number | null>>
}

export interface ChartSeries {
    key: string
    label: string
    tone?: ChartSeriesTone
}

export interface ChartWindow {
    start: number
    end: number
}

export interface ChartMarker {
    id: string
    /** Epoch ms of the run. */
    at: number
    label: string
    /** Raw deployment status; the tone is derived from the one status table. */
    status: string
    /** Overrides the derived tone when the caller already knows the outcome. */
    tone?: StatusTone
}

/** Width the Y axis takes from the plot. The marker lane insets by exactly this.
 * Defined in `chart-geometry.ts` so an aligning caller can read it without
 * importing this module (and `recharts` with it). */
export { MARKER_AXIS_WIDTH }

const SERIES_COLOR: Record<ChartSeriesTone, string> = {
    live: 'var(--status-live)',
    pending: 'var(--status-pending)',
    danger: 'var(--status-danger)',
    busy: 'var(--status-busy)',
    neutral: 'var(--status-idle)',
    'chart-1': 'var(--chart-1)',
    'chart-2': 'var(--chart-2)',
    'chart-3': 'var(--chart-3)',
}

const DEFAULT_TONES: readonly ChartSeriesTone[] = [
    'chart-1',
    'chart-2',
    'chart-3',
]

function defaultDomain(kind: ChartKind): [number, number | 'auto'] {
    if (kind === 'percent') return [0, 100]
    if (kind === 'share') return [0, 1]
    return [0, 'auto']
}

/** Per-kind formatting: one unit, one precision (wave-4 23 §3). */
function formatValue(kind: ChartKind, value: number | null): string {
    if (value === null || !Number.isFinite(value)) return '—'
    switch (kind) {
        case 'count':
            return String(Math.round(value))
        case 'percent':
            // Series values are 0…100; `formatPercent` takes a fraction.
            return formatPercent(value / 100, { scale: 'fraction' })
        case 'share':
            return formatPercent(value, { scale: 'fraction' })
        case 'duration':
            return formatDuration(value)
        case 'rate':
            return `${formatBytes(value)}/s`
    }
}

/**
 * Where a run sits inside the plot's x-scale, in percent of the plot width.
 *
 * `null` outside the window: a clamped tick at 0% would claim a run at the
 * start of the range (markers.ts, same rule). The lane is inset by
 * `MARKER_AXIS_WIDTH`, so this percent is measured against the plot, not the
 * container — which is the bug that made every marker sit under the Y axis.
 */
export function markerPercent(at: number, window: ChartWindow): number | null {
    const span = window.end - window.start
    if (!Number.isFinite(at) || span <= 0) return null
    if (at < window.start || at > window.end) return null
    return ((at - window.start) / span) * 100
}

export interface PlotRow {
    label: string
    [key: string]: string | number | null
}

/**
 * Flatten `ChartRow[]` into recharts rows, preserving `null` (undefined is a
 * gap too — an absent reading is not a zero). Returns the gap count so the
 * frame can caption a break in the line.
 */
export function toPlotRows(
    data: readonly ChartRow[],
    series: readonly ChartSeries[]
): { rows: PlotRow[]; gaps: number } {
    let gaps = 0
    const rows = data.map((row) => {
        const plot: PlotRow = { label: row.label }
        for (const one of series) {
            const value = row.values[one.key] ?? null
            if (value === null) gaps += 1
            plot[one.key] = value
        }
        return plot
    })
    return { rows, gaps }
}

export function ChartFrame({
    title,
    reading,
    unit,
    axisNote,
    kind,
    data,
    series,
    domain,
    shape,
    markers,
    legend,
    className,
}: {
    /** Chart title, sentence case. */
    title: string
    /** One sentence stating the reading: totals, window, bucket, time zone. */
    reading: string
    /** Unit in the label, e.g. "runs" / "MiB/s". Percent, duration and rate print their own. */
    unit?: string
    /** One caption for the x-axis, e.g. `times in UTC`. Never a second copy elsewhere. */
    axisNote?: string
    kind: ChartKind
    data: readonly ChartRow[]
    series: readonly ChartSeries[]
    /** Defaults to a zeroed domain; `percent` fixes `0…100`, `share` `0…1`. */
    domain?: readonly [number, number]
    /** Line for a trend, bar for counted buckets. Defaults to bar for `count`. */
    shape?: 'line' | 'bar'
    /** Runs placed on the plot's x-scale. Runs outside `window` are dropped. */
    markers?: { window: ChartWindow; runs: readonly ChartMarker[] }
    /** Defaults to on when there is more than one series. */
    legend?: boolean
    className?: string
}) {
    // Below `md` the table *is* the chart, so it starts open (one `<details>`,
    // never a second copy for the other breakpoint).
    const [narrow, setNarrow] = useState(false)
    useEffect(() => {
        const query = window.matchMedia('(max-width: 767px)')
        const sync = () => {
            setNarrow(query.matches)
        }
        sync()
        query.addEventListener('change', sync)
        return () => {
            query.removeEventListener('change', sync)
        }
    }, [])

    const { rows, gaps } = toPlotRows(data, series)

    if (rows.length === 0 || series.length === 0) {
        return (
            <EmptyState
                icon={ChartNoAxesColumn}
                title={`${title}: no data`}
                description="Nothing was recorded for this range. Widen the range, or check that the source is reporting."
                compact
                className={className}
            />
        )
    }

    const chartConfig: ChartConfig = Object.fromEntries(
        series.map((one, index) => [
            one.key,
            {
                // Unit in the label, so the legend and the tooltip never print a
                // bare number either.
                label:
                    unit === undefined ? one.label : `${one.label} (${unit})`,
                color:
                    SERIES_COLOR[
                        one.tone ??
                            DEFAULT_TONES[index % DEFAULT_TONES.length] ??
                            'chart-1'
                    ],
            },
        ])
    )

    const placed = markers
        ? markers.runs.flatMap((marker) => {
              const left = markerPercent(marker.at, markers.window)
              return left === null ? [] : [{ marker, left }]
          })
        : []
    const showLegend = legend ?? series.length > 1
    const resolvedShape = shape ?? (kind === 'count' ? 'bar' : 'line')

    return (
        <figure className={cn('min-w-0', className)}>
            <figcaption className="space-y-1">
                <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">{title}</span>
                    {unit === undefined ? null : (
                        <span className="text-muted-foreground text-xs">
                            {unit}
                        </span>
                    )}
                </div>
                <p className="text-muted-foreground text-sm">{reading}</p>
                {axisNote === undefined ? null : (
                    <p className="text-muted-foreground text-xs">{axisNote}</p>
                )}
            </figcaption>

            <ChartContainer
                config={chartConfig}
                className="hidden h-56 w-full md:block"
                role="img"
                aria-label={`${title}. ${reading} The same numbers are in the data table.`}
            >
                <ComposedChart
                    data={rows}
                    margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
                    accessibilityLayer
                >
                    <CartesianGrid
                        strokeDasharray="3 3"
                        opacity={0.3}
                        vertical={false}
                    />
                    <XAxis
                        dataKey="label"
                        tick={{ fontSize: 12 }}
                        interval="preserveStartEnd"
                    />
                    <YAxis
                        width={MARKER_AXIS_WIDTH}
                        tick={{ fontSize: 12 }}
                        domain={domain ?? defaultDomain(kind)}
                        allowDecimals={kind !== 'count'}
                        tickFormatter={(value: number) =>
                            formatValue(kind, value)
                        }
                    />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    {showLegend ? (
                        <ChartLegend content={<ChartLegendContent />} />
                    ) : null}
                    {series.map((one, index) =>
                        resolvedShape === 'bar' ? (
                            <Bar
                                key={one.key}
                                dataKey={one.key}
                                fill={`var(--color-${one.key})`}
                                radius={[2, 2, 0, 0]}
                            />
                        ) : (
                            <Line
                                key={one.key}
                                type="monotone"
                                dataKey={one.key}
                                stroke={`var(--color-${one.key})`}
                                strokeWidth={1.5}
                                // Second non-colour channel for a second series.
                                strokeDasharray={
                                    index === 0 ? undefined : '4 3'
                                }
                                dot={false}
                                connectNulls={false}
                            />
                        )
                    )}
                </ComposedChart>
            </ChartContainer>

            {gaps > 0 ? (
                <p className="text-muted-foreground mt-1 text-xs">
                    Gaps are buckets with no reading, not zero.
                </p>
            ) : null}

            {placed.length > 0 ? (
                <div className="mt-1 hidden md:block">
                    <div
                        className="bg-muted/40 relative h-4 rounded-sm"
                        style={{ marginLeft: MARKER_AXIS_WIDTH }}
                        data-testid="chart-marker-lane"
                    >
                        {placed.map(({ marker, left }) => {
                            const tone =
                                marker.tone ?? statusToneFrom(marker.status)
                            return (
                                <button
                                    key={marker.id}
                                    type="button"
                                    aria-label={`${marker.label}, ${marker.status}, ${formatTime(marker.at)}`}
                                    title={`${marker.label} · ${marker.status} · ${formatTime(marker.at)}`}
                                    className={cn(
                                        'absolute top-0 h-4 w-1 -translate-x-1/2 rounded-sm',
                                        statusToneClasses[tone]
                                    )}
                                    style={{ left: `${String(left)}%` }}
                                />
                            )
                        })}
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">
                        {placed.length} run
                        {placed.length === 1 ? '' : 's'} marked on the plot.
                    </p>
                </div>
            ) : null}

            <details className="mt-3" open={narrow}>
                <summary className="cursor-pointer text-xs font-medium">
                    Data table
                </summary>
                <div
                    className="overflow-x-auto"
                    // Scrollable content needs a keyboard path (axe
                    // scrollable-region-focusable); the table itself has none.
                    role="region"
                    aria-label={`${title}: data table`}
                    tabIndex={0}
                >
                    <table className="mt-2 w-full text-left text-xs">
                        <caption className="sr-only">
                            {title}: values per bucket
                        </caption>
                        <thead className="text-muted-foreground">
                            <tr>
                                <th scope="col" className="py-1 pr-3 font-medium">
                                    Bucket
                                </th>
                                {series.map((one) => (
                                    <th
                                        key={one.key}
                                        scope="col"
                                        className="py-1 pl-3 text-right font-medium"
                                    >
                                        {unit === undefined
                                            ? one.label
                                            : `${one.label} (${unit})`}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {data.map((row, rowIndex) => (
                                <tr
                                    key={`${row.label}-${String(rowIndex)}`}
                                    className="border-border/40 border-t"
                                >
                                    <th
                                        scope="row"
                                        className="py-1 pr-3 font-normal"
                                    >
                                        {row.label}
                                    </th>
                                    {series.map((one) => (
                                        <td
                                            key={one.key}
                                            className="py-1 pl-3 text-right tabular-nums"
                                        >
                                            {formatValue(
                                                kind,
                                                row.values[one.key] ?? null
                                            )}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </figure>
    )
}
