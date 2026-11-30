import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage, resetScenario, scenario } from '@/test-support'
import { DEPLOYMENT_ID } from '@/test-support/fixtures/projects'

import { DeploymentLogsViewer } from './deployment-logs-viewer'

/**
 * WEB-122: the deployment logs viewer must say WHY a pane is empty. An empty
 * `<div>` is the regression: the operator cannot tell "still building" from
 * "this run is finished and wrote nothing" from "we loaded nothing".
 */
afterEach(() => {
    cleanup()
    resetScenario()
})

function renderViewer(
    status: string,
    logs: readonly { id: string; message: string }[]
) {
    resetScenario()
    scenario.state = 'populated'
    scenario.data = {
        useDeploymentLogs: {
            logs: logs.map((line) => ({
                id: line.id,
                level: 'info',
                phase: null,
                message: line.message,
                timestamp: '2026-11-15T10:00:00.000Z',
            })),
            hasMore: false,
        },
    }
    renderPage(
        <DeploymentLogsViewer deploymentId={DEPLOYMENT_ID} status={status} />
    )
}

describe('Deployment logs viewer states', () => {
    it('says a running deployment has not written output yet', () => {
        renderViewer('building', [])

        expect(screen.getByText(/still building/i)).toBeTruthy()
        expect(screen.queryByRole('log')).toBeNull()
    })

    it('says a finished deployment wrote no output', () => {
        renderViewer('success', [])

        expect(
            screen.getByText(/no logs for this deployment yet/i)
        ).toBeTruthy()
        expect(screen.queryByRole('log')).toBeNull()
    })

    it('renders the lines and says the stream has ended', () => {
        renderViewer('success', [{ id: 'line-1', message: 'BOOM' }])

        expect(screen.getByRole('log')).toBeTruthy()
        expect(screen.getByText(/BOOM/)).toBeTruthy()
        expect(screen.getByText(/stream ended/i)).toBeTruthy()
        expect(screen.queryByText(/still building/i)).toBeNull()
    })

    it('keeps an in-progress run live instead of declaring it ended', () => {
        renderViewer('deploying', [{ id: 'line-1', message: 'pushing image' }])

        expect(screen.getByText(/pushing image/)).toBeTruthy()
        expect(screen.getByLabelText(/pause live updates/i)).toBeTruthy()
        expect(screen.queryByText(/stream ended/i)).toBeNull()
    })
})
