import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FormSaveBar } from '../form-save-bar'

afterEach(cleanup)

function Fields() {
    return (
        <>
            <input aria-label="Name" id="name" />
            <input aria-label="Port" id="port" />
        </>
    )
}

describe('FormSaveBar', () => {
    it('states the dirty count and disables Save when clean', () => {
        const { rerender } = render(
            <FormSaveBar dirtyCount={0} onSave={vi.fn()} onDiscard={vi.fn()} />
        )

        expect(screen.getByText('No unsaved changes')).toBeInTheDocument()
        expect(
            screen.getByRole('button', { name: 'Save changes' })
        ).toBeDisabled()

        rerender(
            <FormSaveBar dirtyCount={2} onSave={vi.fn()} onDiscard={vi.fn()} />
        )
        expect(screen.getByText('2 unsaved changes')).toBeInTheDocument()
        expect(
            screen.getByRole('button', { name: 'Save changes' })
        ).toBeEnabled()
    })

    it('summarises invalid fields and focuses the first one', async () => {
        render(
            <>
                <Fields />
                <FormSaveBar
                    dirtyCount={2}
                    onSave={vi.fn()}
                    onDiscard={vi.fn()}
                    invalidFields={[
                        { id: 'name', label: 'Name', message: 'Required.' },
                        { id: 'port', label: 'Port', message: 'Above 0.' },
                    ]}
                />
            </>
        )

        const summary = screen.getByRole('alert')
        expect(summary).toHaveTextContent('2 fields need attention')
        expect(summary).toHaveTextContent('Name: Required.')

        await waitFor(() => {
            expect(document.getElementById('name')).toHaveFocus()
        })

        fireEvent.click(screen.getByRole('button', { name: 'Port: Above 0.' }))
        expect(document.getElementById('port')).toHaveFocus()
    })

    it('shows the pending label while saving', () => {
        render(
            <FormSaveBar
                dirtyCount={1}
                pending
                pendingLabel="Applying…"
                onSave={vi.fn()}
                onDiscard={vi.fn()}
            />
        )

        expect(screen.getByRole('button', { name: /Applying/ })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled()
    })
})
