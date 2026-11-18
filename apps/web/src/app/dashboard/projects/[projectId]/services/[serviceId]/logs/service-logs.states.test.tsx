import '@/test-support/mocks'

import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage, resetScenario, scenario } from '@/test-support'
import {
    DEPLOYMENT_ID,
    PROJECT_ID,
    SERVICE_ID,
} from '@/test-support/fixtures/projects'

import { DashboardServiceLogsView } from './logs-view'

/**
 * WEB-001: the Logs tab leads with the service's REAL output. It must render a
 * streamed stderr line, and name the three silent states — not started, previous
 * container, node unreachable — instead of composing a sentence from statuses.
 */

const emptyPage = () => ({
    data: [],
    meta: { total: 0, limit: 300, offset: 0 },
})

const container = (over: Record<string, unknown> = {}) => ({
    id: 'c-api-1',
    name: 'deployer-api-1',
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    status: 'running',
    health: 'healthy',
    updatedAt: '2026-11-17T10:00:00.000Z',
    startedAt: '2026-11-17T09:00:00.000Z',
    ...over,
})

afterEach(() => {
    cleanup()
    resetScenario()
})

function renderLogs() {
    scenario.state = 'populated'
    scenario.params = { projectId: PROJECT_ID, serviceId: SERVICE_ID }
    renderPage(<DashboardServiceLogsView />)
}

describe('Service logs — Output tab', () => {
    it('renders the exact stderr line the container wrote', () => {
        scenario.data = {
            useDockerContainerList: {
                data: [container()],
                meta: { total: 1, limit: 300, offset: 0 },
            },
            useDockerDeploymentList: emptyPage(),
            useDockerContainerLogsStream: [
                {
                    id: 'line-1',
                    timestamp: '2026-11-17T10:00:01.000Z',
                    stream: 'stderr',
                    level: 'error',
                    message: 'BOOM',
                },
            ],
            useDeploymentLogs: { logs: [], hasMore: false },
            useDeploymentStream: [],
        }

        renderLogs()

        expect(screen.getByText(/BOOM/)).toBeTruthy()
        expect(screen.getByText('[stderr]')).toBeTruthy()
        expect(screen.queryByText(/not the process output/i)).toBeNull()
    })

    it('says the service has not started when nothing was ever deployed', () => {
        scenario.data = {
            useDockerContainerList: emptyPage(),
            useDockerDeploymentList: emptyPage(),
            // The view reads the service's deployments through the domain hook;
            // the global docker list is not what decides "never deployed".
            useDeploymentList: {
                data: [],
                meta: { total: 0, limit: 100, offset: 0 },
            },
        }

        renderLogs()

        expect(screen.getByText(/has not been started yet/i)).toBeTruthy()
    })

    it('says the node is unreachable instead of showing an empty pane', () => {
        scenario.perHook.useDockerContainerList = 'error'
        scenario.data = {
            useDockerDeploymentList: emptyPage(),
        }

        renderLogs()

        expect(screen.getByText(/node unreachable/i)).toBeTruthy()
        expect(screen.getByText(/did not answer/i)).toBeTruthy()
    })

    it('labels a stopped replica as a previous container', () => {
        scenario.data = {
            useDockerContainerList: {
                data: [container({ status: 'exited' })],
                meta: { total: 1, limit: 300, offset: 0 },
            },
            useDockerDeploymentList: emptyPage(),
            useDockerContainerLogsSnapshot: {
                generatedAt: '2026-11-17T10:05:00.000Z',
                entries: [
                    {
                        id: 'old-1',
                        timestamp: '2026-11-17T09:59:00.000Z',
                        stream: 'stdout',
                        level: 'info',
                        message: 'last line before shutdown',
                    },
                ],
            },
            useDeploymentLogs: { logs: [], hasMore: false },
            useDeploymentStream: [],
        }

        renderLogs()

        expect(screen.getByText(/no running replica/i)).toBeTruthy()
        expect(screen.getByText(/last line before shutdown/)).toBeTruthy()
    })
})

describe('Service logs — Events tab', () => {
    it('keeps the status timeline available as a secondary tab', () => {
        scenario.data = {
            useDockerContainerList: {
                data: [container()],
                meta: { total: 1, limit: 300, offset: 0 },
            },
            useDockerDeploymentList: {
                data: [
                    {
                        id: DEPLOYMENT_ID,
                        serviceId: SERVICE_ID,
                        containerName: 'deployer-api-1',
                        status: 'success',
                        environment: 'production',
                        updatedAt: '2026-11-17T10:00:00.000Z',
                    },
                ],
                meta: { total: 1, limit: 300, offset: 0 },
            },
            useDockerContainerLogsStream: [],
            useDeploymentLogs: { logs: [], hasMore: false },
            useDeploymentStream: [],
        }

        renderLogs()
        fireEvent.click(screen.getByRole('tab', { name: 'Events' }))

        expect(
            screen.getByText(/not the process output of your containers/i)
        ).toBeTruthy()
    })
})
