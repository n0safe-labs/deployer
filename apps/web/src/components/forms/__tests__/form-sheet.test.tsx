import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FormSheet } from '../form-sheet'

afterEach(cleanup)

describe('FormSheet', () => {
    it('renders the title, the description, the body and the sticky footer', () => {
        render(
            <FormSheet
                open
                onOpenChange={vi.fn()}
                title="New environment"
                description="Creates an environment in this project."
                footer={<button type="submit">Save</button>}
            >
                <label htmlFor="env-name">Name</label>
                <input id="env-name" />
            </FormSheet>
        )

        expect(
            screen.getByRole('heading', { name: 'New environment' })
        ).toBeInTheDocument()
        expect(
            screen.getByText('Creates an environment in this project.')
        ).toBeInTheDocument()
        expect(screen.getByLabelText('Name')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    })

    it('blocks esc, the overlay and the close button while pending', async () => {
        const onOpenChange = vi.fn()

        render(
            <FormSheet
                open
                onOpenChange={onOpenChange}
                title="New environment"
                description="Creates an environment in this project."
                pending
            >
                <input aria-label="Name" />
            </FormSheet>
        )

        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()

        fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
        fireEvent.pointerDown(document.body, { pointerType: 'mouse' })

        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('raises onDiscard instead of closing a dirty sheet', async () => {
        const onOpenChange = vi.fn()
        const onDiscard = vi.fn()

        render(
            <FormSheet
                open
                onOpenChange={onOpenChange}
                title="New environment"
                description="Creates an environment in this project."
                dirty
                onDiscard={onDiscard}
            >
                <input aria-label="Name" defaultValue="staging" />
            </FormSheet>
        )

        fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
        fireEvent.click(screen.getByRole('button', { name: 'Close' }))

        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(onDiscard).toHaveBeenCalled()
        expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('closes a clean sheet through the close button', () => {
        const onOpenChange = vi.fn()

        render(
            <FormSheet
                open
                onOpenChange={onOpenChange}
                title="New environment"
                description="Creates an environment in this project."
            >
                <input aria-label="Name" />
            </FormSheet>
        )

        fireEvent.click(screen.getByRole('button', { name: 'Close' }))

        expect(onOpenChange).toHaveBeenCalledTimes(1)
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })
})
