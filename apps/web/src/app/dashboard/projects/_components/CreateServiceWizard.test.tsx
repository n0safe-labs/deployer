import '@/test-support/mocks'

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderPage, resetMutations, resetScenario } from '@/test-support'
import { PROJECT_ID } from '@/test-support/fixtures/projects'

import { CreateServiceWizard } from './CreateServiceWizard'

/**
 * D7 / P1-1: Enter inside any wizard field used to advance the step, and on the
 * last step it deployed. Only an explicit Next or Create click may act.
 */
afterEach(() => {
    cleanup()
    resetScenario()
    resetMutations()
})

function renderWizard(onConfirm = vi.fn().mockResolvedValue(null)) {
    renderPage(
        <CreateServiceWizard
            open
            onOpenChange={() => undefined}
            projectId={PROJECT_ID}
            onConfirm={onConfirm}
            creating={false}
        />
    )
    return onConfirm
}

describe('CreateServiceWizard keyboard semantics', () => {
    it('does not advance or submit when Enter is pressed in a field', () => {
        const onConfirm = renderWizard()

        const name = screen.getByPlaceholderText('api-gateway')
        fireEvent.change(name, { target: { value: 'api' } })
        fireEvent.keyDown(name, { key: 'Enter', code: 'Enter' })
        fireEvent.submit(name.closest('form')!)

        expect(onConfirm).not.toHaveBeenCalled()
        expect(screen.getByRole('dialog')).toHaveTextContent('Step 1 of')
        // Nothing inside the wizard can implicitly submit it.
        expect(
            document.querySelectorAll('form button[type="submit"]')
        ).toHaveLength(0)
    })

    it('advances only on an explicit Next click, and never creates', async () => {
        const onConfirm = renderWizard()

        const name = screen.getByPlaceholderText('api-gateway')
        fireEvent.change(name, { target: { value: 'api' } })
        fireEvent.click(screen.getByRole('button', { name: /next/i }))

        await waitFor(() => {
            expect(screen.getByRole('dialog')).toHaveTextContent('Step 2 of')
        })
        expect(onConfirm).not.toHaveBeenCalled()
    })
})
