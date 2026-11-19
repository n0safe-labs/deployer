import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage, resetScenario, scenario } from '@/test-support'
import { minutesAgo } from '@/test-support/fixtures'
import {
    DEPLOYMENT_ID,
    PROJECT_ID,
    SERVICE_ID,
    project,
    service,
} from '@/test-support/fixtures/projects'

import { DashboardServiceOverviewView } from '../../[projectId]/services/[serviceId]/service-overview-view'


/**
 * WEB-003: the service overview has no status field on the entity, so it derives
 * status from the latest deployment and the service's active flag.
 */
afterEach(() => {
    cleanup()
    resetScenario()
})

function renderOverview(isActive: boolean) {
    resetScenario()
    scenario.state = 'populated'
    scenario.params = { projectId: PROJECT_ID, serviceId: SERVICE_ID }
    scenario.data = {
        useProject: project(),
        useService: service({ isActive }),
        useProjectServiceEnvironmentLinks: { links: [] },
        useServiceDependencies: { dependencies: [], subServices: [] },
        useDeploymentList: {
            data: [
                {
                    id: DEPLOYMENT_ID,
                    serviceId: SERVICE_ID,
                    status: 'success',
                    environment: 'production',
                    createdAt: minutesAgo(10),
                },
            ],
        },
    }
    renderPage(<DashboardServiceOverviewView />)
}

describe('Service overview status', () => {
    it('shows running for an active service whose last deploy succeeded', () => {
        renderOverview(true)
        expect(screen.getByTitle('Last deployment succeeded')).toBeTruthy()
        expect(screen.getByText('Running')).toBeTruthy()
    })

    it('does not call a switched-off service running', () => {
        renderOverview(false)
        expect(screen.getByTitle('Service is disabled')).toBeTruthy()
        expect(screen.getByText('Stopped')).toBeTruthy()
    })
})
