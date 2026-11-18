import '@/test-support/mocks'

import { cleanup, screen, within } from '@testing-library/react'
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
 * The services list is ONE paged owner (`wave-4/08 §3`): a page of services and
 * `meta.total`, never a 100-row window presented as the fleet. Create lives on
 * the scoped page (`?project=`), so a fleet-wide list offers no create control
 * to wire to an invented project.
 */
afterEach(() => {
    cleanup()
    resetScenario()
    resetMutations()
})

// Radix menus ask the pointer for capture; jsdom does not implement it.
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

function renderList(total = 412) {
    scenario.role = 'superAdmin'
    scenario.state = 'populated'
    scenario.data = {
        useServiceList: {
            data: [service()],
            meta: { total, page: 1, pageSize: 50, hasMore: total > 50 },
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
                    domainUrl: 'https://api.acme.example',
                    createdAt: minutesAgo(10),
                },
            ],
            meta: { total: 1, page: 1, pageSize: 50, hasMore: false },
        },
        // The shared fixture's link rows carry no environment name, which the
        // teardown sentence reads: an empty set keeps the delete test honest.
        useProjectServiceEnvironmentLinks: { links: [] },
    }
    renderPage(<ServicesView />)
}

describe('Services list — one paged owner', () => {
    it('reads the caption from meta.total, not from the rows on screen', () => {
        renderList(412)

        expect(screen.getByText(/1–50 of 412/)).toBeInTheDocument()
        // The banned KPI strip is gone; the count line states the fleet once.
        expect(screen.queryByText('Switched on')).toBeNull()
    })

    it('offers no fleet-wide create: a service belongs to one project', () => {
        renderList()

        expect(
            screen.queryByRole('button', { name: /create service/i })
        ).toBeNull()
        // The old "Which project?" picker is deleted with the branch it served.
        expect(screen.queryByText('Which project?')).toBeNull()
    })

    it('deletes from the row menu through the typed-name dialog', async () => {
        const user = userEvent.setup()
        renderList()

        await user.click(
            screen.getByRole('button', { name: /actions for api/i })
        )
        await user.click(
            await screen.findByRole('menuitem', { name: /^delete/i })
        )

        const dialog = await screen.findByRole('dialog')
        expect(within(dialog).getByText(/delete api\?/i)).toBeInTheDocument()

        const confirm = within(dialog).getByRole('button', {
            name: 'Delete service',
        })
        expect(confirm).toBeDisabled()

        await user.type(within(dialog).getByRole('textbox'), 'api')
        expect(confirm).toBeEnabled()
    })
})
