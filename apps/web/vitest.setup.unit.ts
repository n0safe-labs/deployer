import '@testing-library/jest-dom'
import { beforeEach, vi } from 'vitest'
import React from 'react'

// Setup for Next.js components testing
beforeEach(() => {
    // Clear all mocks before each test
    vi.clearAllMocks()
})

// Mock Next.js router
vi.mock('next/router', () => ({
    useRouter() {
        return {
            route: '/',
            pathname: '/',
            query: {},
            asPath: '/',
            push: vi.fn(),
            pop: vi.fn(),
            reload: vi.fn(),
            back: vi.fn(),
            prefetch: vi.fn(),
            beforePopState: vi.fn(),
            events: {
                on: vi.fn(),
                off: vi.fn(),
                emit: vi.fn(),
            },
            isFallback: false,
        }
    },
}))

// Mock Next.js navigation
vi.mock('next/navigation', () => ({
    useRouter() {
        return {
            push: vi.fn(),
            replace: vi.fn(),
            prefetch: vi.fn(),
            back: vi.fn(),
            forward: vi.fn(),
            refresh: vi.fn(),
        }
    },
    useSearchParams() {
        return new URLSearchParams()
    },
    usePathname() {
        return '/'
    },
}))

// Mock Next.js Image component
vi.mock('next/image', () => ({
    default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => {
        return React.createElement('img', props)
    },
}))

// Mock Next.js Link component
vi.mock('next/link', () => ({
    default: ({
        children,
        ...props
    }: { children: React.ReactNode } & Record<string, unknown>) => {
        return React.createElement('a', props, children)
    },
}))

// Mock window.matchMedia
//
// Loaded ONLY by the jsdom `unit` project. The `e2e` project is a separate
// node-environment project with its own `vitest.setup.e2e.ts`, and each setup
// is wired to exactly one project in `vitest.config.mts` — verified by probing
// both files during a `--project unit` and a `--project e2e` run. Nothing in
// this file needs a `typeof window` guard, because `window` always exists in
// this project's environment; browser globals below are safe to touch directly.
if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
            matches: false,
            media: query,
            onchange: null,
            addListener: vi.fn(), // deprecated
            removeListener: vi.fn(), // deprecated
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
        })),
    })
}

// Mock IntersectionObserver (browser-only; absent under the node e2e project).
if (typeof globalThis.IntersectionObserver === 'undefined') {
    globalThis.IntersectionObserver = vi.fn().mockImplementation(() => ({
        observe: vi.fn(),
        unobserve: vi.fn(),
        disconnect: vi.fn(),
    })) as unknown as typeof IntersectionObserver
}

// Mock ResizeObserver
global.ResizeObserver = vi.fn().mockImplementation(() => ({
    observe: vi.fn(),
    unobserve: vi.fn(),
    disconnect: vi.fn(),
}))

// Mock environment variables using vi.stubEnv
vi.stubEnv('NODE_ENV', 'test')
vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:3001')

// Mock the #/env module (generated at runtime)
vi.mock('#/env', () => ({
    envSchema: {
        parse: vi.fn().mockReturnValue({
            NODE_ENV: 'test',
            NEXT_PUBLIC_API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
            API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_DEBUG: { patterns: [], enableAll: false },
        }),
        safeParse: vi.fn().mockReturnValue({
            success: true,
            data: {
                NODE_ENV: 'test',
                NEXT_PUBLIC_API_URL: 'http://localhost:3001',
                NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
                API_URL: 'http://localhost:3001',
                NEXT_PUBLIC_DEBUG: { patterns: [], enableAll: false },
            },
        }),
        shape: {
            NODE_ENV: {
                parse: vi.fn().mockReturnValue('test'),
            },
            NEXT_PUBLIC_API_URL: {
                parse: vi.fn().mockReturnValue('http://localhost:3001'),
            },
            NEXT_PUBLIC_APP_URL: {
                parse: vi.fn().mockReturnValue('http://localhost:3000'),
            },
            API_URL: {
                parse: vi.fn().mockReturnValue('http://localhost:3001'),
            },
            NEXT_PUBLIC_DEBUG: {
                parse: vi
                    .fn()
                    .mockReturnValue({ patterns: [], enableAll: false }),
            },
        },
    },
    validateEnvSafe: vi.fn().mockReturnValue({
        success: true,
        data: {
            NODE_ENV: 'test',
            NEXT_PUBLIC_API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
            API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_DEBUG: { patterns: [], enableAll: false },
        },
    }),
    envIsValid: vi.fn().mockReturnValue(true),
    validateEnv: vi.fn().mockReturnValue({
        NODE_ENV: 'test',
        NEXT_PUBLIC_API_URL: 'http://localhost:3001',
        NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
        API_URL: 'http://localhost:3001',
        NEXT_PUBLIC_DEBUG: { patterns: [], enableAll: false },
    }),
    validateEnvPath: vi.fn().mockImplementation((input, path) => {
        const mockEnv: Record<string, string> = {
            NODE_ENV: 'test',
            NEXT_PUBLIC_API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
            API_URL: 'http://localhost:3001',
            NEXT_PUBLIC_DEBUG: '{ patterns: [], enableAll: false }',
        }
        return mockEnv[path] || input
    }),
}))

// Mock the @/routes module (declarative routes generated at runtime)
vi.mock('@/routes', () => {
    // Create a mock function that behaves like the actual route functions
    const createRouteMock = (defaultPath: string) => {
        const routeFunction = vi
            .fn()
            .mockImplementation((params = {}, search = {}) => {
                // Handle parameters in the path
                let path = defaultPath
                Object.entries(params).forEach(([key, value]) => {
                    path = path.replace(`[${key}]`, String(value))
                })

                // Handle search parameters
                const searchParams = new URLSearchParams()
                Object.entries(search).forEach(([key, value]) => {
                    if (value !== undefined && value !== null) {
                        searchParams.append(key, String(value))
                    }
                })

                const searchString = searchParams.toString()
                return searchString ? `${path}?${searchString}` : path
            })

        // Add Link property for Next.js Link compatibility
        Object.defineProperty(routeFunction, 'Link', {
            value: vi
                .fn()
                .mockImplementation(
                    ({
                        children,
                        ...props
                    }: { children: React.ReactNode } & Record<
                        string,
                        unknown
                    >) => {
                        return React.createElement(
                            'a',
                            { ...props, href: defaultPath },
                            children
                        )
                    }
                ),
            writable: true,
            enumerable: true,
            configurable: true,
        })

        return routeFunction
    }

    return {
        // Route functions that match the actual routes/index.ts exports
        InternalMiddlewareErrorEnv: createRouteMock(
            'InternalMiddlewareErrorEnv'
        ),
        InternalMiddlewareErrorHealthCheck: createRouteMock(
            'InternalMiddlewareErrorHealthCheck'
        ),
        AuthError: createRouteMock('AuthError'),
        AuthMe: createRouteMock('AuthMe'),
        AuthSignin: createRouteMock('AuthSignin'),
        AuthSignup: createRouteMock('AuthSignup'),
        AuthDashboard: createRouteMock('AuthDashboard'),
        AuthDashboardProfile: createRouteMock('AuthDashboardProfile'),
        AuthDashboardOrganizations: createRouteMock(
            'AuthDashboardOrganizations'
        ),
        AuthDashboardOrganizationsNew: createRouteMock(
            'AuthDashboardOrganizationsNew'
        ),
        AuthDashboardOrganizationsOrganizationId: createRouteMock(
            'AuthDashboardOrganizationsOrganizationId'
        ),
        Home: createRouteMock('Home'),
        AuthForgotPassword: createRouteMock('/auth/forgot-password'),
        AuthResetPassword: createRouteMock('/auth/reset-password'),
        AuthDashboardSettingsApprovals: createRouteMock(
            '/dashboard/settings/approvals'
        ),
        AuthDashboardSettingsRoles: createRouteMock(
            '/dashboard/settings/roles'
        ),
        AuthDashboardSettingsAudit: createRouteMock(
            '/dashboard/settings/audit'
        ),
        Invite: createRouteMock('/invite'),

        // API route functions
        getApiServerHealth: vi.fn().mockReturnValue('/api/server/health'),
        getApiServerPing: vi.fn().mockReturnValue('/api/server/ping'),
    }
})

// Mock @/routes/index for specific imports (in case some modules import from index specifically)
vi.mock('@/routes/index', () => {
    // Create a mock function that behaves like the actual route functions
    const createRouteMock = (defaultPath: string) => {
        const routeFunction = vi
            .fn()
            .mockImplementation((params = {}, search = {}) => {
                // Handle parameters in the path
                let path = defaultPath
                Object.entries(params).forEach(([key, value]) => {
                    path = path.replace(`[${key}]`, String(value))
                })

                // Handle search parameters
                const searchParams = new URLSearchParams()
                Object.entries(search).forEach(([key, value]) => {
                    if (value !== undefined && value !== null) {
                        searchParams.append(key, String(value))
                    }
                })

                const searchString = searchParams.toString()
                return searchString ? `${path}?${searchString}` : path
            })

        // Add Link property for Next.js Link compatibility
        Object.defineProperty(routeFunction, 'Link', {
            value: vi
                .fn()
                .mockImplementation(
                    ({
                        children,
                        ...props
                    }: { children: React.ReactNode } & Record<
                        string,
                        unknown
                    >) => {
                        return React.createElement(
                            'a',
                            { ...props, href: defaultPath },
                            children
                        )
                    }
                ),
            writable: true,
            enumerable: true,
            configurable: true,
        })

        return routeFunction
    }

    // Return static pre-defined routes to avoid proxy performance issues
    return {
        // Common routes that are actually used in the codebase (matching @/routes mock)
        InternalMiddlewareErrorEnv: createRouteMock(
            'InternalMiddlewareErrorEnv'
        ),
        InternalMiddlewareErrorHealthCheck: createRouteMock(
            'InternalMiddlewareErrorHealthCheck'
        ),
        AuthError: createRouteMock('AuthError'),
        AuthMe: createRouteMock('AuthMe'),
        AuthSignin: createRouteMock('AuthSignin'),
        AuthSignup: createRouteMock('AuthSignup'),
        AuthDashboard: createRouteMock('AuthDashboard'),
        AuthDashboardProfile: createRouteMock('AuthDashboardProfile'),
        AuthDashboardOrganizations: createRouteMock(
            'AuthDashboardOrganizations'
        ),
        AuthDashboardOrganizationsNew: createRouteMock(
            'AuthDashboardOrganizationsNew'
        ),
        AuthDashboardOrganizationsOrganizationId: createRouteMock(
            'AuthDashboardOrganizationsOrganizationId'
        ),
        Home: createRouteMock('Home'),

        // API route functions
        getApiServerHealth: vi.fn().mockReturnValue('/api/server/health'),
        getApiServerPing: vi.fn().mockReturnValue('/api/server/ping'),
    }
})

// Mock @/routes/hooks for route hooks
//
// `useParams` reads the live URL through next/navigation (the specs override
// that module with `scenario.params`) and validates it with the builder schema,
// exactly like the real hook. A builder without a schema (the mocked `@/routes`
// stand-ins) gets the raw params.
vi.mock('@/routes/hooks', async () => {
    const { useParams: useNextParams } = await import('next/navigation')
    return {
        useSearchParams: vi.fn().mockReturnValue(new URLSearchParams()),
        usePush: vi.fn().mockReturnValue(vi.fn()),
        useParams: vi
            .fn()
            .mockImplementation(
                (builder: {
                    paramsSchema?: { safeParse: (value: unknown) => unknown }
                }) => {
                    const raw =
                        typeof useNextParams === 'function'
                            ? useNextParams()
                            : {}
                    const parsed = builder.paramsSchema?.safeParse(raw)
                    if (
                        typeof parsed === 'object' &&
                        parsed !== null &&
                        'success' in parsed &&
                        parsed.success === true &&
                        'data' in parsed
                    ) {
                        return parsed.data
                    }
                    return raw
                }
            ),
    }
})

// Mock @/lib/debug to prevent timeout issues
vi.mock('@/lib/debug', () => ({
    createDebug: vi.fn().mockReturnValue(vi.fn()),
}))

// Mock @/lib/utils to prevent timeout issues
vi.mock('@/lib/utils', () => ({
    toAbsoluteUrl: vi
        .fn()
        .mockImplementation((path) => `http://localhost:3000${path}`),
    cn: vi.fn().mockImplementation((...args) => args.filter(Boolean).join(' ')),
}))

// Mock middleware utilities to prevent timeout issues
vi.mock('../middlewares/utils/utils', () => ({
    matcherHandler: vi.fn().mockReturnValue({ hit: false }),
}))

vi.mock('../middlewares/utils/static', () => ({
    nextjsRegexpPageOnly: [],
    nextNoApi: [],
    noPublic: [],
}))

// Mock the WithEnv middleware specifically to prevent timeout issues
vi.mock('../middlewares/WithEnv', () => ({
    default: vi.fn().mockReturnValue(vi.fn().mockResolvedValue(undefined)),
}))
