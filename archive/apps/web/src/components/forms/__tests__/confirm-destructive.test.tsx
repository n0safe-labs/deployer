import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfirmDestructive } from '../confirm-destructive'

afterEach(cleanup)

describe('ConfirmDestructive', () => {
    it('names the object, states the consequence and starts focus on cancel', async () => {
        render(
            <ConfirmDestructive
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

    it('blocks the typed level until the name matches exactly', () => {
        const onConfirm = vi.fn()
        render(
            <ConfirmDestructive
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

        fireEvent.click(confirm)
        expect(onConfirm).toHaveBeenCalledTimes(1)
    })

    it('locks both buttons while pending and keeps a server error visible', () => {
        render(
            <ConfirmDestructive
                open
                onOpenChange={vi.fn()}
                title="Remove Ada?"
                objectName="Ada"
                consequence="Their account is deleted permanently."
                confirmLabel="Remove Ada"
                pendingLabel="Removing…"
                pending
                error="A role still holds this account."
                onConfirm={vi.fn()}
            />
        )

        expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
        expect(screen.getByRole('alert')).toHaveTextContent(
            'A role still holds this account.'
        )
    })
})
