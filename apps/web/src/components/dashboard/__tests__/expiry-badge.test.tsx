import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { setNow } from '@/lib/format/time'

import { ExpiryBadge } from '../expiry-badge'

const NOW = Date.parse('2026-11-15T12:00:00Z')
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

afterEach(() => {
    setNow(null)
})

describe('ExpiryBadge', () => {
    it('counts down a future deadline and never says "just now"', () => {
        setNow(() => NOW)
        render(<ExpiryBadge at={at(5 * 60_000)} />)

        const element = screen.getByText('expires in 5 min')
        expect(element.tagName).toBe('TIME')
        expect(element).toHaveAttribute('datetime', at(5 * 60_000))
        expect(element).toHaveAttribute('title', 'Nov 15, 2026, 12:05 UTC')
        expect(screen.queryByText('just now')).not.toBeInTheDocument()
    })

    it('says expired at zero instead of a negative age', () => {
        setNow(() => NOW)
        render(<ExpiryBadge at={at(-60_000)} />)
        expect(screen.getByText('expired')).toBeInTheDocument()
    })

    it('falls back for an absent deadline', () => {
        setNow(() => NOW)
        render(<ExpiryBadge at={null} fallback="never" />)
        expect(screen.getByText('never')).toBeInTheDocument()
    })
})
