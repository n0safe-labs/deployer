import type { Page } from '@playwright/test'

/**
 * The BFF boundary for the dashboard e2e suite.
 *
 * The console calls its own origin under `/api` (Next rewrites that to the BFF). Every
 * request here is answered before it leaves the browser, so the suite needs no API,
 * database or identity provider. The payloads mirror the screen-shaped contracts in
 * `@deployer/bff-contracts`; only the fields these screens render are populated.
 */

const AT = '2026-01-01T00:00:00.000Z'

const USER = {
    id: 'user-e2e',
    email: 'ops@example.test',
    name: 'Ops',
    emailVerified: true,
    image: null,
    createdAt: AT,
    updatedAt: AT,
}

const SESSION = {
    session: {
        id: 'session-e2e',
        token: 'token-e2e',
        userId: USER.id,
        expiresAt: '2099-01-01T00:00:00.000Z',
        createdAt: AT,
        updatedAt: AT,
        ipAddress: '127.0.0.1',
        userAgent: 'playwright',
    },
    user: USER,
}

const PROJECT = {
    id: 'project-e2e',
    name: 'Platform',
    description: 'Core platform services',
    baseDomain: 'deployer.test',
    archived: false,
    ownerId: USER.id,
    services: 1,
    environments: 1,
    members: 1,
    latestRelease: {
        id: 'release-e2e',
        status: 'success',
        createdAt: AT,
    },
    createdAt: AT,
    updatedAt: AT,
}

const SERVICE = {
    id: 'service-e2e',
    name: 'api-gateway',
    description: 'Public API',
    type: 'application',
    providerId: 'provider-e2e',
    port: 3000,
    active: true,
    updatedAt: AT,
    latestRelease: {
        id: 'release-e2e',
        status: 'success',
        createdAt: AT,
    },
}

const RELEASE = {
    id: 'release-e2e',
    name: 'api-gateway-1',
    serviceId: SERVICE.id,
    serviceName: SERVICE.name,
    projectId: PROJECT.id,
    projectName: PROJECT.name,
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
    triggeredBy: USER.id,
    createdAt: AT,
    finishedAt: '2026-01-01T00:00:42.000Z',
    durationMs: 42_000,
    progressPercent: 100,
    summary: null,
    inFlight: false,
    canCancel: false,
    canRetry: true,
}

const PROJECT_DETAIL = {
    project: PROJECT,
    viewerId: USER.id,
    viewerIsOwner: true,
    services: [SERVICE],
    environments: [
        {
            id: 'environment-e2e',
            name: 'Production',
            slug: 'production',
            kind: 'stable',
            description: null,
            active: true,
            requireApproval: false,
            status: 'active',
        },
    ],
    domains: [],
    notChecked: [],
    generatedAt: AT,
}

const SERVICE_DETAIL = {
    project: { id: PROJECT.id, name: PROJECT.name },
    service: {
        id: SERVICE.id,
        name: SERVICE.name,
        description: SERVICE.description,
        type: SERVICE.type,
        providerId: SERVICE.providerId,
        builderId: 'builder-e2e',
        port: SERVICE.port,
        active: SERVICE.active,
        healthCheckPath: null,
        sourceUrl: 'https://github.com/acme/api-gateway',
        branch: 'main',
        image: null,
    },
    domains: [],
    notChecked: [],
}

const CATALOG = {
    items: [
        {
            id: SERVICE.id,
            owner: null,
            health: null,
            healthChecked: false,
            dependencies: null,
        },
    ],
    total: 1,
    notChecked: [],
}

export interface DashboardApi {
    /** Flip the session without going through the form (the fixture for signed-in tests). */
    authenticate(): void
    /** Request log, `"GET /api/projects"`, useful when a test needs to prove a read happened. */
    readonly requests: string[]
    dispose(): Promise<void>
}

interface ApiState {
    signedIn: boolean
}

function json(body: unknown, status = 200) {
    return {
        status,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    }
}

/**
 * Install the stub before the first navigation. Playwright routes are matched newest
 * first, so one handler for `**\/api/**` is enough; the path inside decides the answer.
 */
export async function installDashboardApi(
    page: Page,
    options: { signedIn?: boolean } = {}
): Promise<DashboardApi> {
    const state: ApiState = { signedIn: options.signedIn ?? false }
    const requests: string[] = []

    await page.route('**/api/**', async (route) => {
        const request = route.request()
        const url = new URL(request.url())
        const method = request.method()
        requests.push(`${method} ${url.pathname}`)
        const path = url.pathname

        // Better Auth: the browser base is `<origin>/api`, so its own `/api/auth`
        // base path reaches Next as `/api/api/auth/...`.
        if (path === '/api/api/auth/get-session') {
            return route.fulfill(json(state.signedIn ? SESSION : null))
        }
        if (path === '/api/api/auth/sign-in/email' && method === 'POST') {
            state.signedIn = true
            return route.fulfill(json({ token: 'token-e2e', user: USER }))
        }
        if (path === '/api/api/auth/sign-out') {
            state.signedIn = false
            return route.fulfill(json({ success: true }))
        }

        // Screen reads used by services → releases.
        if (path === '/api/projects' && method === 'GET') {
            return route.fulfill(json({ items: [PROJECT], total: 1 }))
        }
        if (path === `/api/projects/${PROJECT.id}`) {
            return route.fulfill(json(PROJECT_DETAIL))
        }
        if (path === '/api/services/catalog') {
            return route.fulfill(json(CATALOG))
        }
        if (path === `/api/services/${SERVICE.id}`) {
            return route.fulfill(json(SERVICE_DETAIL))
        }
        if (path === '/api/releases' && method === 'GET') {
            return route.fulfill(
                json({
                    items: [RELEASE],
                    total: 1,
                    service: null,
                    notChecked: [],
                    generatedAt: AT,
                })
            )
        }
        if (path === '/api/releases/approvals') {
            return route.fulfill(json({ items: [], notChecked: [] }))
        }
        if (path === '/api/releases/queue-snapshot') {
            return route.fulfill(
                json({
                    jobs: [],
                    retryPolicies: [],
                    gaps: [],
                    denied: [],
                    notChecked: [],
                    generatedAt: AT,
                })
            )
        }
        if (path === `/api/releases/${RELEASE.id}`) {
            return route.fulfill(json(RELEASE))
        }
        if (path === '/api/inbox' || path === '/api/inbox/list') {
            return route.fulfill(
                json({ items: [], total: 0, notChecked: [], generatedAt: AT })
            )
        }

        return route.fulfill(
            json(
                {
                    code: 'NOT_FOUND',
                    status: 404,
                    message: `dashboard e2e stub has no answer for ${method} ${path}`,
                },
                404
            )
        )
    })

    return {
        authenticate() {
            state.signedIn = true
        },
        requests,
        async dispose() {
            await page.unroute('**/api/**')
        },
    }
}
