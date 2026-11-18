import { act, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setNow } from '@/lib/format/time'

import { RelativeTime, Time } from '../relative-time'

const NOW = Date.parse('2026-11-15T12:00:00Z')
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

afterEach(() => {
    setNow(null)
    vi.useRealTimers()
})

describe('Time', () => {
    it('server-renders the absolute UTC time and never a wall-clock age', () => {
        const html = renderToString(<Time iso={at(-30_000)} />)

        expect(html).toContain('Nov 15, 2026, 11:59 UTC')
        expect(html).toMatch(/datetime="/i)
        expect(html).toContain(at(-30_000))
        expect(html).not.toContain('just now')
        expect(html).not.toContain('ago')
    })

    it('prints a future expiry as a countdown, with the absolute in title', () => {
        setNow(() => NOW)
        render(<Time iso={at(5 * 60_000)} />)

        const element = screen.getByText('in 5 min')
        expect(element.tagName).toBe('TIME')
        expect(element).toHaveAttribute('datetime', at(5 * 60_000))
        expect(element).toHaveAttribute('title', 'Nov 15, 2026, 12:05 UTC')
        expect(screen.queryByText('just now')).not.toBeInTheDocument()
    })

    it('does not let "just now" stick: the next tick moves to minutes', () => {
        vi.useFakeTimers()
        let clock = NOW
        setNow(() => clock)

        render(<Time iso={at(-30_000)} />)
        expect(screen.getByText('just now')).toBeInTheDocument()

        clock = NOW + 30_000
        act(() => {
            vi.advanceTimersByTime(30_000)
        })
        expect(screen.getByText('1 min ago')).toBeInTheDocument()
    })

    it('renders the past, the near future and junk', () => {
        setNow(() => NOW)
        const { unmount } = render(<Time iso={at(-3 * 86_400_000)} />)
        expect(screen.getByText('3 d ago')).toBeInTheDocument()
        unmount()

        render(<Time iso={null} fallback="never" />)
        expect(screen.getByText('never')).toBeInTheDocument()
    })

    it('keeps RelativeTime as an alias that also counts up', () => {
        setNow(() => NOW)
        render(<RelativeTime value={at(30_000)} />)
        expect(screen.getByText('in 30s')).toBeInTheDocument()
    })
})
