import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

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

import type { GlobalDatabase } from '../../../database/global/global-database/global-database.service'

/**
 * Fake drizzle client: every `select()` returns a thenable query chain that
 * resolves to the NEXT queued fixture group (the service calls six queries
 * sequentially: node_network_config, deployments, deployment access,
 * service-domain mappings, previews, status-page custom-domain routes).
 */
function fakeDb(
    groups: readonly (readonly Record<string, unknown>[])[]
): GlobalDatabase {
    const queue = [...groups.map((g) => [...g])]
    const chain = (rows: Record<string, unknown>[]): unknown => ({
        from: () => chain(rows),
        innerJoin: () => chain(rows),
        where: () => chain(rows),
        orderBy: () => chain(rows),
        limit: () => chain(rows),
        then: (onFulfilled: (value: Record<string, unknown>[]) => unknown) =>
            Promise.resolve(rows).then(onFulfilled),
    })
    return {
        select: () => chain(queue.shift() ?? []),
    } as unknown as GlobalDatabase
}

describe('PlatformRoutesSource', () => {
    it("publishes the node's global hostname as a rule that targets the API", async () => {
        const db = fakeDb([
            [
                {
                    publicAddress: 'deployer.sebille.net',
                    addressKind: 'hostname',
                    // A per-node tunnel hostname is NO LONGER read: the tunnel
                    // belongs to the stack and routes through one wildcard rule
                    // (see Network → Ingress & edge), so a node publishes only its address.
                    tunnelHostname: 'tunnel.sebille.net',
                },
            ],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        const global = routes[0]
        expect(global).toMatchObject({
            name: 'deploy-deployer-sebille-net',
            hosts: ['deployer.sebille.net'],
            source: 'global-hostname',
            target: { kind: 'api' },
        })
    })

    it('routes a public IP address to the API via Traefik (Host(<ip>) → api)', async () => {
        const db = fakeDb([
            [
                {
                    publicAddress: '203.0.113.10',
                    addressKind: 'ip',
                    tunnelHostname: '',
                },
            ],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            hosts: ['203.0.113.10'],
            source: 'global-hostname',
            target: { kind: 'api' },
        })
    })

    it('routes successful deployments to their container:port, labelled with the service id', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: 'myapp-web-abc',
                        domainUrl: 'https://app.example.com',
                        status: 'success',
                        environment: 'production',
                        createdAt: new Date(),
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        customDomains: ['alt.example.com'],
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            label: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d-production',
            hosts: [],
            visibility: 'private',
            source: 'deployment',
            target: { kind: 'container', name: 'myapp-web-abc', port: 3000 },
        })
    })

    it('routes a Kubernetes/Nomad deployment to the URL it published, with no container', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: null,
                        status: 'success',
                        environment: 'production',
                        createdAt: new Date(),
                        metadata: {
                            routeTarget: {
                                kind: 'url',
                                url: 'http://web.deployer.svc.cluster.local:3000',
                            },
                        },
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            label: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d-production',
            source: 'deployment',
            target: {
                kind: 'url',
                url: 'http://web.deployer.svc.cluster.local:3000',
            },
        })
    })

    it('ignores an invalid route URL and falls back to the container target', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: 'myapp-web-abc',
                        status: 'success',
                        environment: 'production',
                        createdAt: new Date(),
                        metadata: {
                            routeTarget: {
                                kind: 'url',
                                url: 'http://user:pass@internal:3000',
                            },
                        },
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )

        expect(routes[0]?.target).toEqual({
            kind: 'container',
            name: 'myapp-web-abc',
            port: 3000,
        })
    })

    it('routes a verified custom domain to the published URL', async () => {
        const db = fakeDb([
            [],
            [],
            [],
            [
                {
                    mapping: {
                        id: 'm-url',
                        subdomain: 'app',
                        basePath: null,
                        isPrimary: true,
                    },
                    domain: { domain: 'example.com' },
                    service: {
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'public' },
                    },
                    deployment: {
                        containerName: null,
                        metadata: {
                            routeTarget: {
                                kind: 'url',
                                url: 'https://nomad-apps.example.com',
                            },
                        },
                        createdAt: new Date(),
                    },
                },
            ],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )

        expect(routes[0]).toMatchObject({
            hosts: ['app.example.com'],
            source: 'custom-domain',
            target: {
                kind: 'url',
                url: 'https://nomad-apps.example.com',
            },
        })
    })

    it('routes a sleeping service lane to the wake page, never to removed containers', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: 'myapp-web-abc',
                        status: 'success',
                        environment: 'production',
                        createdAt: new Date(),
                        metadata: {
                            previewSleep: {
                                at: new Date().toISOString(),
                                image: 'app:latest',
                                containerName: 'myapp-web-abc',
                                port: null,
                            },
                        },
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            label: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d-production',
            source: 'deployment',
            target: {
                kind: 'container',
                name: 'bff',
                port: 3007,
            },
        })
    })

    it('splits traffic while a canary window is live', async () => {
        const until = new Date(Date.now() + 60_000).toISOString()
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: null,
                        status: 'deploying',
                        environment: 'production',
                        createdAt: new Date(),
                        metadata: {
                            canary: {
                                oldContainerName: 'myapp-web-old',
                                newContainerName: 'myapp-web-new',
                                oldWeight: 90,
                                newWeight: 10,
                                until,
                            },
                        },
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
                {
                    deployment: {
                        containerName: 'myapp-web-old',
                        status: 'success',
                        environment: 'production',
                        createdAt: new Date(Date.now() - 60_000),
                        metadata: null,
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(1)
        expect(routes[0]?.target).toEqual({
            kind: 'weighted',
            servers: [
                { name: 'myapp-web-old', port: 3000, weight: 90 },
                { name: 'myapp-web-new', port: 3000, weight: 10 },
            ],
        })
    })

    it('routes the 100% canary step straight at the new container', async () => {
        const until = new Date(Date.now() + 60_000).toISOString()
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: null,
                        status: 'deploying',
                        environment: 'production',
                        createdAt: new Date(),
                        metadata: {
                            canary: {
                                oldContainerName: 'myapp-web-old',
                                newContainerName: 'myapp-web-new',
                                oldWeight: 0,
                                newWeight: 100,
                                step: 3,
                                totalSteps: 4,
                                until,
                            },
                        },
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'private' },
                    },
                },
            ],
            [],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(1)
        expect(routes[0]?.target).toEqual({
            kind: 'container',
            name: 'myapp-web-new',
            port: 3000,
        })
    })

    it('ignores an expired canary window', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: null,
                        status: 'deploying',
                        environment: 'production',
                        createdAt: new Date(),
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
                    },
                    service: {
                        id: '5f1b7f4e-2a6f-4b0e-9a2e-7c1d0a3b5c6d',
                        name: 'web',
                        port: 3000,
                        network: null,
                    },
                },
            ],
            [],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(0)
    })

    it('routes a deployment with NO domain on the generated lanes (label only, public by default)', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: 'api-1',
                        domainUrl: null,
                        environment: 'production',
                    },
                    service: {
                        id: '0b6a1e9c-7d34-4f52-8c11-2e9d4a6b8c01',
                        name: 'api',
                        port: 8080,
                        customDomains: [],
                        network: null,
                    },
                },
            ],
            [],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes[0]).toMatchObject({
            label: '0b6a1e9c-7d34-4f52-8c11-2e9d4a6b8c01-production',
            hosts: [],
            visibility: 'public',
        })
    })

    it('derives hosts from verified service-domain mappings, with basePath and no redeploy', async () => {
        const db = fakeDb([
            [],
            [],
            [],
            [
                {
                    mapping: {
                        id: 'm1',
                        subdomain: 'app',
                        basePath: '/api/',
                        isPrimary: true,
                    },
                    domain: { domain: 'example.com' },
                    service: {
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'public' },
                    },
                    deployment: {
                        containerName: 'web-abc',
                        createdAt: new Date(),
                    },
                },
                {
                    mapping: {
                        id: 'm2',
                        subdomain: null,
                        basePath: null,
                        isPrimary: false,
                    },
                    domain: { domain: 'example.org' },
                    service: {
                        name: 'web',
                        port: 3000,
                        network: { visibility: 'public' },
                    },
                    deployment: {
                        containerName: 'web-abc',
                        createdAt: new Date(),
                    },
                },
                // A rollback row with no container is skipped, never routed to a name that does not exist.
                {
                    mapping: {
                        id: 'm3',
                        subdomain: 'old',
                        basePath: null,
                        isPrimary: false,
                    },
                    domain: { domain: 'example.com' },
                    service: { name: 'web', port: 3000, network: null },
                    deployment: { containerName: null, createdAt: new Date() },
                },
            ],
            [],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(2)
        expect(routes[0]).toMatchObject({
            hosts: ['app.example.com'],
            basePath: '/api',
            source: 'custom-domain',
            target: { kind: 'container', name: 'web-abc', port: 3000 },
        })
        expect(routes[1]).toMatchObject({
            hosts: ['example.org'],
            basePath: null,
            source: 'custom-domain',
        })
    })

    it('routes active previews to their preview deployment container', async () => {
        const db = fakeDb([
            [],
            [],
            [],
            [],
            [
                {
                    preview: {
                        id: 'a1d2c3b4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
                        subdomain: 'myapp-pr-123',
                        fullDomain: 'myapp-pr-123.preview.example.com',
                    },
                    deployment: { containerName: 'myapp-pr-123' },
                    service: { port: 3001, network: null },
                },
            ],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())

        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            label: 'myapp-pr-123',
            hosts: ['myapp-pr-123.preview.example.com'],
            source: 'preview',
            target: { kind: 'container', name: 'myapp-pr-123', port: 3001 },
        })
    })

    it('routes a published status-page custom domain with its TLS lane binding', async () => {
        const binding = {
            domainId: 'domain-1',
            organizationId: 'org-a',
            hostname: 'status.example.test',
            routeName: 'status-status-example-test',
            provider: 'platform-routes',
            routeRef: 'status-status-example-test',
            targetKind: 'container',
            targetName: 'deployer-managed-web',
            targetPort: 3000,
            targetUrl: null,
            tlsLane: 'public-tls',
            tlsMode: 'acme',
            status: 'published',
        }
        const domain = {
            id: 'domain-1',
            organizationId: 'org-a',
            statusPageId: 'page-1',
            hostname: 'status.example.test',
            verificationStatus: 'verified',
            isActive: true,
            createdAt: new Date(),
        }
        const page = {
            id: 'page-1',
            organizationId: 'org-a',
            slug: 'acme-status',
            isEnabled: true,
        }
        const db = fakeDb([[], [], [], [], [], [{ domain, page, binding }]])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            name: 'status-status-example-test',
            label: null,
            hosts: ['status.example.test'],
            source: 'status-page',
            visibility: 'public',
            tls: { lane: 'public-tls', mode: 'acme' },
            target: {
                kind: 'container',
                name: 'deployer-managed-web',
                port: 3000,
            },
        })
    })

    it('drops status-page routes for unverified, inactive, unpublished or refused domains', async () => {
        const binding = (overrides: Record<string, unknown> = {}) => ({
            domainId: 'domain-x',
            organizationId: 'org-a',
            hostname: 'status.example.test',
            routeName: 'status-status-example-test',
            provider: 'platform-routes',
            routeRef: 'status-status-example-test',
            targetKind: 'url',
            targetName: null,
            targetPort: null,
            targetUrl: 'https://pages.example.test',
            tlsLane: 'public',
            tlsMode: 'edge',
            status: 'published',
            ...overrides,
        })
        const domain = (overrides: Record<string, unknown> = {}) => ({
            id: 'domain-x',
            organizationId: 'org-a',
            statusPageId: 'page-x',
            hostname: 'status.example.test',
            verificationStatus: 'verified',
            isActive: true,
            createdAt: new Date(),
            ...overrides,
        })
        const page = (overrides: Record<string, unknown> = {}) => ({
            id: 'page-x',
            organizationId: 'org-a',
            slug: 'acme-status',
            isEnabled: true,
            ...overrides,
        })
        const db = fakeDb([
            [],
            [],
            [],
            [],
            [],
            [
                {
                    domain: domain({ verificationStatus: 'pending' }),
                    page: page(),
                    binding: binding(),
                },
                {
                    domain: domain({
                        id: 'domain-y',
                        hostname: 'inactive.example.test',
                    }),
                    page: page(),
                    binding: binding({
                        domainId: 'domain-y',
                        hostname: 'inactive.example.test',
                        status: 'withdrawn',
                    }),
                },
                {
                    domain: domain({
                        id: 'domain-z',
                        hostname: 'paused.example.test',
                    }),
                    page: page({ isEnabled: false }),
                    binding: binding({
                        domainId: 'domain-z',
                        hostname: 'paused.example.test',
                    }),
                },
                {
                    domain: domain({
                        id: 'domain-off',
                        hostname: 'off.example.test',
                        isActive: false,
                    }),
                    page: page(),
                    binding: binding({
                        domainId: 'domain-off',
                        hostname: 'off.example.test',
                    }),
                },
                {
                    domain: domain({
                        id: 'domain-refused',
                        hostname: 'refused.example.test',
                    }),
                    page: page(),
                    binding: binding({
                        domainId: 'domain-refused',
                        hostname: 'refused.example.test',
                        status: 'refused',
                    }),
                },
                {
                    domain: domain({
                        id: 'domain-url',
                        hostname: 'url.example.test',
                    }),
                    page: page(),
                    binding: binding({
                        domainId: 'domain-url',
                        hostname: 'url.example.test',
                    }),
                },
            ],
        ])
        const routes = await Effect.runPromise(
            new PlatformRoutesSource.live({ db }).listSupervisedRoutes()
        )
        expect(routes).toHaveLength(1)
        expect(routes[0]).toMatchObject({
            hosts: ['url.example.test'],
            source: 'status-page',
            tls: { lane: 'public', mode: 'edge' },
            target: { kind: 'url', url: 'https://pages.example.test' },
        })
    })

    it('skips deployments without a container or port (no phantom routes)', async () => {
        const db = fakeDb([
            [],
            [
                {
                    deployment: {
                        containerName: null,
                        domainUrl: 'https://x.com',
                    },
                    service: { name: 'a', port: 3000, customDomains: [] },
                    project: { name: 'p' },
                },
                {
                    deployment: {
                        containerName: 'has-container',
                        domainUrl: 'https://y.com',
                    },
                    service: { name: 'b', port: null, customDomains: [] },
                    project: { name: 'p' },
                },
            ],
            [],
            [],
        ])
        const source = new PlatformRoutesSource.live({ db })

        const routes = await Effect.runPromise(source.listSupervisedRoutes())
        expect(routes).toEqual([])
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
