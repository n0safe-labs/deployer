import { describe, expect, it } from 'vitest'

import {
    mergePublishedIngress,
    PUBLISHED_PRIORITY_CEILING,
    PUBLISHED_ROUTER_PREFIX,
    selectLiveIngressDocuments,
    type PublishedLaneDocument,
} from './published-ingress'

import type { LaneTraefikConfig } from '../../../platform-ingress/services/lane-traefik-config/lane-traefik-config'

const service = (url = 'http://shop-web:3000') => ({
    loadBalancer: { servers: [{ url }] },
})

const staticConfig = (
    routers: Record<string, Record<string, unknown>> = {
        'platform-api-local': {
            rule: 'Host(`api.deployer.internal`)',
            service: 'platform-api-svc',
            entryPoints: ['web'],
            priority: 1000,
        },
    },
    services: Record<string, unknown> = {
        'platform-api-svc': service('http://deployer-api:3005'),
    }
): LaneTraefikConfig =>
    ({
        http: {
            routers,
            services,
            middlewares: {},
        },
    }) as unknown as LaneTraefikConfig

const document = (input: {
    lane?: string
    envKind?: string
    routers: Record<string, Record<string, unknown>>
    services?: Record<string, Record<string, unknown>>
    middlewares?: Record<string, Record<string, unknown>>
    serversTransports?: Record<string, Record<string, unknown>>
    udpRouters?: Record<string, unknown>
    publishedAt?: string
}): PublishedLaneDocument => ({
    envKind: input.envKind ?? 'production',
    lane: input.lane ?? 'local',
    hash: `${input.envKind ?? 'production'}-${input.lane ?? 'local'}-hash`,
    publishedAt: new Date(input.publishedAt ?? '2026-12-10T09:00:00.000Z'),
    document: {
        http: {
            routers: input.routers,
            services: input.services ?? {},
            middlewares: input.middlewares ?? {},
            serversTransports: input.serversTransports ?? {},
        },
        udp: { routers: input.udpRouters ?? {}, services: {} },
    },
})

const localRouter = (
    overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
    rule: 'Host(`shop.example.com`)',
    service: 'shop-local',
    entryPoints: ['web'],
    ...overrides,
})

const merge = (
    documents: readonly PublishedLaneDocument[],
    options: {
        base?: LaneTraefikConfig
        entrypoints?: readonly string[]
        publicAcme?: boolean
        reserved?: ReadonlySet<string>
    } = {}
) =>
    mergePublishedIngress({
        base: options.base ?? staticConfig(),
        documents,
        entrypoints: new Set(options.entrypoints ?? ['web']),
        publicAcme: options.publicAcme ?? false,
        tlsResolver: 'letsencrypt',
        reservedHosts: options.reserved ?? new Set(['api.deployer.internal']),
    })

describe('mergePublishedIngress', () => {
    it('prefixes and remaps every published name', () => {
        const result = merge([
            document({
                routers: {
                    'shop-local': localRouter({
                        middlewares: ['security-local'],
                    }),
                },
                services: { 'shop-local': service() },
                middlewares: {
                    'security-local': {
                        headers: {
                            customRequestHeaders: { 'X-Tenant': 'acme' },
                        },
                    },
                },
            }),
        ])

        expect(result.warnings).toEqual([])
        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toMatchObject({
            rule: 'Host(`shop.example.com`)',
            service: `${PUBLISHED_ROUTER_PREFIX}shop-local`,
            entryPoints: ['web'],
            middlewares: [`${PUBLISHED_ROUTER_PREFIX}security-local`],
        })
        expect(
            result.config.http.services[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toEqual(service())
        expect(
            result.config.http.middlewares?.[
                `${PUBLISHED_ROUTER_PREFIX}security-local`
            ]
        ).toEqual({
            headers: { customRequestHeaders: { 'X-Tenant': 'acme' } },
        })
        // The static platform router was not renamed or overwritten.
        expect(result.config.http.routers['platform-api-local']?.priority).toBe(
            1000
        )
    })

    it('carries serversTransport definitions and copies weighted members', () => {
        const result = merge([
            document({
                routers: { 'shop-local': localRouter() },
                services: {
                    'shop-local': {
                        weighted: {
                            services: [
                                { name: 'shop-local-0', weight: 90 },
                                { name: 'shop-local-1', weight: 10 },
                            ],
                        },
                    },
                    'shop-local-0': {
                        loadBalancer: {
                            servers: [{ url: 'http://shop-a:3000' }],
                            serversTransport: 'tr-shop',
                        },
                    },
                    'shop-local-1': {
                        loadBalancer: {
                            servers: [{ url: 'http://shop-b:3000' }],
                            serversTransport: 'tr-shop',
                        },
                    },
                },
                serversTransports: {
                    'tr-shop': {
                        forwardingTimeouts: { responseHeaderTimeout: '30s' },
                    },
                },
            }),
        ])

        expect(result.warnings).toEqual([])
        expect(
            result.config.http.services[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toEqual({
            weighted: {
                services: [
                    {
                        name: `${PUBLISHED_ROUTER_PREFIX}shop-local-0`,
                        weight: 90,
                    },
                    {
                        name: `${PUBLISHED_ROUTER_PREFIX}shop-local-1`,
                        weight: 10,
                    },
                ],
            },
        })
        expect(
            result.config.http.services[
                `${PUBLISHED_ROUTER_PREFIX}shop-local-0`
            ]
        ).toEqual({
            loadBalancer: {
                servers: [{ url: 'http://shop-a:3000' }],
                serversTransport: `${PUBLISHED_ROUTER_PREFIX}tr-shop`,
            },
        })
        expect(
            result.config.http.serversTransport?.[
                `${PUBLISHED_ROUTER_PREFIX}tr-shop`
            ]
        ).toEqual({
            forwardingTimeouts: { responseHeaderTimeout: '30s' },
        })
    })

    it('drops a router whose serversTransport is defined by no document', () => {
        const result = merge([
            document({
                routers: { 'shop-local': localRouter() },
                services: {
                    'shop-local': {
                        loadBalancer: {
                            servers: [{ url: 'http://shop:3000' }],
                            serversTransport: 'tr-missing',
                        },
                    },
                },
            }),
        ])

        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('tr-missing')
        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toBeUndefined()
    })

    it('moves public routers to public-tls with the ACME resolver', () => {
        const result = merge(
            [
                document({
                    lane: 'public',
                    routers: {
                        'shop-public': localRouter({
                            entryPoints: ['public'],
                        }),
                    },
                    services: { 'shop-local': service() },
                }),
            ],
            { entrypoints: ['public-tls'], publicAcme: true }
        )

        expect(result.warnings).toEqual([])
        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-public`]
        ).toMatchObject({
            entryPoints: ['public-tls'],
            tls: { certResolver: 'letsencrypt' },
        })
    })

    it('leaves public routers on the plain public entrypoint without ACME', () => {
        const result = merge(
            [
                document({
                    lane: 'public',
                    routers: { 'shop-public': localRouter() },
                    services: { 'shop-local': service() },
                }),
            ],
            { entrypoints: ['public'] }
        )

        expect(result.warnings).toEqual([])
        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-public`]
        ).toEqual({
            rule: 'Host(`shop.example.com`)',
            service: `${PUBLISHED_ROUTER_PREFIX}shop-local`,
            entryPoints: ['public'],
            priority: 1,
        })
    })

    it('drops a published document for a lane that is not enabled', () => {
        const result = merge(
            [
                document({
                    lane: 'public',
                    routers: { 'shop-public': localRouter() },
                    services: { 'shop-local': service() },
                }),
            ],
            { entrypoints: ['web'] }
        )

        expect(result.config.http.routers).toEqual(staticConfig().http.routers)
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain(
            "entrypoint 'public' is not enabled"
        )
    })

    it('drops a router that names a reserved platform host', () => {
        const result = merge([
            document({
                routers: {
                    'console-shadow-local': localRouter({
                        rule: 'Host(`api.deployer.internal`)',
                    }),
                },
                services: { 'shop-local': service() },
            }),
        ])

        expect(
            result.config.http.routers[
                `${PUBLISHED_ROUTER_PREFIX}console-shadow-local`
            ]
        ).toBeUndefined()
        expect(result.warnings[0]).toContain('reserved by the platform')
    })

    it('drops a router on a host a static platform route already claims', () => {
        const base = staticConfig({
            'deploy-shop-local': {
                rule: 'Host(`shop.example.com`)',
                service: 'deploy-shop-svc',
                entryPoints: ['web'],
            },
        })
        const result = merge(
            [
                document({
                    routers: { 'shop-local': localRouter() },
                    services: { 'shop-local': service() },
                }),
            ],
            { base }
        )

        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toBeUndefined()
        expect(result.warnings[0]).toContain(
            'already claimed by a static platform route'
        )
    })

    it('clamps every published priority below the static floor', () => {
        const result = merge([
            document({
                routers: {
                    'shop-local': localRouter({ priority: 9000 }),
                    'other-local': localRouter({
                        rule: 'Host(`other.example.com`)',
                        service: 'other-local',
                        priority: 250,
                    }),
                    'default-local': localRouter({
                        rule: 'Host(`default.example.com`)',
                        service: 'default-local',
                    }),
                },
                services: {
                    'shop-local': service(),
                    'other-local': service('http://other:3000'),
                    'default-local': service('http://default:3000'),
                },
            }),
        ])

        expect(result.config.http.routers['pub-shop-local']?.priority).toBe(
            PUBLISHED_PRIORITY_CEILING
        )
        expect(result.config.http.routers['pub-other-local']?.priority).toBe(
            250
        )
        expect(result.config.http.routers['pub-default-local']?.priority).toBe(
            1
        )
    })

    it('drops UDP routers with a warning and keeps the HTTP routes', () => {
        const result = merge([
            document({
                routers: { 'shop-local': localRouter() },
                services: { 'shop-local': service() },
                udpRouters: {
                    'dns-local': { service: 'dns-local', entryPoints: ['udp'] },
                },
            }),
        ])

        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toBeDefined()
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain("'dns-local'")
        expect(result.warnings[0]).toContain('UDP ingress is unsupported')
    })

    it('keeps the rest of a document when one router is malformed', () => {
        const result = merge([
            document({
                routers: {
                    broken: { rule: 'Host(`broken.example.com`)' },
                    'shop-local': localRouter(),
                },
                services: { 'shop-local': service() },
            }),
        ])

        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain("service '<none>' is missing")
        expect(
            result.config.http.routers[`${PUBLISHED_ROUTER_PREFIX}shop-local`]
        ).toBeDefined()
    })
})

describe('selectLiveIngressDocuments', () => {
    const row = (
        envKind: string,
        lane: string,
        publishedAt: string
    ): PublishedLaneDocument => ({
        envKind,
        lane,
        hash: `${envKind}-${lane}`,
        document: {},
        publishedAt: new Date(publishedAt),
    })

    it('prefers production whenever it has an active document', () => {
        const selected = selectLiveIngressDocuments([
            row('staging', 'local', '2026-12-10T10:00:00.000Z'),
            row('production', 'local', '2026-12-09T09:00:00.000Z'),
            row('production', 'private', '2026-12-09T09:00:00.000Z'),
        ])

        expect(selected.map((entry) => entry.envKind)).toEqual([
            'production',
            'production',
        ])
    })

    it('falls back to the most recent active environment', () => {
        const selected = selectLiveIngressDocuments([
            row('staging', 'local', '2026-12-08T09:00:00.000Z'),
            row('development', 'local', '2026-12-10T09:00:00.000Z'),
            row('development', 'private', '2026-12-10T09:00:00.000Z'),
        ])

        expect(selected.map((entry) => entry.envKind)).toEqual([
            'development',
            'development',
        ])
        expect(selected.map((entry) => entry.lane)).toEqual([
            'local',
            'private',
        ])
    })

    it('returns nothing when there is no active document', () => {
        expect(selectLiveIngressDocuments([])).toEqual([])
    })
})
