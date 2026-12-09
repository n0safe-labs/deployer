import { describe, expect, it } from 'vitest'

import {
    compileIngress,
    INGRESS_LANE_ENTRYPOINTS,
    publishLanesForVisibility,
    routerRule,
} from './ingress'

import type { ChainView, MiddlewareDefinitionView, RouteView } from './ingress'

const definition = (
    overrides: Partial<MiddlewareDefinitionView> = {}
): MiddlewareDefinitionView => ({
    id: 'def-headers',
    name: 'security-headers',
    kind: 'headers',
    config: { customResponseHeaders: { 'X-Frame-Options': 'DENY' } },
    enabled: true,
    ...overrides,
})

const chain = (overrides: Partial<ChainView> = {}): ChainView => ({
    id: 'chain-web',
    name: 'web',
    enabled: true,
    entries: [{ definitionId: 'def-headers', position: 0, enabled: true }],
    ...overrides,
})

const route = (overrides: Partial<RouteView> = {}): RouteView => ({
    name: 'api',
    serviceName: 'api',
    port: 3000,
    hosts: ['api.example.dev'],
    tls: 'edge',
    chains: ['chain-web'],
    enabled: true,
    ...overrides,
})

const compile = (input: Partial<Parameters<typeof compileIngress>[0]> = {}) =>
    compileIngress({
        lane: 'public',
        routes: [route()],
        chains: [chain()],
        definitions: [definition()],
        ...input,
    })

describe('compileIngress', () => {
    it('renders one router, service and middleware per route and lane', () => {
        const result = compile()

        expect(result.errors).toEqual([])
        expect(Object.keys(result.document.http.routers)).toEqual([
            'api-public',
        ])
        expect(result.document.http.routers['api-public']).toMatchObject({
            rule: 'Host(`api.example.dev`)',
            service: 'api-public',
            middlewares: ['security-headers-public'],
            entryPoints: ['websecure'],
            tls: {},
        })
        expect(result.document.http.services['api-public']).toEqual({
            loadBalancer: {
                servers: [{ url: 'http://api:3000' }],
            },
        })
        expect(
            result.document.http.middlewares['security-headers-public']
        ).toEqual({
            headers: { customResponseHeaders: { 'X-Frame-Options': 'DENY' } },
        })
    })

    it('renders a timeout chain entry as a serversTransport, never a middleware', () => {
        const result = compile({
            routes: [route({ chains: ['chain-timeout'] })],
            definitions: [
                definition({
                    id: 'def-timeout',
                    name: 'edge-timeout',
                    kind: 'timeout',
                    config: { responseHeaderTimeout: '30s' },
                }),
            ],
            chains: [
                chain({
                    id: 'chain-timeout',
                    entries: [
                        {
                            definitionId: 'def-timeout',
                            position: 0,
                            enabled: true,
                        },
                    ],
                }),
            ],
        })

        expect(result.errors).toEqual([])
        expect(result.document.http.middlewares).toEqual({})
        expect(result.document.http.serversTransports).toEqual({
            'tr-api': {
                forwardingTimeouts: { responseHeaderTimeout: '30s' },
            },
        })
        expect(result.document.http.services['api-public']).toEqual({
            loadBalancer: {
                servers: [{ url: 'http://api:3000' }],
                serversTransport: 'tr-api',
            },
        })
        expect(result.document.http.routers['api-public']).not.toHaveProperty(
            'middlewares'
        )
    })

    it('attaches a timeout to every backend of a weighted route', () => {
        const split = [
            { serviceName: 'api-a', port: 3000, weight: 90 },
            { serviceName: 'api-b', port: 3000, weight: 10 },
        ]
        const result = compile({
            routes: [route({ split, chains: ['chain-timeout'] })],
            definitions: [
                definition({
                    id: 'def-timeout',
                    name: 'edge-timeout',
                    kind: 'timeout',
                    config: { responseHeaderTimeout: '5s' },
                }),
            ],
            chains: [
                chain({
                    id: 'chain-timeout',
                    entries: [
                        {
                            definitionId: 'def-timeout',
                            position: 0,
                            enabled: true,
                        },
                    ],
                }),
            ],
        })

        expect(result.errors).toEqual([])
        expect(result.document.http.services['api-public']).toEqual({
            weighted: {
                services: [
                    { name: 'api-public-0', weight: 90 },
                    { name: 'api-public-1', weight: 10 },
                ],
            },
        })
        expect(
            result.document.http.services['api-public-0']?.loadBalancer
        ).toMatchObject({
            servers: [{ url: 'http://api-a:3000' }],
            serversTransport: 'tr-api',
        })
        expect(
            result.document.http.services['api-public-1']?.loadBalancer
        ).toMatchObject({
            servers: [{ url: 'http://api-b:3000' }],
            serversTransport: 'tr-api',
        })
    })

    it('refuses a host or header that could escape the Traefik matcher', () => {
        const badHost = compile({
            routes: [
                route({
                    hosts: ['shop.example.com`) || HostRegexp(`.*'],
                }),
            ],
        })
        expect(badHost.errors[0]?.code).toBe('unsafe-matcher')
        expect(badHost.document.http.routers).toEqual({})

        const badHeader = compile({
            routes: [
                route({
                    headers: { 'X-Tenant': 'acme`) || HostRegexp(`.*' },
                }),
            ],
        })
        expect(badHeader.errors[0]?.code).toBe('unsafe-matcher')
    })

    it('refuses a route whose middleware is invalid instead of publishing it', () => {
        const result = compile({
            definitions: [
                definition({
                    config: {
                        customRequestHeaders: { 'X-Forwarded-For': '1.2.3.4' },
                    },
                }),
            ],
        })

        expect(result.errors).toEqual([
            expect.objectContaining({
                route: 'api',
                code: 'invalid-middleware',
            }),
        ])
        expect(result.document.http.routers).toEqual({})
    })

    it('refuses an unknown or disabled chain', () => {
        expect(
            compile({ chains: [chain({ enabled: false })] }).errors[0]?.code
        ).toBe('disabled-chain')
        expect(compile({ chains: [] }).errors[0]?.code).toBe('unknown-chain')
    })

    it('keeps one middleware when two chains share a definition', () => {
        const result = compile({
            routes: [route({ chains: ['chain-web', 'chain-extra'] })],
            chains: [
                chain(),
                chain({
                    id: 'chain-extra',
                    name: 'extra',
                    entries: [
                        {
                            definitionId: 'def-headers',
                            position: 0,
                            enabled: true,
                        },
                    ],
                }),
            ],
        })

        expect(Object.keys(result.document.http.middlewares)).toEqual([
            'security-headers-public',
        ])
    })

    it('renders a weighted service and refuses weights that do not add up to 100', () => {
        const split = [
            { serviceName: 'api-a', port: 3000, weight: 90 },
            { serviceName: 'api-b', port: 3000, weight: 10 },
        ]
        const ok = compile({ routes: [route({ split })] })
        expect(ok.document.http.services['api-public']).toEqual({
            weighted: {
                services: [
                    { name: 'api-public-0', weight: 90 },
                    { name: 'api-public-1', weight: 10 },
                ],
            },
        })
        expect(ok.document.http.services['api-public-0']).toEqual({
            loadBalancer: {
                servers: [{ url: 'http://api-a:3000' }],
            },
        })
        expect(ok.document.http.services['api-public-1']).toEqual({
            loadBalancer: {
                servers: [{ url: 'http://api-b:3000' }],
            },
        })

        const bad = compile({
            routes: [
                route({ split: [{ ...split[0]!, weight: 80 }, split[1]!] }),
            ],
        })
        expect(bad.errors[0]?.code).toBe('bad-split')
    })

    it('renders an external origin as a loadBalancer URL', () => {
        const result = compile({
            routes: [
                route({
                    name: 'sitemap',
                    serviceName: undefined,
                    port: undefined,
                    hosts: ['www.affluences.com'],
                    chains: [],
                    external: { url: 'https://static.affluences.media' },
                }),
            ],
        })

        expect(result.errors).toEqual([])
        expect(result.document.http.routers['sitemap-public']).toMatchObject({
            rule: 'Host(`www.affluences.com`)',
            service: 'sitemap-public',
        })
        expect(result.document.http.services['sitemap-public']).toEqual({
            loadBalancer: {
                servers: [{ url: 'https://static.affluences.media' }],
            },
        })
    })

    it('refuses an external route that also has a service target or a split', () => {
        const external = { url: 'https://static.affluences.media' }
        const withService = compile({
            routes: [route({ external })],
        })
        expect(withService.errors[0]?.code).toBe('external-conflict')

        const split = [
            { serviceName: 'api-a', port: 3000, weight: 50 },
            { serviceName: 'api-b', port: 3000, weight: 50 },
        ]
        const withSplit = compile({
            routes: [
                route({
                    serviceName: undefined,
                    port: undefined,
                    external,
                    split,
                }),
            ],
        })
        expect(withSplit.errors[0]?.code).toBe('external-conflict')
    })

    it('refuses an external origin that is not http(s)', () => {
        for (const url of [
            'ftp://cdn.example.dev',
            'static.affluences.media',
            'https://',
        ]) {
            const result = compile({
                routes: [
                    route({
                        serviceName: undefined,
                        port: undefined,
                        external: { url },
                    }),
                ],
            })
            expect(result.errors[0]?.code).toBe('invalid-external-url')
        }
    })

    it('refuses a route with neither a service target nor an external origin', () => {
        const result = compile({
            routes: [route({ serviceName: undefined, port: undefined })],
        })
        expect(result.errors[0]?.code).toBe('missing-target')
    })

    it('adds method and header matchers to the rule', () => {
        expect(
            routerRule(
                route({
                    methods: ['GET', 'HEAD'],
                    headers: { 'X-Tenant': 'acme' },
                })
            )
        ).toBe(
            '(Host(`api.example.dev`)) && (Method(`GET`) || Method(`HEAD`)) && Headers(`X-Tenant`, `acme`)'
        )
    })

    it('builds a path rule and a private router without tls', () => {
        expect(routerRule(route({ pathPrefix: '/api' }))).toBe(
            '(Host(`api.example.dev`)) && PathPrefix(`/api`)'
        )
        const result = compile({ routes: [route({ tls: 'none' })] })
        expect(result.document.http.routers['api-public']).toMatchObject({
            entryPoints: ['web'],
        })
    })

    it('renders a UDP router and service on the udp entrypoint without a rule', () => {
        const result = compile({
            routes: [
                route({
                    name: 'dns',
                    serviceName: 'dns',
                    port: 53,
                    protocol: 'udp',
                    tls: 'none',
                    chains: [],
                }),
            ],
        })

        expect(result.errors).toEqual([])
        expect(result.document.http.routers).toEqual({})
        expect(result.document.http.services).toEqual({})
        expect(result.document.udp.routers['dns-public']).toEqual({
            service: 'dns-public',
            entryPoints: ['udp'],
        })
        expect(result.document.udp.services['dns-public']).toEqual({
            loadBalancer: { servers: [{ address: 'dns:53' }] },
        })
    })

    it('honours the configured UDP entrypoint', () => {
        const result = compile({
            routes: [
                route({
                    name: 'dns',
                    protocol: 'udp',
                    tls: 'none',
                    chains: [],
                }),
            ],
            edgeEntrypoints: {
                web: 'web',
                websecure: 'websecure',
                udp: 'games',
            },
        })

        expect(result.document.udp.routers['dns-public']).toEqual({
            service: 'dns-public',
            entryPoints: ['games'],
        })
    })

    it('refuses an HTTP matcher on a UDP route instead of ignoring it', () => {
        const result = compile({
            routes: [
                route({
                    protocol: 'udp',
                    tls: 'none',
                    pathPrefix: '/dns',
                    methods: ['GET'],
                    headers: { 'X-Tenant': 'acme' },
                    chains: ['chain-web'],
                }),
            ],
        })

        expect(result.errors).toHaveLength(1)
        expect(result.errors[0]).toMatchObject({
            route: 'api',
            code: 'udp-unsupported-matcher',
        })
        expect(result.document.udp.routers).toEqual({})
        expect(result.document.udp.services).toEqual({})
    })

    it('refuses a UDP route whose tls is not none', () => {
        const result = compile({
            routes: [route({ protocol: 'udp', tls: 'inherit', chains: [] })],
        })

        expect(result.errors[0]?.code).toBe('udp-unsupported-matcher')
    })
})

describe('publication lanes', () => {
    it('keeps a private route off the public lane', () => {
        expect(publishLanesForVisibility('private')).toEqual([
            'local',
            'private',
        ])
    })

    it('publishes a public route on every lane', () => {
        expect(publishLanesForVisibility('public')).toEqual([
            'local',
            'private',
            'public',
        ])
    })

    it('names the platform entrypoint for each lane', () => {
        expect(INGRESS_LANE_ENTRYPOINTS).toEqual({
            // The local lane keeps Traefik's traditional listener name.
            local: 'web',
            private: 'private',
            public: 'public',
        })
    })

    it('binds the compiled router to the lane entrypoint when asked', () => {
        const result = compile({
            lane: 'private',
            edgeEntrypoints: { web: 'private', websecure: 'private' },
        })

        expect(result.document.http.routers['api-private']).toMatchObject({
            entryPoints: ['private'],
        })
    })
})
