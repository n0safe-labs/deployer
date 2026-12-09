import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { NavDrawer } from '@/components/shell/nav-drawer'

/**
 * The rail is a large tree of links and session reads. The drawer's contract is the
 * overlay around it: focus enters, Tab wraps, Escape closes and focus goes back. A small
 * rail with two controls exercises exactly that contract.
 */
vi.mock('@/components/shell/rail', () => ({
    Rail: ({ onNavigate }: { onNavigate?: () => void }) => (
        <nav aria-label="Main">
            <a
                href="/services"
                onClick={() => {
                    onNavigate?.()
                }}
            >
                Services
            </a>
            <button
                type="button"
                onClick={() => {
                    onNavigate?.()
                }}
            >
                Settings
            </button>
        </nav>
    ),
}))

function Harness() {
    const [open, setOpen] = useState(false)
    return (
        <>
            <button
                type="button"
                onClick={() => {
                    setOpen(true)
                }}
            >
                Open navigation
            </button>
            <NavDrawer
                open={open}
                onClose={() => {
                    setOpen(false)
                }}
            />
        </>
    )
}

describe('navigation drawer', () => {
    it('moves focus in, traps Tab and restores focus on Escape', async () => {
        const user = userEvent.setup()
        render(<Harness />)

        const trigger = screen.getByRole('button', {
            name: 'Open navigation',
        })
        await user.click(trigger)

        const dialog = screen.getByRole('dialog', { name: 'Navigation' })
        expect(dialog).not.toBeNull()
        const services = screen.getByRole('link', { name: 'Services' })
        const settings = screen.getByRole('button', { name: 'Settings' })
        await waitFor(() => {
            expect(document.activeElement).toBe(services)
        })

        await user.tab()
        expect(document.activeElement).toBe(settings)
        await user.tab()
        expect(document.activeElement).toBe(services)
        await user.tab({ shift: true })
        expect(document.activeElement).toBe(settings)

        await user.keyboard('{Escape}')
        expect(screen.queryByRole('dialog')).toBeNull()
        expect(document.activeElement).toBe(trigger)
    })

    it('closes from the scrim button', async () => {
        const user = userEvent.setup()
        render(<Harness />)
        await user.click(
            screen.getByRole('button', { name: 'Open navigation' })
        )
        await user.click(
            screen.getByRole('button', { name: 'Close navigation' })
        )
        expect(screen.queryByRole('dialog')).toBeNull()
    })
})
