import '@/test-support/mocks'

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
    renderPage,
    resetMutations,
    resetScenario,
    scenario,
} from '@/test-support'
import { SERVICE_ID, project, service } from '@/test-support/fixtures/projects'
import { minutesAgo } from '@/test-support/fixtures/types'

import { ServicesView } from './services-view'

/**
 * Fleet-wide services list: creating needs ONE project. The page must ask for it
 * when the list is not scoped, and must never invent a default.
 */
afterEach(() => {
    cleanup()
    resetScenario()
    resetMutations()
})

// Radix Select asks the pointer for capture; jsdom does not implement it.
beforeAll(() => {
    const element = Element.prototype as unknown as {
        hasPointerCapture?: (id: number) => boolean
        setPointerCapture?: (id: number) => void
        releasePointerCapture?: (id: number) => void
        scrollIntoView?: () => void
    }
    element.hasPointerCapture = () => false
    element.setPointerCapture = () => undefined
    element.releasePointerCapture = () => undefined
    element.scrollIntoView = () => undefined
})

function renderList() {
    scenario.role = 'superAdmin'
    scenario.state = 'populated'
    scenario.data = {
        useServiceList: {
            data: [service()],
            meta: { total: 1, page: 1, pageSize: 50, hasMore: false },
        },
        useProjectList: {
            data: [project()],
            meta: { total: 1, page: 1, pageSize: 50, hasMore: false },
        },
        useDeploymentList: {
            data: [
                {
                    id: '0190d000-0000-7000-8000-0000000000aa',
                    serviceId: SERVICE_ID,
                    status: 'success',
                    environment: 'production',
                    createdAt: minutesAgo(10),
                },
            ],
            meta: { total: 1, page: 1, pageSize: 50, hasMore: false },
        },
    }
    renderPage(<ServicesView />)
}

describe('Services list — create', () => {
    // `@/routes/hooks` is mocked to an empty query string in tests, so the view
    // always sees a fleet-wide list here: that IS the branch that must ask.
    it('asks for a project when the list is fleet-wide', () => {
        renderList()

        fireEvent.click(screen.getByRole('button', { name: /create service/i }))

        expect(screen.getByRole('dialog')).toHaveTextContent('Which project?')
        // No default: Continue is unavailable until a project is chosen, and the
        // wizard has not mounted.
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
        expect(screen.queryByText(/Step 1 of/)).toBeNull()
    })

    it('opens the wizard only after a project is chosen', async () => {
        const user = userEvent.setup()
        renderList()

        await user.click(
            screen.getByRole('button', { name: /create service/i })
        )
        await user.click(
            screen.getByRole('combobox', {
                name: /project for the new service/i,
            })
        )
        await user.click(
            await screen.findByRole('option', { name: 'Storefront' })
        )

        expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
        await user.click(screen.getByRole('button', { name: 'Continue' }))

        await waitFor(() => {
            expect(screen.getByText(/Step 1 of/)).toBeInTheDocument()
        })
        expect(screen.queryByText('Which project?')).toBeNull()
    })
})
