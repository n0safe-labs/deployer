import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Form } from '../form'

afterEach(cleanup)

describe('Form', () => {
    it('submits once when Enter is pressed in a field', async () => {
        const user = userEvent.setup()
        const onSubmit = vi.fn()

        render(
            <Form onSubmit={onSubmit}>
                <input aria-label="Name" />
                <button type="submit">Save</button>
            </Form>
        )

        await user.type(screen.getByRole('textbox'), 'api{Enter}')
        expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('ignores submit while a save is pending', async () => {
        const user = userEvent.setup()
        const onSubmit = vi.fn()

        render(
            <Form onSubmit={onSubmit} pending>
                <input aria-label="Name" />
                <button type="submit">Save</button>
            </Form>
        )

        await user.type(screen.getByRole('textbox'), 'api{Enter}')
        expect(onSubmit).not.toHaveBeenCalled()
    })

    it('never runs a submit action in step mode', async () => {
        const user = userEvent.setup()
        const onStep = vi.fn()

        render(
            <Form mode="step" onStep={onStep}>
                <input aria-label="Name" />
                <button type="submit">Continue</button>
            </Form>
        )

        await user.type(screen.getByRole('textbox'), 'api{Enter}')
        expect(onStep).toHaveBeenCalledTimes(1)
    })
})
