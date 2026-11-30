import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { splitTimeline, Timeline, type TimelineEntry } from '../timeline'

const NEWEST = Date.parse('2026-11-18T12:00:00Z')

const iso = (minutesAgo: number): string =>
    new Date(NEWEST - minutesAgo * 60_000).toISOString()

const entries: TimelineEntry[] = [
    { at: iso(90), label: 'Queued', state: 'ok' },
    { at: iso(70), label: 'Built', state: 'ok' },
    { at: iso(5), label: 'Deployed', state: 'ok' },
    { at: null, label: 'Terminal', state: 'failed' },
]

describe('splitTimeline', () => {
    it('keeps the last hour, measured back from the newest recorded time', () => {
        const { recent, older } = splitTimeline(entries)
        expect(recent.map((entry) => entry.label)).toEqual([
            'Deployed',
            'Terminal',
        ])
        expect(older.map((entry) => entry.label)).toEqual(['Queued', 'Built'])
    })

    it('keeps an untimestamped entry visible', () => {
        const { recent } = splitTimeline([{ at: null, label: 'Step', state: 'pending' }])
        expect(recent).toHaveLength(1)
    })
})

describe('Timeline', () => {
    it('says "no timestamp recorded" instead of leaving the slot blank', () => {
        render(<Timeline entries={[entries[3]!]} />)
        expect(screen.getByText('no timestamp recorded')).toBeInTheDocument()
        expect(screen.queryByText('Terminal')?.closest('li')?.querySelector('time')).toBeNull()
    })

    it('collapses entries older than an hour behind one summary', () => {
        render(<Timeline entries={entries} />)
        expect(screen.getByText('Older than 1 hour (2)')).toBeInTheDocument()
        expect(screen.getByText('Deployed')).toBeInTheDocument()
        // The collapsed rows are in the older list, not the recent one.
        const recentList = screen.getByRole('list', { name: 'Timeline' })
        expect(within(recentList).queryByText('Queued')).toBeNull()
    })

    it('never animates a resolved step', () => {
        const { container } = render(<Timeline entries={[entries[2]!]} />)
        const dot = container.querySelector('li [aria-hidden="true"]')
        expect(dot).not.toBeNull()
        expect(dot).not.toHaveClass('animate-pulse')
    })
})
