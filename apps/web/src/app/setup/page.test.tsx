import { render, screen, waitFor } from '@testing-library/react'
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
    safe: vi.fn(),
    redirect: vi.fn(),
}))

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}))

vi.mock('@n0safe-labs/ui/components/shadcn/card', () => ({
    Card: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    CardHeader: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    CardTitle: ({ children }: { children: React.ReactNode }) => (
        <h1>{children}</h1>
    ),
    CardDescription: ({ children }: { children: React.ReactNode }) => (
        <p>{children}</p>
    ),
    CardContent: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    CardFooter: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/button', () => ({
    Button: ({
        children,
        ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button {...props}>{children}</button>
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/input', () => ({
    Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
        <input {...props} />
    ),
}))

vi.mock('@n0safe-labs/ui/components/shadcn/alert', () => ({
    Alert: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    AlertDescription: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
    ),
}))

vi.mock('@n0safe-labs/ui/components/atomics/atoms/Icon', () => ({
    Spinner: () => <span>spinner</span>,
}))

vi.mock('next/navigation', () => ({
    redirect: mocks.redirect,
}))

vi.mock('@/routes', () => ({
    Setup: Object.assign(
        vi.fn(
            (
                _params: unknown = {},
                search: Record<string, string | undefined> = {}
            ) => {
                const qs = new URLSearchParams()
                if (search.redirectTo) qs.set('redirectTo', search.redirectTo)
                const query = qs.toString()
                return query ? `/setup?${query}` : '/setup'
            }
        ),
        {
            // Wrap the async server function as a regular React component
            // that calls the function and renders the result.
            Route: (
                component: (props: {
                    searchParams: Record<string, string | undefined>
                }) => React.ReactNode | Promise<React.ReactNode>
            ) => {
                const WrappedPage = (props: {
                    searchParams: Record<string, string | undefined>
                }) => {
                    const [result, setResult] =
                        React.useState<React.ReactNode | null>(null)
                    const [error, setError] = React.useState<Error | null>(null)
                    React.useEffect(() => {
                        Promise.resolve(
                            component({ searchParams: props.searchParams })
                        )
                            .then(setResult)
                            .catch(setError)
                    }, [])
                    if (error) throw error
                    return <>{result}</>
                }
                return WrappedPage
            },
        }
    ),
    AuthSignin: Object.assign(
        vi.fn(
            (
                _params: unknown = {},
                search: Record<string, string | undefined> = {}
            ) => {
                const qs = new URLSearchParams()
                if (search.redirectTo) qs.set('redirectTo', search.redirectTo)
                if (search.callbackUrl)
                    qs.set('callbackUrl', search.callbackUrl)
                const query = qs.toString()
                return query ? `/auth/signin?${query}` : '/auth/signin'
            }
        ),
        {
            Link: ({ children }: { children: React.ReactNode }) => (
                <a href="/auth/signin">{children}</a>
            ),
        }
    ),
}))

vi.mock('@/domains/setup/endpoints', () => ({
    setupEndpoints: {
        getState: { call: vi.fn() },
        getNodeStatus: { call: vi.fn() },
        getPostSetupDestination: { call: vi.fn() },
    },
}))

// The welcome panel fetches the preflight through the real hook in production.
// Stubbed here so the page test does not need a QueryClient provider; the
// contract shape is the one the server returns.
vi.mock('@/domains/setup/hooks', () => ({
    useSetupPreflight: () => ({
        data: { ready: true, checks: [], checkedAt: new Date() },
        error: null,
    }),
}))

vi.mock('@orpc/client', () => ({
    safe: mocks.safe,
    // The setup API pulls in the standard link, which imports these at module scope.
    RPCJsonSerializer: class RPCJsonSerializer {},
    RPCLink: class RPCLink {},
}))

vi.mock('@/lib/orpc/typed-errors', () => ({
    getErrorMessage: vi.fn((_err: unknown, fallback: string) => {
        // Simulate real behavior: if error has a message, return it
        const err = _err as { message?: string } | null
        return err?.message ?? fallback
    }),
}))

// The wizard now lives in the shared UI package (one implementation for the
// API and the web app), so the mock must target that specifier — mocking the
// old local path silently stopped applying and pulled in the real wizard tree.
vi.mock('@deployer/ui/components/setup/setup-wizard', () => ({
    SetupWizard: () => <div>Setup Wizard</div>,
}))

// The adapter supplies the wizard's data access and eagerly imports the auth
// client; it is irrelevant here because the wizard itself is mocked.
vi.mock('@/domains/setup/api', () => ({ setupApi: {} }))

vi.mock('./_component/ErrorScreen', () => ({
    ErrorScreen: ({ message }: { message: string }) => <div>{message}</div>,
}))

// The completion report runs the platform verification (server poll + browser
// probes) and has its own coverage; the page test only pins the server-side
// branch that decides between the wizard and that report.
vi.mock('./_component/SetupComplete', () => ({
    SetupComplete: ({
        destination,
        node,
        couldNotCheck,
    }: {
        destination: { url: string } | null
        node: { strategy: string | null } | null
        couldNotCheck: string[]
    }) => (
        <div>
            <p>Setup report</p>
            <p>{destination?.url ?? 'no destination'}</p>
            <p>{node?.strategy ?? 'no node'}</p>
            <p>{couldNotCheck.join(' | ')}</p>
        </div>
    ),
}))

import SetupPage from './page'
const SetupPageLoose = SetupPage as unknown as React.ComponentType<{
    params?: Record<string, never>
    searchParams: {
        redirectTo?: string
        callbackUrl?: string
        meshSetupReturn?: string
        meshServer?: string
    }
}>

describe('Setup page', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('renders the completion report when setup is already done', async () => {
        // Three reads in order: state, node config, post-setup destination.
        mocks.safe
            .mockResolvedValueOnce([
                null,
                {
                    needsSetup: false,
                    state: 'completed',
                    strategy: 'local',
                    currentStep: null,
                    progressPercent: 100,
                    steps: [],
                    completedAt: new Date(),
                },
                true,
            ])
            .mockResolvedValueOnce([
                null,
                {
                    isConfigured: true,
                    nodeId: '00000000-0000-4000-8000-000000000000',
                    strategy: 'local',
                    meshUrlsSnapshot: [],
                    configuredAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                true,
            ])
            .mockResolvedValueOnce([
                null,
                {
                    kind: 'dashboard',
                    url: 'https://web.example.com/',
                    managedWebEnabled: true,
                },
                true,
            ])

        render(
            <SetupPageLoose
                params={{}}
                searchParams={{ redirectTo: '/dashboard/services' }}
            />
        )

        await waitFor(() => {
            expect(screen.getByText('Setup report')).toBeInTheDocument()
        })
        // The old blind redirect to sign-in is gone: a completed install gets
        // the report, and its way out is gated on verification inside it.
        expect(mocks.redirect).not.toHaveBeenCalled()
        expect(screen.getByText('https://web.example.com/')).toBeInTheDocument()
        expect(screen.getByText('local')).toBeInTheDocument()
    })

    it('states a failed read instead of inventing a destination', async () => {
        mocks.safe
            .mockResolvedValueOnce([
                null,
                {
                    needsSetup: false,
                    state: 'completed',
                    strategy: 'local',
                    currentStep: null,
                    progressPercent: 100,
                    steps: [],
                    completedAt: new Date(),
                },
                true,
            ])
            .mockResolvedValueOnce([
                { code: 'INTERNAL_SERVER_ERROR', message: 'node unreadable' },
                undefined,
                true,
            ])
            .mockResolvedValueOnce([
                { code: 'INTERNAL_SERVER_ERROR', message: 'no destination' },
                undefined,
                true,
            ])

        render(<SetupPageLoose params={{}} searchParams={{}} />)

        await waitFor(() => {
            expect(screen.getByText('Setup report')).toBeInTheDocument()
        })
        expect(screen.getByText('no destination')).toBeInTheDocument()
        expect(
            screen.getByText(/Could not read the node config: node unreadable/)
        ).toBeInTheDocument()
    })

    it('shows setup wizard when setup is needed', async () => {
        mocks.safe.mockResolvedValue([
            null,
            {
                needsSetup: true,
                state: 'not_started',
                strategy: null,
                currentStep: 'choose_strategy',
                progressPercent: 0,
                steps: [
                    {
                        id: 'choose_strategy',
                        title: 'Choose bootstrap strategy',
                        status: 'pending',
                    },
                ],
                completedAt: null,
            },
            true,
        ])

        render(<SetupPageLoose params={{}} searchParams={{}} />)

        await waitFor(() => {
            expect(screen.getByText('Setup Wizard')).toBeInTheDocument()
        })
    })

    it('shows error screen on failure', async () => {
        mocks.safe.mockResolvedValue([
            { code: 'INTERNAL_SERVER_ERROR', message: 'Connection failed' },
            undefined,
            true,
        ])

        render(<SetupPageLoose params={{}} searchParams={{}} />)

        await waitFor(() => {
            expect(screen.getByText('Connection failed')).toBeInTheDocument()
        })
    })
})
