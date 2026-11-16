import '@/test-support/mocks'

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
    asComponent,
    mutationFor,
    renderPage,
    resetScenario,
    scenario,
} from '@/test-support'
import { minutesAgo } from '@/test-support/fixtures'
import {
    PROJECT_ID,
    SERVICE_ID,
    project,
    service,
} from '@/test-support/fixtures/projects'

import ProjectDeploymentsPageRaw from '../../[projectId]/deployments/page'

const ProjectDeploymentsPage = asComponent(ProjectDeploymentsPageRaw)


const NEW_ID = '0190d000-0000-7000-8000-0000000000f1'
const OLD_ID = '0190d000-0000-7000-8000-0000000000f0'

/**
 * WEB-005: the rollback request needs an explicit target — the previous
 * successful deployment, not the row that was clicked.
 */
afterEach(() => {
    cleanup()
    resetScenario()
})

describe('Project deployments rollback', () => {
    it('sends targetDeploymentId of the previous successful run', async () => {
        resetScenario()
        scenario.state = 'populated'
        scenario.params = { projectId: PROJECT_ID }
        scenario.data = {
            useProject: project(),
            useServiceList: { data: [service()] },
            useDeploymentList: {
                data: [
                    {
                        id: NEW_ID,
                        serviceId: SERVICE_ID,
                        status: 'success',
                        environment: 'production',
                        createdAt: minutesAgo(10),
                    },
                    {
                        id: OLD_ID,
                        serviceId: SERVICE_ID,
                        status: 'success',
                        environment: 'production',
                        createdAt: minutesAgo(60),
                    },
                ],
            },
        }

        renderPage(<ProjectDeploymentsPage />)

        fireEvent.click(
            screen.getAllByRole('button', {
                name: /roll back deployment/i,
            })[0]!
        )
        fireEvent.click(screen.getByRole('button', { name: 'Rollback' }))

        const rollback = mutationFor('useRollbackDeployment')
        await waitFor(() => {
            expect(rollback.mutateAsync).toHaveBeenCalledWith({
                params: { id: NEW_ID },
                body: { targetDeploymentId: OLD_ID },
            })
        })
    })
})
