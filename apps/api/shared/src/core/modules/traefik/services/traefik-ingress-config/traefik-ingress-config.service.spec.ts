import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'
import type { DockerEngineShape } from '@deployer/docker'
import { DockerEngine } from '@deployer/docker'

import { EdgeProviderRegistry } from '../../../edge/edge-provider.registry'
import {
    TEST_TUNNEL_ID,
    testEdgeRegistry,
} from '../../../edge/testing/edge-registry.fixture'
import { EnvHostnameService } from '../../../platform-ingress/services/hostname/hostname.service'
import { IngressLanesService } from '../../../platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { PlatformConfigService } from '../../../platform-ingress/services/platform-config.service'
import { PlatformRoutesSource } from '../../../platform-ingress/services/platform-routes-source/platform-routes-source.service'
import { PlatformWebTargetService } from '../../../platform-ingress/services/platform-web-target/platform-web-target.service'
import { TraefikRepository } from '../../repositories/traefik.repository'
import { PublishedIngressStore } from '../published-ingress-store.service'

import { TraefikIngressConfigService } from './traefik-ingress-config.service'

import type { EnvService } from '../../../../../config/env/env.module'
import type { PlatformConfigServiceShape } from '../../../platform-ingress/services/platform-config.service'
import type { SupervisedRoute } from '../../../platform-ingress/services/platform-routes-source/platform-routes-source.service'
import type { TraefikRepositoryShape } from '../../repositories/traefik.repository'
import type { PublishedLaneDocument } from '../published-ingress/published-ingress'
import type { PublishedIngressStoreShape } from '../published-ingress-store.service'

async function makeService(
    options: {
        lanes?: IngressLanes
        routes?: SupervisedRoute[]
        setupFile?: string
        webTarget?: string | null
        published?: readonly PublishedLaneDocument[]
        publishedFailure?: Error
    } = {}
) {
    const dir = await mkdtemp(
        join(process.env.TMPDIR ?? '/tmp', 'ingress-config-')
    )
    if (options.setupFile !== undefined)
        await writeFile(join(dir, 'dynamic-setup.yml'), options.setupFile)
    const values: Record<string, unknown> = {
        DEPLOYER_PREFIX: '',
        API_PORT: 3005,
        DEPLOYER_API_TARGET: 'deployer-api',
        TRAEFIK_CONFIG_BASE_PATH: dir,
    }
    const env = {
        get: vi.fn((key: string) => values[key]),
    } as unknown as EnvService
    const service = provideTo(
        new TraefikIngressConfigService.live(env, new EnvHostnameService(env)),
        (effect) =>
            effect.pipe(
                // `DEPLOYER_API_TARGET` is set, so the self-resolver never inspects a container; the tests
                // touch no Docker API and an empty engine is asserted to the interface.
                Effect.provideService(DockerEngine, {
                    containers: {},
                } as unknown as DockerEngineShape),
                Effect.provideService(IngressLanesService, {
                    getLanes: () =>
                        Effect.succeed(options.lanes ?? defaultIngressLanes()),
                    setLanes: () => Effect.die('unused'),
                }),
                Effect.provideService(PlatformWebTargetService, {
                    resolveWebTarget: () =>
                        Effect.succeed(
                            options.webTarget === undefined
                                ? 'deployer-managed-web'
                                : options.webTarget
                        ),
                }),
                Effect.provideService(PlatformRoutesSource, {
                    listSupervisedRoutes: () =>
                        Effect.succeed(options.routes ?? []),
                }),
                Effect.provideService(TraefikRepository, {
                    getAllServiceConfigs: () => Effect.succeed([]),
                    getServiceTargetsByConfigId: () => Effect.succeed([]),
                } as unknown as TraefikRepositoryShape),
                Effect.provideService(PlatformConfigService, {
                    getManagedWebOrigin: () => Effect.succeed(null),
                    getManagedWebTunnel: () => Effect.succeed(null),
                } as unknown as PlatformConfigServiceShape),
                Effect.provideService(PublishedIngressStore, {
                    listActive: () =>
                        options.publishedFailure === undefined
                            ? Effect.succeed(options.published ?? [])
                            : Effect.fail(options.publishedFailure),
                } as unknown as PublishedIngressStoreShape),
                Effect.provideService(
                    EdgeProviderRegistry,
                    testEdgeRegistry().registry
                )
            ) as Effect.Effect<unknown>
    )
    // The service's Effects, run to Promises: the assertions below read like the calls they check.
    return {
        buildDynamicConfig: () =>
            Effect.runPromise(service.buildDynamicConfig()),
        setupRouteTarget: (apiBackend: string) =>
            Effect.runPromise(service.setupRouteTarget(apiBackend)),
    }
}

function loadBalancerUrl(service: unknown): string | undefined {
    if (typeof service !== 'object' || service === null) return undefined
    const loadBalancer = Reflect.get(service, 'loadBalancer')
    if (typeof loadBalancer !== 'object' || loadBalancer === null)
        return undefined
    const servers = Reflect.get(loadBalancer, 'servers')
    if (!Array.isArray(servers)) return undefined
    const first = servers[0]
    return typeof first === 'object' && first !== null
        ? (Reflect.get(first, 'url') as string | undefined)
        : undefined
}

describe('TraefikIngressConfigService', () => {
    it('publishes the console on the local lane of a fresh install', async () => {
        const { http } = await (await makeService()).buildDynamicConfig()
        expect(http.routers['platform-api-local']?.rule).toBe(
            'Host(`api.deployer.localhost`)'
        )
        expect(http.routers['platform-web-local']?.rule).toBe(
            'Host(`web.deployer.localhost`)'
        )
        expect(http.services['platform-api-svc']).toEqual({
            loadBalancer: { servers: [{ url: 'http://deployer-api:3005' }] },
        })
        expect(
            Object.keys(http.routers).every((name) => name.endsWith('-local'))
        ).toBe(true)
    })

    it("falls back to the API's console when the web app is not running", async () => {
        const { http } = await (
            await makeService({ webTarget: null })
        ).buildDynamicConfig()
        expect(http.routers['platform-web-local']).toBeUndefined()
        expect(loadBalancerUrl(http.services['platform-web-console-svc'])).toBe(
            'http://deployer-api:3005'
        )
        expect(http.routers['platform-web-console-local']?.rule).toBe(
            '(Host(`api.deployer.localhost`) || Host(`web.deployer.localhost`)) && PathPrefix(`/manage/web-app`)'
        )
        // With no managed web, the stable console URL is the API's own HTML console.
        expect(http.middlewares?.['platform-setup-redirect']).toMatchObject({
            redirectRegex: {
                replacement: 'http://api.deployer.localhost/manage/web-app',
            },
        })
    })

    const publicLanes = (surfaces: IngressLanes['surfaces']): IngressLanes => ({
        ...defaultIngressLanes(),
        public: {
            provider: TEST_TUNNEL_ID,
            domain: 'apps.example.com',
            acknowledgedInboundPorts: false,
            options: { account: 'acc' },
        },
        consoleVisibility: 'public',
        surfaces,
    })

    it('publishes the API on its own host under a stripped path', async () => {
        const { http } = await (
            await makeService({
                lanes: publicLanes({
                    console: { enabled: true, host: null, path: null },
                    api: { host: 'api.edge.dev', path: '/api' },
                }),
            })
        ).buildDynamicConfig()

        expect(http.routers['platform-api-public']?.rule).toBe(
            'Host(`api.edge.dev`) && PathPrefix(`/api`)'
        )
        expect(http.routers['platform-api-public']?.middlewares).toEqual([
            'strip-platform-api',
        ])
        expect(http.middlewares?.['strip-platform-api']).toEqual({
            stripPrefix: { prefixes: ['/api'] },
        })
        // The generated label is replaced on the public lane, kept locally.
        expect(http.routers['platform-api-local']?.rule).toBe(
            'Host(`api.deployer.localhost`)'
        )
    })

    it('publishes a console prefix as an extra entry point on the same host', async () => {
        const { http } = await (
            await makeService({
                lanes: publicLanes({
                    console: {
                        enabled: true,
                        host: 'console.edge.dev',
                        path: '/console',
                    },
                    api: { host: null, path: null },
                }),
            })
        ).buildDynamicConfig()

        expect(http.routers['platform-web-public']?.rule).toBe(
            'Host(`console.edge.dev`)'
        )
        expect(http.routers['platform-web-prefix-public']?.rule).toBe(
            'Host(`console.edge.dev`) && PathPrefix(`/console`)'
        )
        expect(http.routers['platform-web-prefix-public']?.priority).toBe(1008)
        expect(http.middlewares?.['strip-platform-console']).toEqual({
            stripPrefix: { prefixes: ['/console'] },
        })
    })

    it('publishes the console on its own host, and not at all when disabled', async () => {
        const custom = await (
            await makeService({
                lanes: publicLanes({
                    console: {
                        enabled: true,
                        host: 'console.edge.dev',
                        path: null,
                    },
                    api: { host: null, path: null },
                }),
            })
        ).buildDynamicConfig()
        expect(custom.http.routers['platform-web-public']?.rule).toBe(
            'Host(`console.edge.dev`)'
        )

        const off = await (
            await makeService({
                lanes: publicLanes({
                    console: { enabled: false, host: null, path: null },
                    api: { host: null, path: null },
                }),
            })
        ).buildDynamicConfig()
        expect(
            [
                'platform-web-local',
                'platform-web-private',
                'platform-web-public',
            ].some((name) => off.http.routers[name] !== undefined)
        ).toBe(false)
        expect(
            loadBalancerUrl(off.http.services['platform-web-console-svc'])
        ).toBe('http://deployer-api:3005')
    })

    it('routes deployments by label on every lane and by custom domain on the public one', async () => {
        const lanes: IngressLanes = {
            ...defaultIngressLanes(),
            public: {
                provider: TEST_TUNNEL_ID,
                domain: 'apps.example.com',
                acknowledgedInboundPorts: false,
                options: { account: 'acc' },
            },
        }
        const routes: SupervisedRoute[] = [
            {
                name: 'deploy-web-shop',
                label: 'web-shop',
                hosts: ['shop.example.com'],
                visibility: 'public',
                source: 'deployment',
                basePath: null,
                target: { kind: 'container', name: 'shop-web-1', port: 3000 },
            },
        ]
        const { http } = await (
            await makeService({ lanes, routes })
        ).buildDynamicConfig()
        expect(http.routers['deploy-web-shop-local']?.rule).toBe(
            'Host(`web-shop.deployer.localhost`)'
        )
        expect(http.routers['deploy-web-shop-public']?.rule).toBe(
            '(Host(`web-shop.apps.example.com`) || Host(`shop.example.com`))'
        )
        expect(loadBalancerUrl(http.services['deploy-web-shop-svc'])).toBe(
            'http://shop-web-1:3000'
        )
    })

    it('renders an external URL route target as a load-balancer server', async () => {
        const routes: SupervisedRoute[] = [
            {
                name: 'deploy-k8s',
                label: 'k8s-app',
                hosts: [],
                visibility: 'private',
                source: 'deployment',
                basePath: null,
                target: {
                    kind: 'url',
                    url: 'https://apps.example.com/k8s-app',
                },
            },
        ]
        const { http } = await (
            await makeService({ routes })
        ).buildDynamicConfig()

        expect(http.routers['deploy-k8s-local']?.rule).toBe(
            'Host(`k8s-app.deployer.localhost`)'
        )
        expect(http.services['deploy-k8s-svc']).toEqual({
            loadBalancer: {
                servers: [{ url: 'https://apps.example.com/k8s-app' }],
            },
        })
    })

    it('renders a weighted canary route as a Traefik weighted service', async () => {
        const routes: SupervisedRoute[] = [
            {
                name: 'deploy-canary',
                label: 'canary',
                hosts: [],
                visibility: 'private',
                source: 'deployment',
                basePath: null,
                target: {
                    kind: 'weighted',
                    servers: [
                        { name: 'canary-old', port: 3000, weight: 90 },
                        { name: 'canary-new', port: 3000, weight: 10 },
                    ],
                },
            },
        ]
        const { http } = await (
            await makeService({ routes })
        ).buildDynamicConfig()
        expect(http.services['deploy-canary-svc']).toEqual({
            weighted: {
                services: [
                    { name: 'deploy-canary-svc-0', weight: 90 },
                    { name: 'deploy-canary-svc-1', weight: 10 },
                ],
            },
        })
        expect(loadBalancerUrl(http.services['deploy-canary-svc-0'])).toBe(
            'http://canary-old:3000'
        )
        expect(loadBalancerUrl(http.services['deploy-canary-svc-1'])).toBe(
            'http://canary-new:3000'
        )
    })

    it('never publishes a project route that claims a reserved platform host', async () => {
        const lanes: IngressLanes = {
            ...defaultIngressLanes(),
            public: {
                provider: TEST_TUNNEL_ID,
                domain: 'apps.example.com',
                acknowledgedInboundPorts: false,
                options: { account: 'acc' },
            },
        }
        const routes: SupervisedRoute[] = [
            {
                name: 'deploy-api-shadow',
                label: 'api',
                hosts: ['api.deployer.localhost', 'shop.example.com'],
                visibility: 'public',
                source: 'custom-domain',
                basePath: null,
                target: { kind: 'container', name: 'shadow-1', port: 3000 },
            },
        ]
        const { http } = await (
            await makeService({ lanes, routes })
        ).buildDynamicConfig()

        // The reserved label and host are gone; the tenant keeps its own host.
        expect(http.routers['deploy-api-shadow-local']).toBeUndefined()
        expect(http.routers['deploy-api-shadow-public']?.rule).toBe(
            'Host(`shop.example.com`)'
        )
        // The console keeps its own rule and its explicit priority.
        expect(http.routers['platform-api-local']?.rule).toBe(
            'Host(`api.deployer.localhost`)'
        )
        // The managed web app is the console: it is served at its host root, so the
        // legacy API-console prefix must not be published against it.
        expect(http.routers['platform-web-console-local']).toBeUndefined()
        expect(http.routers['platform-web-local']?.rule).toBe(
            'Host(`web.deployer.localhost`)'
        )
    })

    describe('published lane documents', () => {
        const publishedLocal = (
            overrides: Partial<PublishedLaneDocument> = {}
        ): PublishedLaneDocument => ({
            envKind: 'production',
            lane: 'local',
            hash: 'lane-hash',
            publishedAt: new Date('2026-12-10T09:00:00.000Z'),
            document: {
                http: {
                    routers: {
                        'shop-local': {
                            rule: 'Host(`shop.example.com`)',
                            service: 'shop-local',
                            entryPoints: ['web'],
                            priority: 5000,
                        },
                    },
                    services: {
                        'shop-local': {
                            loadBalancer: {
                                servers: [{ url: 'http://shop-web:3000' }],
                            },
                        },
                    },
                    middlewares: {},
                },
                udp: { routers: {}, services: {} },
            },
            ...overrides,
        })

        it('merges a published router behind the static platform routes', async () => {
            const { http } = await (
                await makeService({ published: [publishedLocal()] })
            ).buildDynamicConfig()

            expect(http.routers['pub-shop-local']).toEqual({
                rule: 'Host(`shop.example.com`)',
                service: 'pub-shop-local',
                entryPoints: ['web'],
                // Clamped below the static platform floor.
                priority: 999,
            })
            expect(http.services['pub-shop-local']).toEqual({
                loadBalancer: {
                    servers: [{ url: 'http://shop-web:3000' }],
                },
            })
            // The static platform router is still there.
            expect(http.routers['platform-api-local']).toBeDefined()
        })

        it('fails the poll (so Traefik keeps its last config) when the publication store is unavailable', async () => {
            const service = await makeService({
                publishedFailure: new Error('relation does not exist'),
            })

            // A 200 with the tenant routes missing would make Traefik replace a good
            // configuration with 404s; the failed poll leaves the last one in place.
            await expect(service.buildDynamicConfig()).rejects.toThrow(
                'relation does not exist'
            )
        })
    })

    describe('the setup hostname', () => {
        it("stays with the wizard while setup's handover file still points at setup", async () => {
            const service = await makeService({
                setupFile:
                    'services:\n  x:\n    loadBalancer:\n      servers:\n        - url: "http://setup:3016"\n',
            })
            expect(
                await service.setupRouteTarget('http://deployer-api:3005')
            ).toEqual({ url: 'http://setup:3016', servedBySetup: true })
            const { http } = await service.buildDynamicConfig()
            expect(
                http.routers['platform-setup-redirect-local']
            ).toBeUndefined()
        })

        it('belongs to the API, with the reload redirect, once setup points at the done page', async () => {
            const service = await makeService({
                setupFile: '- url: "http://deployer-api:3005/setup/done"\n',
            })
            expect(
                await service.setupRouteTarget('http://deployer-api:3005')
            ).toEqual({ url: 'http://deployer-api:3005', servedBySetup: false })
            const { http } = await service.buildDynamicConfig()
            expect(http.routers['platform-setup-redirect-local']).toMatchObject(
                { middlewares: ['platform-setup-redirect'], priority: 3100 }
            )
            expect(http.middlewares?.['platform-setup-redirect']).toMatchObject(
                {
                    redirectRegex: {
                        replacement: 'http://web.deployer.localhost',
                    },
                }
            )
        })

        it('belongs to the API when the handover file targets the done page via replacePath', async () => {
            // The form the boot authority actually writes: the backend URL has no
            // path, the done page is reached through a `replacePath` middleware.
            const service = await makeService({
                setupFile:
                    'http:\n  middlewares:\n    platform-setup-done:\n      replacePath:\n        path: /setup/done\n  services:\n    platform-setup-svc:\n      loadBalancer:\n        servers:\n          - url: "http://svc-bff:3005"\n',
            })
            expect(
                await service.setupRouteTarget('http://deployer-api:3005')
            ).toEqual({ url: 'http://deployer-api:3005', servedBySetup: false })
            const { http } = await service.buildDynamicConfig()
            expect(http.routers['platform-setup-redirect-local']).toMatchObject(
                { middlewares: ['platform-setup-redirect'], priority: 3100 }
            )
        })

        it('belongs to the API when setup never wrote a file', async () => {
            expect(
                await (await makeService()).setupRouteTarget('http://api:3005')
            ).toEqual({ url: 'http://api:3005', servedBySetup: false })
        })
    })
})
