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
import {
    ENVIRONMENT_ID,
    PROJECT_ID,
    SERVICE_ID,
    project,
} from '@/test-support/fixtures/projects'
import { minutesAgo } from '@/test-support/fixtures/types'

import { ServiceActions } from '../_components/service-actions'

/**
 * Deploy is a decision: no request without the confirm, and the confirm names
 * the target. The trigger's returned run id becomes a chip the operator can act
 * on without hunting the list (wave-4 `20` MF-01, wave-3 `36` §5.2).
 */
afterEach(() => {
    cleanup()
    resetScenario()
    resetMutations()
})

const SUCCESS_RUN = {
    id: '0190d000-0000-7000-8000-0000000000aa',
    status: 'success',
    environment: 'production',
    createdAt: minutesAgo(30),
    sourceConfig: { commitSha: 'abcdef1234567890', branch: 'main' },
}

const STARTED_RUN_ID = '0190d000-0000-7000-8000-0000000000bb'

function deployTo(selectedEnv: string) {
    scenario.role = 'superAdmin'
    scenario.state = 'populated'
    mutationFor('useTriggerDeployment').mutateAsync.mockResolvedValue({
        deploymentId: STARTED_RUN_ID,
        status: 'queued',
        message: 'Deployment queued',
    })
    scenario.data = {
        useProject: project(),
        useProjectCollaborators: { collaborators: [] },
        useProjectServiceEnvironmentLinks: {
            links: [
                {
                    serviceId: SERVICE_ID,
                    environmentId: ENVIRONMENT_ID,
                    environmentName: 'production',
                    isEnabled: true,
                },
            ],
        },
    }
    renderPage(
        <ServiceActions
            projectId={PROJECT_ID}
            serviceId={SERVICE_ID}
            serviceName="api"
            providerId="github"
            providerConfig={{
                sourceUrl: 'https://github.com/acme/api',
                branch: 'main',
                authSecretRef: 'default',
                autoSyncEnabled: false,
                webhookEnabled: false,
            }}
            deployments={[SUCCESS_RUN]}
            selectedEnv={selectedEnv}
        />
    )
}

describe('ServiceActions deploy', () => {
    it('has no target when the switcher says all, so Deploy cannot fire', () => {
        deployTo('all')
        const trigger = mutationFor('useTriggerDeployment')

        const deploy = screen.getByRole('button', { name: /^deploy$/i })
        expect(deploy).toBeDisabled()
        fireEvent.click(deploy)

        expect(screen.queryByRole('dialog')).toBeNull()
        expect(trigger.mutateAsync).not.toHaveBeenCalled()
    })

    it('sends nothing until the confirm is accepted, and the confirm names the target', async () => {
        deployTo('production')
        const trigger = mutationFor('useTriggerDeployment')

        fireEvent.click(
            screen.getByRole('button', { name: /deploy to production/i })
        )

        expect(screen.getByRole('dialog')).toBeInTheDocument()
        expect(
            screen.getByText(/Deploy “api” to production\?/)
        ).toBeInTheDocument()
        // Source and previous success are named, not implied.
        expect(screen.getByText(/main from acme\/api/)).toBeInTheDocument()
        expect(screen.getByText('Previous success')).toBeInTheDocument()
        expect(trigger.mutateAsync).not.toHaveBeenCalled()

        fireEvent.click(
            screen.getByRole('button', { name: /^deploy to production$/i })
        )

        await waitFor(() => {
            expect(trigger.mutateAsync).toHaveBeenCalledTimes(1)
        })
        expect(trigger.mutateAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: SERVICE_ID,
                environmentId: ENVIRONMENT_ID,
            })
        )
    })

    it('turns the returned run id into a View / Cancel chip', async () => {
        deployTo('production')

        fireEvent.click(
            screen.getByRole('button', { name: /deploy to production/i })
        )
        fireEvent.click(
            screen.getByRole('button', { name: /^deploy to production$/i })
        )

        await waitFor(() => {
            expect(screen.getByText('Run in production')).toBeInTheDocument()
        })
        const view = screen.getByRole('link', { name: 'View' })
        expect(view.getAttribute('href')).toContain(STARTED_RUN_ID)
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    })
})
