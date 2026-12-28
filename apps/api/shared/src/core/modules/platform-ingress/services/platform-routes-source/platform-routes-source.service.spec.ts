import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { PlatformRoutesInvalid } from '../../platform-ingress.errors'
import {
    PlatformRoutesSource,
    dedupeRoutes,
    deploymentRouteUrl,
    dnsLabel,
    hostnameOf,
    normalizeBasePath,
    routeNameFromHost,
    supervisedRouteSchema,
    type SupervisedRoute,
} from './platform-routes-source.service'

type DeploymentRow = {
    id: string
    serviceId: string
    status: 'success' | 'deploying' | 'failed'
    environment: string
    containerName: string | null
    metadata: Record<string, unknown> | null
    createdAt: Date
}

type ServiceRow = {
    id: string
    port: number | null
    network: Record<string, unknown> | null
}

type MappingRow = {
    id: string
    serviceId: string
    host: string
    normalizedBasePath: string | null
    servicePort: number | null
    serviceVisibility: 'public' | 'private'
    createdAt: Date
}

type PreviewRow = {
    id: string
    deploymentId: string
    fullDomain: string
    subdomain: string
}

type Fixtures = {
    publicAddress?: string | null
    previews?: PreviewRow[]
    deploymentRows?: DeploymentRow[]
    accessRows?: DeploymentRow[]
    mappings?: MappingRow[]
    services?: ServiceRow[]
}

const WEB_ID = '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d'
const API_ID = '0b6a1e9c-7d34-4f52-8c11-2e9d4a6b8c01'
const EMPTY_ID = '11111111-1111-4111-8111-111111111111'
const MISSING_ID = '22222222-2222-4222-8222-222222222222'

const D1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const D2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const D3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const D4 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

const deployment = (
    overrides: Partial<DeploymentRow> = {}
): DeploymentRow => ({
    id: D1,
    serviceId: WEB_ID,
    status: 'success',
    environment: 'production',
    containerName: 'web-abc',
    metadata: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
})

const service = (overrides: Partial<ServiceRow> = {}): ServiceRow => ({
    id: WEB_ID,
    port: 3000,
    network: { visibility: 'private' },
    ...overrides,
})

const mapping = (overrides: Partial<MappingRow> = {}): MappingRow => ({
    id: 'm1',
    serviceId: WEB_ID,
    host: 'app.example.com',
    normalizedBasePath: null,
    servicePort: 3000,
    serviceVisibility: 'public',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
})

/**
 * Fake PeerReads: `call(service, contract, run)` hands `run` a contract-shaped
 * client returning the canned fixtures, and records every operation invoked.
 */
function fakePeer(fixtures: Fixtures = {}) {
    const calls: string[] = []
    const client = {
        nodePublicAddress: () => {
            calls.push('fleet.nodePublicAddress')
            return Effect.succeed({
                publicAddress: fixtures.publicAddress ?? null,
            })
        },
        activePreviews: () => {
            calls.push('fleet.activePreviews')
            return Effect.succeed({ previews: fixtures.previews ?? [] })
        },
        deploymentRouteFacts: () => {
            calls.push('runtime.deploymentRouteFacts')
            return Effect.succeed({ rows: fixtures.deploymentRows ?? [] })
        },
        deploymentAccessRouteFacts: () => {
            calls.push('runtime.deploymentAccessRouteFacts')
            return Effect.succeed({ rows: fixtures.accessRows ?? [] })
        },
        verifiedDomainMappings: () => {
            calls.push('project.verifiedDomainMappings')
            return Effect.succeed({ mappings: fixtures.mappings ?? [] })
        },
        serviceRefs: (input: { ids?: string[]; limit?: number }) => {
            calls.push('project.serviceRefs')
            const ids = new Set(input.ids ?? [])
            return Effect.succeed({
                services: (fixtures.services ?? [])
                    .filter((row) => ids.has(row.id))
                    .slice(0, input.limit ?? 500),
            })
        },
    }
    const peer = {
        call<A, E>(
            _service: string,
            _contract: unknown,
            run: (client: never) => Effect.Effect<A, E, never>
        ): Effect.Effect<A, E, never> {
            return run(client as never)
        },
    }
    return { peer: peer as never, calls }
}

async function listRoutes(fixtures: Fixtures = {}) {
    const { peer, calls } = fakePeer(fixtures)
    const source = new PlatformRoutesSource.live(peer)
    const routes = await Effect.runPromise(source.listSupervisedRoutes())
    return { routes, calls }
}

describe('PlatformRoutesSource', () => {
    it("publishes the node's global hostname or IP as a rule that targets the API", async () => {
        for (const publicAddress of ['deployer.sebille.net', '203.0.113.10']) {
            const { routes } = await listRoutes({ publicAddress })

            expect(routes).toEqual([
                {
                    name: routeNameFromHost(publicAddress),
                    label: null,
                    hosts: [publicAddress],
                    basePath: null,
                    visibility: 'public',
                    source: 'global-hostname',
                    target: { kind: 'api' },
                },
            ])
        }
    })

    it('routes successful deployments to their container or published URL and honours visibility', async () => {
        const { routes } = await listRoutes({
            services: [
                service(),
                service({
                    id: API_ID,
                    port: 8080,
                    network: { visibility: 'public' },
                }),
            ],
            deploymentRows: [
                deployment(),
                deployment({
                    id: D2,
                    serviceId: API_ID,
                    containerName: null,
                    metadata: {
                        routeTarget: {
                            kind: 'url',
                            url: 'https://nomad-apps.example.com',
                        },
                    },
                }),
                deployment({
                    id: D3,
                    environment: 'staging',
                    containerName: 'web-staging',
                    metadata: {
                        routeTarget: {
                            kind: 'url',
                            url: 'http://user:pass@internal:3000',
                        },
                    },
                }),
            ],
        })

        expect(routes).toHaveLength(3)
        expect(routes[0]).toMatchObject({
            name: `deploy-${WEB_ID}-production`,
            label: `${WEB_ID}-production`,
            hosts: [],
            visibility: 'private',
            source: 'deployment',
            target: { kind: 'container', name: 'web-abc', port: 3000 },
        })
        expect(routes[1]).toMatchObject({
            label: `${API_ID}-production`,
            visibility: 'public',
            source: 'deployment',
            target: {
                kind: 'url',
                url: 'https://nomad-apps.example.com',
            },
        })
        expect(routes[2]?.target).toEqual({
            kind: 'container',
            name: 'web-staging',
            port: 3000,
        })
    })

    it('splits canary traffic, routes cutover and sleeping lanes, and skips expired or aborted windows', async () => {
        const until = new Date(Date.now() + 60_000).toISOString()
        const { routes } = await listRoutes({
            services: [service()],
            deploymentRows: [
                deployment({
                    status: 'deploying',
                    environment: 'production',
                    containerName: null,
                    metadata: {
                        canary: {
                            oldContainerName: 'web-old',
                            newContainerName: 'web-new',
                            oldWeight: 90,
                            newWeight: 10,
                            until,
                        },
                    },
                }),
                deployment({
                    id: D2,
                    status: 'deploying',
                    environment: 'staging',
                    containerName: null,
                    metadata: {
                        canary: {
                            oldContainerName: 'web-old',
                            newContainerName: 'web-new',
                            oldWeight: 0,
                            newWeight: 100,
                            step: 3,
                            totalSteps: 4,
                            until,
                        },
                    },
                }),
                deployment({
                    id: D3,
                    environment: 'qa',
                    containerName: 'removed-container',
                    metadata: {
                        previewSleep: {
                            at: new Date().toISOString(),
                            image: 'app:latest',
                            containerName: 'removed-container',
                            port: null,
                        },
                    },
                }),
                deployment({
                    id: D4,
                    status: 'deploying',
                    environment: 'expired',
                    containerName: null,
                    metadata: {
                        canary: {
                            oldContainerName: 'old',
                            newContainerName: 'new',
                            oldWeight: 90,
                            newWeight: 10,
                            until: new Date(
                                Date.now() - 60_000
                            ).toISOString(),
                        },
                    },
                }),
                deployment({
                    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                    status: 'deploying',
                    environment: 'aborted',
                    containerName: null,
                    metadata: {
                        canary: {
                            oldContainerName: 'old',
                            newContainerName: 'new',
                            oldWeight: 90,
                            newWeight: 10,
                            state: 'aborted',
                            until,
                        },
                    },
                }),
            ],
        })

        expect(routes).toHaveLength(3)
        expect(routes[0]?.target).toEqual({
            kind: 'weighted',
            servers: [
                { name: 'web-old', port: 3000, weight: 90 },
                { name: 'web-new', port: 3000, weight: 10 },
            ],
        })
        expect(routes[1]?.target).toEqual({
            kind: 'container',
            name: 'web-new',
            port: 3000,
        })
        expect(routes[2]).toMatchObject({
            label: `${WEB_ID}-qa`,
            source: 'deployment',
            target: { kind: 'container', name: 'bff', port: 3007 },
        })
    })

    it('routes recent deployment access lanes privately to container, URL or wake gateway', async () => {
        const { routes } = await listRoutes({
            services: [service()],
            accessRows: [
                deployment({ id: D1 }),
                deployment({
                    id: D2,
                    containerName: null,
                    metadata: {
                        routeTarget: {
                            kind: 'url',
                            url: 'https://nomad-apps.example.com',
                        },
                    },
                }),
                deployment({
                    id: D3,
                    containerName: 'removed',
                    metadata: { previewSleep: { at: '2026-01-01' } },
                }),
            ],
        })

        expect(routes).toHaveLength(3)
        expect(routes[0]).toMatchObject({
            name: routeNameFromHost(`d-${D1}`),
            label: `d-${D1}`,
            hosts: [],
            visibility: 'private',
            source: 'deployment',
            target: { kind: 'container', name: 'web-abc', port: 3000 },
        })
        expect(routes[1]?.target).toEqual({
            kind: 'url',
            url: 'https://nomad-apps.example.com',
        })
        expect(routes[2]?.target).toEqual({
            kind: 'container',
            name: 'bff',
            port: 3007,
        })
    })

    it('routes verified custom domains from the newest successful deployment with host, basePath, visibility and port', async () => {
        const { routes } = await listRoutes({
            services: [service()],
            deploymentRows: [
                deployment({
                    serviceId: WEB_ID,
                    status: 'failed',
                    containerName: 'failed-row',
                    createdAt: new Date('2026-01-03T00:00:00Z'),
                }),
                deployment({
                    serviceId: WEB_ID,
                    containerName: 'web-new',
                    createdAt: new Date('2026-01-02T00:00:00Z'),
                }),
                deployment({
                    serviceId: WEB_ID,
                    containerName: 'web-old',
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                }),
                deployment({
                    serviceId: API_ID,
                    containerName: null,
                    metadata: {
                        routeTarget: {
                            kind: 'url',
                            url: 'https://nomad-apps.example.com',
                        },
                    },
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                }),
                deployment({
                    serviceId: EMPTY_ID,
                    containerName: null,
                    createdAt: new Date('2026-01-02T00:00:00Z'),
                }),
                deployment({
                    serviceId: EMPTY_ID,
                    containerName: 'old-container',
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                }),
            ],
            mappings: [
                mapping({
                    id: 'm1',
                    serviceId: WEB_ID,
                    host: 'app.example.com',
                    normalizedBasePath: '/api',
                    servicePort: 8080,
                    serviceVisibility: 'private',
                    createdAt: new Date('2026-02-01T00:00:00Z'),
                }),
                mapping({
                    id: 'm2',
                    serviceId: API_ID,
                    host: 'example.org',
                    normalizedBasePath: null,
                    servicePort: 3000,
                    serviceVisibility: 'public',
                    createdAt: new Date('2026-02-01T00:00:00Z'),
                }),
                mapping({
                    id: 'm3',
                    serviceId: EMPTY_ID,
                    host: 'old.example.com',
                    servicePort: 3000,
                    serviceVisibility: 'public',
                }),
            ],
        })

        const customDomain = routes.filter(
            (route) => route.source === 'custom-domain'
        )
        expect(customDomain).toHaveLength(2)
        expect(customDomain[0]).toMatchObject({
            name: 'deploy-app-example-com-api',
            hosts: ['app.example.com'],
            basePath: '/api',
            visibility: 'private',
            source: 'custom-domain',
            target: { kind: 'container', name: 'web-new', port: 8080 },
        })
        expect(customDomain[1]).toMatchObject({
            hosts: ['example.org'],
            basePath: null,
            visibility: 'public',
            source: 'custom-domain',
            target: {
                kind: 'url',
                url: 'https://nomad-apps.example.com',
            },
        })
    })

    it('routes active previews using deployment facts and service refs, skipping failed or serviceless previews', async () => {
        const { routes } = await listRoutes({
            services: [
                service({ port: 3001, network: null }),
                service({ id: API_ID, port: 3002, network: null }),
            ],
            deploymentRows: [
                deployment({
                    id: D1,
                    containerName: 'myapp-pr-123',
                }),
                deployment({
                    id: D2,
                    status: 'failed',
                    containerName: 'failed-preview',
                }),
                deployment({
                    id: D3,
                    containerName: 'removed-preview',
                    metadata: { previewSleep: { at: '2026-01-01' } },
                }),
                deployment({
                    id: D4,
                    serviceId: MISSING_ID,
                    containerName: 'orphan-preview',
                }),
            ],
            previews: [
                {
                    id: 'a1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D1,
                    subdomain: 'myapp-pr-123',
                    fullDomain: 'myapp-pr-123.preview.example.com',
                },
                {
                    id: 'b1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D2,
                    subdomain: 'myapp-pr-failed',
                    fullDomain: 'myapp-pr-failed.preview.example.com',
                },
                {
                    id: 'c1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D3,
                    subdomain: 'myapp-pr-sleeping',
                    fullDomain:
                        'https://myapp-pr-sleeping.preview.example.com/path',
                },
                {
                    id: 'd1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D4,
                    subdomain: 'myapp-pr-orphan',
                    fullDomain: 'myapp-pr-orphan.preview.example.com',
                },
            ],
        })

        const previews = routes.filter((route) => route.source === 'preview')
        expect(previews).toHaveLength(2)
        expect(previews[0]).toMatchObject({
            label: 'myapp-pr-123',
            hosts: ['myapp-pr-123.preview.example.com'],
            visibility: 'public',
            source: 'preview',
            target: { kind: 'container', name: 'myapp-pr-123', port: 3001 },
        })
        expect(previews[1]).toMatchObject({
            label: 'myapp-pr-sleeping',
            hosts: ['myapp-pr-sleeping.preview.example.com'],
            source: 'preview',
            target: { kind: 'container', name: 'bff', port: 3007 },
        })
    })

    it('orders global, deployment, access, custom-domain and preview routes and dedupes hosts and labels by precedence', async () => {
        const { routes } = await listRoutes({
            publicAddress: 'shared.example.com',
            services: [service({ network: null })],
            deploymentRows: [
                deployment({
                    id: D1,
                    containerName: 'web-new',
                    createdAt: new Date('2026-01-02T00:00:00Z'),
                }),
                deployment({
                    id: D2,
                    containerName: 'web-old',
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                }),
            ],
            accessRows: [deployment({ id: D1, containerName: 'web-new' })],
            mappings: [
                mapping({
                    id: 'duplicate-host',
                    host: 'shared.example.com',
                }),
                mapping({
                    id: 'unique-host',
                    host: 'app.example.com',
                }),
            ],
            previews: [
                {
                    id: 'a1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D1,
                    subdomain: 'preview-x',
                    fullDomain: 'preview-x.example.com',
                },
            ],
        })

        expect(routes.map((route) => route.source)).toEqual([
            'global-hostname',
            'deployment',
            'deployment',
            'custom-domain',
            'preview',
        ])
        expect(routes[1]?.label).toBe(`${WEB_ID}-production`)
        expect(routes[1]?.target).toEqual({
            kind: 'container',
            name: 'web-new',
            port: 3000,
        })
        expect(routes[3]?.hosts).toEqual(['app.example.com'])
        expect(routes.some((route) => route.hosts.includes('shared.example.com'))).toBe(
            true
        )
        expect(routes.filter((route) => route.hosts.includes('shared.example.com'))).toHaveLength(1)
    })

    it('rejects derived routes that fail supervised-route validation', async () => {
        const { peer } = fakePeer({
            services: [service()],
            deploymentRows: [deployment()],
            mappings: [
                mapping({
                    normalizedBasePath: `/${'a'.repeat(300)}`,
                }),
            ],
        })
        const source = new PlatformRoutesSource.live(peer)

        await expect(
            Effect.runPromise(source.listSupervisedRoutes())
        ).rejects.toBeInstanceOf(PlatformRoutesInvalid)
    })

    it('returns no routes for empty peer results or missing service refs', async () => {
        const empty = await listRoutes()
        expect(empty.routes).toEqual([])

        const missing = await listRoutes({
            publicAddress: null,
            deploymentRows: [deployment({ serviceId: MISSING_ID })],
            accessRows: [deployment({ serviceId: MISSING_ID })],
            mappings: [mapping({ serviceId: EMPTY_ID })],
            previews: [
                {
                    id: 'a1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                    deploymentId: D1,
                    subdomain: 'myapp-pr-123',
                    fullDomain: 'myapp-pr-123.preview.example.com',
                },
            ],
        })
        expect(missing.routes).toEqual([])
        expect(missing.calls).toContain('project.serviceRefs')
    })
})

describe('dedupeRoutes', () => {
    const route = (
        name: string,
        label: string | null,
        hosts: string[]
    ): SupervisedRoute => ({
        name,
        label,
        hosts,
        basePath: null,
        visibility: 'public',
        source: 'deployment',
        target: { kind: 'container', name, port: 80 },
    })

    it('never lets an older deployment take a label back from the newer one', () => {
        const newer = route('deploy-web-shop', 'web-shop', [])
        const older = route('deploy-web-shop-old', 'web-shop', [
            'legacy.example.com',
        ])
        expect(dedupeRoutes([newer, older])).toEqual([
            newer,
            { ...older, label: null },
        ])
    })

    it('drops a route left with nothing to claim', () => {
        const first = route('a', 'x', ['h.example.com'])
        expect(
            dedupeRoutes([first, route('b', 'x', ['h.example.com'])])
        ).toEqual([first])
    })
})

describe('route helpers', () => {
    it('builds DNS labels that every lane domain accepts', () => {
        expect(dnsLabel('Web', 'My App')).toBe('web-my-app')
        expect(dnsLabel('--')).toBe('app')
        expect(dnsLabel('a'.repeat(80)).length).toBeLessThanOrEqual(63)
    })

    it('slugs hostnames into stable router keys without collisions with platform routers', () => {
        expect(routeNameFromHost('deployer.sebille.net')).toBe(
            'deploy-deployer-sebille-net'
        )
        expect(routeNameFromHost('App.Example.COM')).toBe(
            'deploy-app-example-com'
        )
        expect(routeNameFromHost('*.example.com')).toBe(
            'deploy-wildcard-example-com'
        )
    })

    it('normalizes a mapping base path into a Traefik-safe prefix', () => {
        expect(normalizeBasePath('/api/')).toBe('/api')
        expect(normalizeBasePath('api')).toBe('/api')
        expect(normalizeBasePath('/')).toBeNull()
        expect(normalizeBasePath('')).toBeNull()
        expect(normalizeBasePath(null)).toBeNull()
        // A path that would break out of PathPrefix() is dropped, never interpolated.
        expect(normalizeBasePath('/api`) || true')).toBeNull()
    })

    it('extracts the hostname from origins or bare hosts', () => {
        expect(hostnameOf('deployer.sebille.net')).toBe('deployer.sebille.net')
        expect(hostnameOf('https://app.example.com/path')).toBe(
            'app.example.com'
        )
        expect(hostnameOf('  ')).toBeNull()
    })

    it('reads only a valid http(s) URL from deployment metadata', () => {
        expect(
            deploymentRouteUrl({
                routeTarget: {
                    kind: 'url',
                    url: ' https://apps.example.com ',
                },
            })
        ).toBe('https://apps.example.com')
        expect(deploymentRouteUrl({ routeUrl: 'http://10.0.0.4:8080' })).toBe(
            'http://10.0.0.4:8080'
        )
        expect(
            deploymentRouteUrl({
                routeTarget: { kind: 'url', url: 'ftp://example.com' },
            })
        ).toBeNull()
        expect(
            deploymentRouteUrl({
                routeTarget: {
                    kind: 'url',
                    url: 'https://user:pass@example.com',
                },
            })
        ).toBeNull()
        expect(deploymentRouteUrl(null)).toBeNull()
    })

    it('rejects an invalid URL target at the supervised-route schema', () => {
        const route = {
            name: 'deploy-bad',
            label: 'bad',
            hosts: [],
            basePath: null,
            visibility: 'private' as const,
            source: 'deployment' as const,
            target: { kind: 'url' as const, url: 'http://user:pass@x' },
        }
        expect(supervisedRouteSchema.safeParse(route).success).toBe(false)
        expect(
            supervisedRouteSchema.safeParse({
                ...route,
                target: { kind: 'url', url: 'http://web:3000' },
            }).success
        ).toBe(true)
    })
})
