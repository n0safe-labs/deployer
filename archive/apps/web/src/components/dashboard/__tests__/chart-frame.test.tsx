import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
    ChartFrame,
    MARKER_AXIS_WIDTH,
    markerPercent,
    toPlotRows,
    type ChartSeries,
} from '../chart-frame'

// recharts' ResponsiveContainer constructs an observer; the global mock in
// `vitest.setup.unit.ts` is a spy, which is not newable.
class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)

const SERIES: ChartSeries[] = [
    { key: 'runs', label: 'Runs', tone: 'chart-1' },
]

describe('toPlotRows', () => {
    it('keeps a null bucket as a gap and never coerces it to zero', () => {
        const { rows, gaps } = toPlotRows(
            [
                { label: '14:00', values: { runs: 3 } },
                { label: '15:00', values: { runs: null } },
                { label: '16:00', values: {} },
                { label: '17:00', values: { runs: 0 } },
            ],
            SERIES
        )
        expect(rows.map((row) => row.runs)).toEqual([3, null, null, 0])
        expect(gaps).toBe(2)
    })
})

describe('markerPercent', () => {
    const window = { start: 1_000, end: 2_000 }

    it('measures the run against the window, not the container', () => {
        expect(markerPercent(1_000, window)).toBe(0)
        expect(markerPercent(1_500, window)).toBe(50)
        expect(markerPercent(2_000, window)).toBe(100)
    })

    it('drops runs outside the window instead of clamping them', () => {
        expect(markerPercent(999, window)).toBeNull()
        expect(markerPercent(2_001, window)).toBeNull()
    })

    it('has no scale for a degenerate window', () => {
        expect(markerPercent(1_000, { start: 1_000, end: 1_000 })).toBeNull()
    })
})

describe('ChartFrame markers', () => {
    it('insets the tick lane by the axis width so a tick shares the plot scale', () => {
        render(
            <ChartFrame
                title="Deployments"
                reading="2 runs over one hour."
                unit="runs"
                kind="count"
                data={[{ label: '14:00', values: { runs: 2 } }]}
                series={SERIES}
                markers={{
                    window: { start: 1_000, end: 2_000 },
                    runs: [
                        {
                            id: 'a',
                            at: 1_000,
                            label: 'api',
                            status: 'success',
                        },
                        {
                            id: 'b',
                            at: 2_000,
                            label: 'api',
                            status: 'failed',
                        },
                        // Outside the window: dropped, never clamped to an edge.
                        { id: 'c', at: 3_000, label: 'api', status: 'failed' },
                    ],
                }}
            />
        )

        const lane = screen.getByTestId('chart-marker-lane')
        expect(lane.style.marginLeft).toBe(`${String(MARKER_AXIS_WIDTH)}px`)
        const ticks = within(lane).getAllByRole('button')
        expect(ticks).toHaveLength(2)
        expect(ticks[0]?.style.left).toBe('0%')
        expect(ticks[1]?.style.left).toBe('100%')
    })

    it('tones a failed run as a failure, never as idle', () => {
        render(
            <ChartFrame
                title="Deployments"
                reading="1 run over one hour."
                unit="runs"
                kind="count"
                data={[{ label: '14:00', values: { runs: 1 } }]}
                series={SERIES}
                markers={{
                    window: { start: 1_000, end: 2_000 },
                    runs: [
                        {
                            id: 'b',
                            at: 1_500,
                            label: 'api',
                            status: 'failed',
                        },
                    ],
                }}
            />
        )

        const tick = within(
            screen.getByTestId('chart-marker-lane')
        ).getByRole('button')
        expect(tick).toHaveClass('bg-status-danger')
        expect(tick).not.toHaveClass('bg-status-idle')
        expect(tick).toHaveAccessibleName(/api.*failed/i)
    })
})

describe('ChartFrame empty state', () => {
    it('renders a labelled empty state and nothing else without data', () => {
        render(
            <ChartFrame
                title="Deployments"
                reading="No runs recorded."
                unit="runs"
                kind="count"
                data={[]}
                series={SERIES}
            />
        )

        expect(screen.getByText('Deployments: no data')).toBeInTheDocument()
        expect(screen.queryByRole('table')).toBeNull()
        expect(screen.queryByRole('img')).toBeNull()
    })
})
