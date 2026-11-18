import '@/test-support/mocks'

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
    mutationFor,
    renderPage,
    resetMutations,
    resetScenario,
    scenario,
} from '@/test-support'
import { minutesAgo } from '@/test-support/fixtures'
import {
    PROJECT_ID,
    SERVICE_ID,
    project,
} from '@/test-support/fixtures/projects'

import { ServiceActions } from './service-actions'

const DEPLOYMENT_ID = '0190d000-0000-7000-8000-000000000011'

function renderActions() {
    return renderPage(
        <ServiceActions
            projectId={PROJECT_ID}
            serviceId={SERVICE_ID}
            deployments={[
                {
                    id: DEPLOYMENT_ID,
                    status: 'success',
                    environment: 'production',
                    createdAt: minutesAgo(5),
                    triggeredBy: 'user-1',
                },
            ]}
            selectedEnv="production"
        />
    )
}

afterEach(() => {
    cleanup()
    resetMutations()
    resetScenario()
})

describe('Service header deploy controls', () => {
    it('triggers from the saved service, with no inline source', async () => {
        resetScenario()
        scenario.state = 'populated'
        scenario.data = { useProject: project() }

        renderActions()
        fireEvent.click(
            screen.getByRole('button', { name: 'Deploy to production' })
        )

        const trigger = mutationFor('useTriggerDeployment')
        await waitFor(() => {
            expect(trigger.mutateAsync).toHaveBeenCalledTimes(1)
        })
        const payload = trigger.mutateAsync.mock.calls[0]?.[0] as Record<
            string,
            unknown
        >
        expect(payload).toEqual({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        // DEPLOY-110: the server resolves repository/builder/runner; a web
        // payload that still carried `source` would be contract drift.
        expect(payload).not.toHaveProperty('source')
    })

    it('hides Deploy, Redeploy, Cancel and Rollback from a project member', () => {
        resetScenario()
        scenario.state = 'populated'
        scenario.role = 'viewer'
        scenario.data = {
            useProject: project({ ownerId: 'user-2' }),
            useProjectCollaborators: {
                collaborators: [{ userId: 'user-1', role: 'member' }],
            },
        }

        renderActions()

        expect(
            screen.queryByRole('button', {
                name: /deploy|redeploy|rollback|cancel/i,
            })
        ).toBeNull()
        expect(
            screen.getByText(/deploy actions are hidden/i)
        ).toBeInTheDocument()
    })
})
