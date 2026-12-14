import { cleanup, render, screen } from '@testing-library/react'
import { withNuqsTestingAdapter } from 'nuqs/adapters/testing'
import { describe, expect, it, vi } from 'vitest'

import ReleasesPage from '@/app/(app)/releases/page'
import ServicesPage from '@/app/(app)/services/page'

/**
 * The middle of the critical flow, at the component level: the services inventory
 * renders a seeded row, and the release ledger renders the release that row points at.
 * The Playwright suite drives the same path through real navigation; this pins the two
 * screens' data contracts without a browser.
 */
const fixtures = vi.hoisted(() => {
    const at = '2026-01-01T00:00:00.000Z'
    const service = {
        key: 'project-e2e/service-e2e',
        id: 'service-e2e',
        name: 'api-gateway',
        description: 'Public API',
        projectId: 'project-e2e',
        projectName: 'Platform',
        projectArchived: false,
        type: 'application',
        providerId: 'provider-e2e',
        active: true,
        port: 3000,
        updatedAt: at,
        latestRelease: {
            id: 'release-e2e',
            status: 'success',
            createdAt: at,
        },
        owner: null,
        health: null,
        dependencies: null,
    }
    const releaseList = {
        items: [
            {
                id: 'release-e2e',
                name: 'api-gateway-1',
                serviceId: service.id,
                serviceName: service.name,
                projectId: service.projectId,
                projectName: service.projectName,
                environment: 'production',
                status: 'success',
                source: 'github',
                branch: 'main',
                commit: '0123456789abcdef0123456789abcdef01234567',
                pullRequestNumber: null,
                fileName: null,
                image: null,
                imageDigest: null,
                domainUrl: 'https://api.deployer.test',
                accessUrl: null,
                triggeredBy: 'user-e2e',
                createdAt: at,
                finishedAt: at,
                durationMs: 42_000,
                progressPercent: 100,
                summary: null,
                inFlight: false,
                canCancel: false,
                canRetry: true,
            },
        ],
        total: 1,
        service: null,
        notChecked: [],
        generatedAt: at,
    }
    const tree = {
        groups: [],
        services: [],
        settings: [],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
    return { service, releaseList, tree }
})

vi.mock('next/navigation', () => ({
    useRouter: () => ({
        push: vi.fn(),
        replace: vi.fn(),
        refresh: vi.fn(),
        back: vi.fn(),
        prefetch: vi.fn(),
    }),
    usePathname: () => '/services',
    useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/domains/services-index/hooks', () => ({
    useAllServices: () => ({
        entries: [fixtures.service],
        unread: [],
        loading: false,
        failed: false,
        remaining: 0,
        totalProjects: 1,
        truncatedProjects: false,
        truncatedServices: false,
        refetch: vi.fn(),
    }),
    useServiceFacts: () => ({ facts: new Map(), pending: false }),
    useCatalogFacts: () => ({
        facts: new Map(),
        pending: false,
        unread: false,
    }),
    useBulkPause: () => ({ pending: false, mutateAsync: vi.fn() }),
    useBulkResume: () => ({ pending: false, mutateAsync: vi.fn() }),
    useBulkRedeploy: () => ({ pending: false, mutateAsync: vi.fn() }),
}))

vi.mock('@/domains/tree/core/store', () => ({
    useTree: () => ({ state: fixtures.tree, ready: true }),
}))

vi.mock(
    '@/domains/topology/components/create-service/create-service-sheet',
    () => ({ CreateServiceSheet: () => null })
)

vi.mock('@/domains/releases/hooks', () => ({
    useReleases: () => ({
        data: fixtures.releaseList,
        isPending: false,
        isFetching: false,
        isError: false,
        refetch: vi.fn(),
    }),
    useCancelRelease: () => ({ mutate: vi.fn() }),
    useRetryRelease: () => ({ mutate: vi.fn() }),
}))

vi.mock('@/domains/releases/components/approvals-panel', () => ({
    ApprovalsPanel: () => null,
}))
vi.mock('@/domains/releases/components/releases-tabs', () => ({
    ReleasesTabs: () => null,
}))
vi.mock('@/app/(app)/releases/_components/new-release-sheet', () => ({
    NewReleaseSheet: () => null,
}))

describe('services to releases', () => {
    it('renders the seeded service and the release ledger row', () => {
        // Both pages read list state through nuqs (`useUrlState`); the testing
        // adapter supplies empty search params — matching the `next/navigation`
        // stub above — with no Next router.
        const wrapper = withNuqsTestingAdapter({ searchParams: '' })
        render(<ServicesPage />, { wrapper })
        expect(
            screen
                .getByRole('link', { name: 'api-gateway' })
                .getAttribute('href')
        ).toBe('/services/service-e2e')
        expect(screen.getByText('Platform')).not.toBeNull()

        cleanup()
        render(<ReleasesPage />, { wrapper })
        expect(
            screen
                .getByRole('link', { name: 'api-gateway' })
                .getAttribute('href')
        ).toBe('/releases/release-e2e')
        expect(screen.getByText('Live', { exact: true })).not.toBeNull()
        expect(screen.getByText('production')).not.toBeNull()
    })
})
