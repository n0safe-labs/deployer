import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage, resetScenario, scenario } from '@/test-support'
import {
    ENVIRONMENT_ID,
    PROJECT_ID,
    SERVICE_ID,
    project,
    service,
} from '@/test-support/fixtures/projects'

import { DashboardServiceConfigurationEnvironmentView } from '../../[projectId]/services/[serviceId]/configuration/environment/environment-view'


/**
 * WEB-002: the env Config link must come from the environment UUID. A name is
 * not an id: it may only render when the link row carries `environmentId`.
 */
afterEach(() => {
    cleanup()
    resetScenario()
})

function renderLinks(
    links: readonly {
        serviceId: string
        environmentName: string
        environmentId?: string
        isEnabled?: boolean
    }[]
) {
    resetScenario()
    scenario.state = 'populated'
    scenario.params = { projectId: PROJECT_ID, serviceId: SERVICE_ID }
    scenario.data = {
        useProject: project(),
        useService: service(),
        useProjectVariableTemplates: { templates: [] },
        useProjectServiceEnvironmentLinks: { links },
    }
    renderPage(<DashboardServiceConfigurationEnvironmentView />)
}

describe('Service environment config links', () => {
    it('links Config only when the link row has the environment UUID', () => {
        renderLinks([
            {
                serviceId: SERVICE_ID,
                environmentName: 'production',
                environmentId: ENVIRONMENT_ID,
                isEnabled: true,
            },
        ])
        expect(screen.getByRole('link', { name: /config/i })).toBeTruthy()
    })

    it('does not turn an environment name into a Config link', () => {
        renderLinks([
            {
                serviceId: SERVICE_ID,
                environmentName: 'production',
                isEnabled: true,
            },
        ])
        expect(screen.queryByRole('link', { name: /config/i })).toBeNull()
        expect(
            screen.getAllByTitle(/no environment row to configure/i).length
        ).toBeGreaterThan(0)
    })
})
