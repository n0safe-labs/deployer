import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { Form } from '../form'
import { FormField } from '../form-field'

afterEach(cleanup)

describe('FormField', () => {
    it('associates the label, hint and error with the control', () => {
        render(
            <FormField
                id="name"
                label="Service name"
                hint="Lowercase and unique."
                error="Already taken."
                validate={() => undefined}
            >
                <Input />
            </FormField>
        )

        const input = screen.getByLabelText(/Service name/)
        expect(input).toHaveAttribute('id', 'name')
        expect(input).toHaveAttribute('aria-invalid', 'true')

        const describedBy = input.getAttribute('aria-describedby') ?? ''
        expect(describedBy).toContain('name-help')
        expect(describedBy).toContain('name-error')
        expect(document.getElementById('name-help')).toHaveTextContent(
            'Lowercase and unique.'
        )
        expect(document.getElementById('name-error')).toHaveTextContent(
            'Already taken.'
        )
        expect(screen.getByRole('alert')).toHaveTextContent('Already taken.')
    })

    it('marks required fields in text, not with an unexplained asterisk', () => {
        render(
            <FormField label="Name" required>
                <Input />
            </FormField>
        )

        const input = screen.getByRole('textbox')
        expect(input).toBeRequired()
        expect(screen.getByText('(required)')).toBeInTheDocument()
    })

    it('shows a client error after blur and clears it when the value is valid', () => {
        render(
            <FormField
                label="Port"
                validate={(value) =>
                    Number(value) > 0 ? undefined : 'Use a port above 0.'
                }
            >
                <Input defaultValue="" />
            </FormField>
        )

        const input = screen.getByRole('textbox')
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()

        fireEvent.change(input, { target: { value: '0' } })
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()

        fireEvent.blur(input)
        expect(screen.getByRole('alert')).toHaveTextContent(
            'Use a port above 0.'
        )
        expect(input).toHaveAttribute('aria-invalid', 'true')

        fireEvent.change(input, { target: { value: '8080' } })
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        expect(input).not.toHaveAttribute('aria-invalid')
    })

    it('shows a client error after the first submit attempt without a blur', () => {
        const onSubmit = vi.fn()
        render(
            <Form onSubmit={onSubmit}>
                <FormField
                    label="Name"
                    validate={(value) =>
                        value ? undefined : 'Name is required.'
                    }
                >
                    <Input defaultValue="" />
                </FormField>
                <button type="submit">Save</button>
            </Form>
        )

        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
        fireEvent.submit(
            screen.getByRole('button', { name: 'Save' }).closest('form')!
        )
        expect(screen.getByRole('alert')).toHaveTextContent('Name is required.')
    })

    it('names a control a label cannot label, such as a switch', () => {
        render(
            <FormField label="Notifications">
                <button role="switch" aria-checked="false" type="button" />
            </FormField>
        )

        expect(
            screen.getByRole('switch', { name: /Notifications/ })
        ).toBeInTheDocument()
    })
})
