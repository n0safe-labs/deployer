import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DecisionDialog } from '../decision-dialog'

afterEach(cleanup)

describe('DecisionDialog', () => {
    it('names the object, states the consequence and starts focus on cancel', async () => {
        render(
            <DecisionDialog
                level="consequence"
                open
                onOpenChange={vi.fn()}
                title="Delete Editor?"
                objectName="Editor"
                consequence="This role is removed permanently."
                confirmLabel="Delete Editor"
                onConfirm={vi.fn()}
            />
        )

        expect(screen.getByText('Editor')).toBeInTheDocument()
        expect(
            screen.getByText(/This role is removed permanently/)
        ).toBeInTheDocument()
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
        })
    })

    it('keeps focus on cancel at the typed level too', async () => {
        render(
            <DecisionDialog
                level="typed"
                open
                onOpenChange={vi.fn()}
                title="Remove payments-api?"
                objectName="payments-api"
                consequence="3 replicas, 2 domains, 41 deployments."
                confirmLabel="Remove payments-api"
                onConfirm={vi.fn()}
            />
        )

        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
        })
    })

    it('blocks the typed level until the name matches exactly', () => {
        const onConfirm = vi.fn()
        render(
            <DecisionDialog
                level="typed"
                open
                onOpenChange={vi.fn()}
                title="Remove payments-api?"
                objectName="payments-api"
                typedValue="payments-api"
                consequence="3 replicas, 2 domains, 41 deployments."
                confirmLabel="Remove payments-api"
                onConfirm={onConfirm}
            />
        )

        const confirm = screen.getByRole('button', {
            name: 'Remove payments-api',
        })
        expect(confirm).toBeDisabled()

        const input = screen.getByRole('textbox')
        fireEvent.change(input, { target: { value: 'payments-ap' } })
        expect(input).toHaveAttribute('aria-invalid', 'true')
        expect(confirm).toBeDisabled()

        fireEvent.change(input, { target: { value: 'payments-api' } })
        expect(input).not.toHaveAttribute('aria-invalid')
        expect(confirm).toBeEnabled()
    })

    it('blocks esc, the overlay and the close button while pending', async () => {
        const onOpenChange = vi.fn()
        const onConfirm = vi.fn()

        render(
            <DecisionDialog
                open
                onOpenChange={onOpenChange}
                title="Delete Editor?"
                objectName="Editor"
                consequence="This role is removed permanently."
                confirmLabel="Delete Editor"
                pendingLabel="Deleting…"
                pending
                onConfirm={onConfirm}
            />
        )

        expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()

        fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
        fireEvent.pointerDown(document.body, { pointerType: 'mouse' })

        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(onOpenChange).not.toHaveBeenCalled()
        expect(onConfirm).not.toHaveBeenCalled()
    })

    it('keeps itself open and shows the failure when the confirm rejects', async () => {
        const onOpenChange = vi.fn()
        const onConfirm = vi
            .fn()
            .mockRejectedValue(new Error('A role still holds this account.'))

        render(
            <DecisionDialog
                open
                onOpenChange={onOpenChange}
                title="Remove Ada?"
                objectName="Ada"
                consequence="Their account is deleted permanently."
                confirmLabel="Remove Ada"
                onConfirm={onConfirm}
            />
        )

        fireEvent.click(screen.getByRole('button', { name: 'Remove Ada' }))

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'A role still holds this account.'
        )
        expect(screen.getByRole('dialog')).toBeInTheDocument()
        expect(onOpenChange).not.toHaveBeenCalledWith(false)
        await waitFor(() => {
            expect(
                screen.getByRole('button', { name: 'Remove Ada' })
            ).toBeEnabled()
        })
    })
})
