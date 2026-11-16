import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    asComponent, renderPage } from '@/test-support'

import DashboardServiceLogsPageRaw from './page'

const DashboardServiceLogsPage = asComponent(DashboardServiceLogsPageRaw)


/**
 * WEB-122: the service Logs tab is an ACTIVITY view (WEB-001 tracks the real
 * container output). Its copy must keep saying so and keep saying what an empty
 * pane means — regressing to a bare pane loses both.
 */

vi.mock('next/navigation', () => ({
    useParams: () => ({
        projectId: '0190b000-0000-7000-8000-000000000001',
        serviceId: '0190c000-0000-7000-8000-000000000001',
    }),
    useRouter: () => ({ push: () => undefined }),
    useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/domains/docker/hooks', () => {
    const list = {
        data: [],
        meta: { total: 0, limit: 300, offset: 0 },
    }
    return {
        useDockerContainerList: () => ({ data: list, isLoading: false }),
        useDockerDeploymentList: () => ({
            data: list,
            isLoading: false,
            error: null,
            refetch: vi.fn(),
        }),
    }
})
// A disconnected, empty mesh snapshot: no replicas, no deployments, no events.
vi.mock('@/domains/mesh/hooks', () => ({
    useMeshSseState: () => ({
        status: 'disconnected',
        lastError: null,
        state: null,
    }),
}))
// A dashboard component in the tree reads the session; the page does not.
vi.mock('@/lib/auth', () => ({
    useSession: () => ({
        data: null,
        isPending: false,
        error: null,
        refetch: vi.fn(),
    }),
    signOut: vi.fn(),
    authClient: {},
}))
vi.mock('@/routes', async () =>
    (await import('@/test-support/routes')).routesModule()
)

afterEach(cleanup)

function renderLogsPage() {
    renderPage(<DashboardServiceLogsPage />)
}

describe('Service logs page copy', () => {
    it('keeps the Activity heading and states it is not process output', () => {
        renderLogsPage()

        expect(screen.getByRole('heading', { name: 'Activity' })).toBeTruthy()
        expect(
            screen.getByText(/not the process output of your containers/i)
        ).toBeTruthy()
    })

    it('explains an empty pane instead of rendering nothing', () => {
        renderLogsPage()

        expect(
            screen.getByText(/no activity for this service yet/i)
        ).toBeTruthy()
    })
})
