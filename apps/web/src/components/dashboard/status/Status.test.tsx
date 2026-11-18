import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Status } from './Status'

describe('Status', () => {
    it('renders a cancelled run neutral, not as a failure', () => {
        render(<Status model="deployment" value="cancelled" />)
        const badge = screen.getByText('Cancelled').closest('[data-tone]')
        expect(badge).toHaveAttribute('data-tone', 'idle')
        expect(badge?.className).not.toContain('status-danger')
    })

    it('renders one labelled 8 px lamp in dot form', () => {
        render(<Status model="nodePresence" value="stale" form="dot" />)
        const dot = screen.getByRole('img', { name: 'Stale' })
        expect(dot.className).toContain('size-2')
        expect(dot.className).not.toContain('size-1.5')
    })

    it('prints the word inline without a chip', () => {
        render(<Status model="containerHealth" value="none" form="inline" />)
        expect(screen.getByText('No health check')).toBeInTheDocument()
    })
})
