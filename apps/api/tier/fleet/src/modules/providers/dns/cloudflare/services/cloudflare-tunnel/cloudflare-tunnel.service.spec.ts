import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FleetUpstreamFailed } from '@/core/fleet.errors'

import {
    CloudflareAppService,
    type CloudflareAppServiceShape,
    type DnsProviderAppView,
} from '../cloudflare-app/cloudflare-app.service'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from '../cloudflare-dns-provider/cloudflare-dns-provider.service'

import { CloudflareTunnelService } from './cloudflare-tunnel.service'

/** Run an Effect and reject with the ORIGINAL failure, so `rejects.toBeInstanceOf(...)` reads the real error. */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

/**
 * The tunnel service over fake collaborators: the app service hands out the fake SDK client, the DNS
 * provider is never reached. The fakes need nothing from the context, so the leftover requirement is
 * discharged.
 */
function tunnelServiceOver(appService: object) {
    const over = provideTo(
        new CloudflareTunnelService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    CloudflareAppService,
                    appService as unknown as CloudflareAppServiceShape
                ),
                Effect.provideService(
                    CloudflareDnsProviderService,
                    {} as unknown as CloudflareDnsProviderServiceShape
                )
            ) as Effect.Effect<unknown>
    )
    return over
}

/**
 * `configureIngress` — the tunnel's public-hostname → service routing rules.
 *
 * These pin the two ways the payload can be rejected or destructive, neither of
 * which is reachable without a live Cloudflare account:
 *
 *   1. The API requires the FINAL rule to match all URLs. Sending only
 *      hostname-scoped rules fails with
 *      `400 code 1056 — "The last ingress rule must match all URLs
 *      (i.e. it should not have a hostname or path filter)"`, so the tunnel
 *      exists, its CNAME resolves, and routing still silently does nothing.
 *   2. Building a fresh array drops every other hostname routed through the
 *      same tunnel. The tunnel and CNAME keep looking healthy while requests
 *      for the dropped hostname answer 1033 "unable to resolve".
 */

type IngressRule = {
    hostname?: string
    service: string
}

/** Minimal stand-in for the SDK client, recording what the service sends. */
function fakeClient(existingRules: IngressRule[]) {
    const update = vi.fn().mockResolvedValue({})
    return {
        client: {
            zeroTrust: {
                tunnels: {
                    cloudflared: {
                        configurations: {
                            get: vi.fn().mockResolvedValue({
                                config: { ingress: existingRules },
                            }),
                            update,
                        },
                    },
                },
            },
        },
        update,
    }
}

function buildService(existingRules: IngressRule[], getError?: unknown) {
    const { client, update } = fakeClient(existingRules)
    if (getError !== undefined) {
        client.zeroTrust.tunnels.cloudflared.configurations.get = vi
            .fn()
            .mockRejectedValue(getError)
    }
    const appService = {
        getAppView: vi.fn(() =>
            Effect.succeed({
                isActive: true,
                name: 'main',
                features: { dnsManagement: true, tunnelManagement: true },
            } satisfies Partial<DnsProviderAppView>)
        ),
        buildClient: vi.fn(() => Effect.succeed(client)),
        getOrResolveAccountId: vi.fn(() => Effect.succeed('account-1')),
    }
    return { service: tunnelServiceOver(appService), update }
}

/** The `ingress` array the service actually sent to Cloudflare. */
function sentIngress(update: ReturnType<typeof vi.fn>): IngressRule[] {
    const [, params] = update.mock.calls[0] as [
        string,
        { config: { ingress: IngressRule[] } },
    ]
    return params.config.ingress
}

describe('CloudflareTunnelService.configureIngress', () => {
    it('ends with a catch-all rule so Cloudflare accepts the configuration', async () => {
        const { service, update } = buildService([])

        await run(
            service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        const ingress = sentIngress(update)
        const last = ingress[ingress.length - 1]
        // The catch-all must carry NO hostname — that is the rule Cloudflare
        // enforces, and the reason the SDK's type cannot be used as-is.
        expect(last).toEqual({ service: 'http_status:404' })
        expect(last).not.toHaveProperty('hostname')
    })

    it('routes the requested hostname to the requested service', async () => {
        const { service, update } = buildService([])

        await run(
            service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        expect(sentIngress(update)).toEqual([
            { hostname: 'node.example.com', service: 'http://traefik:80' },
            { service: 'http_status:404' },
        ])
    })

    it("preserves other hostnames' rules on the same tunnel", async () => {
        const { service, update } = buildService([
            { hostname: 'other.example.com', service: 'http://other:80' },
            { service: 'http_status:404' },
        ])

        await run(
            service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        const ingress = sentIngress(update)
        expect(ingress).toContainEqual({
            hostname: 'other.example.com',
            service: 'http://other:80',
        })
        // Exactly one terminator, at the end — never two.
        expect(
            ingress.filter((rule) => rule.hostname === undefined)
        ).toHaveLength(1)
    })

    it("replaces this hostname's previous rule rather than duplicating it", async () => {
        const { service, update } = buildService([
            { hostname: 'node.example.com', service: 'http://stale:80' },
            { service: 'http_status:404' },
        ])

        await run(
            service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        const mine = sentIngress(update).filter(
            (rule) => rule.hostname === 'node.example.com'
        )
        expect(mine).toEqual([
            { hostname: 'node.example.com', service: 'http://traefik:80' },
        ])
    })

    it('is idempotent when applied twice', async () => {
        const first = buildService([])
        await run(
            first.service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )
        const once = sentIngress(first.update)

        // Feed the first result back in, as a second run would find it.
        const second = buildService(once)
        await run(
            second.service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        expect(sentIngress(second.update)).toEqual(once)
    })

    it('treats "configuration not found" on a brand-new tunnel as empty, not as a failure', async () => {
        // A tunnel created a moment ago has no configuration: Cloudflare answers 404 / code 1055
        // ("Configuration for tunnel not found"). The FIRST "serve the public lane" must still route.
        const missing = Object.assign(
            new Error('Configuration for tunnel not found'),
            { status: 404 }
        )
        const { service, update } = buildService([], missing)

        await run(
            service.configureIngress(
                'p1',
                'tunnel-1',
                'node.example.com',
                'http://traefik:80'
            )
        )

        expect(sentIngress(update)).toEqual([
            { hostname: 'node.example.com', service: 'http://traefik:80' },
            { service: 'http_status:404' },
        ])
    })

    it('surfaces a Cloudflare rejection as an upstream failure carrying the reason', async () => {
        const { service, update } = buildService([])
        update.mockRejectedValue(
            new Error('Bad Configuration: Validation failed')
        )

        // Previously the SDK error escaped untranslated and the caller saw a bare
        // 500 with no reason attached.
        await expect(
            run(
                service.configureIngress(
                    'p1',
                    'tunnel-1',
                    'node.example.com',
                    'http://traefik:80'
                )
            )
        ).rejects.toBeInstanceOf(FleetUpstreamFailed)

        await expect(
            run(
                service.configureIngress(
                    'p1',
                    'tunnel-1',
                    'node.example.com',
                    'http://traefik:80'
                )
            )
        ).rejects.toThrow(/node\.example\.com/)
    })
})

/**
 * `createTunnel` — provisioning must survive a partial failure.
 *
 * Cloudflare enforces tunnel names per account (error 1013). A run that created
 * the tunnel and then failed later — a refused ingress, a crash before persisting
 * — leaves an orphan whose id we never stored, so the local "already has a
 * tunnelId" guard does not hold and the next attempt collides. Reusing by name is
 * what keeps that from wedging the node permanently.
 */
describe('CloudflareTunnelService.createTunnel idempotency', () => {
    function buildAppService(
        existingTunnel: { id: string; name: string } | null
    ) {
        const create = vi
            .fn()
            .mockResolvedValue({ id: 'brand-new', name: 'deployer-abc12345' })
        const client = {
            zeroTrust: {
                tunnels: {
                    cloudflared: {
                        list: vi.fn().mockResolvedValue({
                            result: existingTunnel ? [existingTunnel] : [],
                        }),
                        create,
                        token: { get: vi.fn().mockResolvedValue('token-abc') },
                    },
                },
            },
        }
        const appService = {
            getAppView: vi.fn(() =>
                Effect.succeed({
                    isActive: true,
                    name: 'main',
                    features: { dnsManagement: true, tunnelManagement: true },
                } satisfies Partial<DnsProviderAppView>)
            ),
            buildClient: vi.fn(() => Effect.succeed(client)),
            getOrResolveAccountId: vi.fn(() => Effect.succeed('account-1')),
        }
        return { service: tunnelServiceOver(appService), create }
    }

    it('creates a tunnel when the name is free', async () => {
        const { service, create } = buildAppService(null)

        const result = await run(
            service.createTunnel('p1', { name: 'deployer-abc12345' })
        )

        expect(create).toHaveBeenCalledTimes(1)
        expect(result.tunnel.id).toBe('brand-new')
    })

    it('reuses an existing tunnel of the same name instead of colliding', async () => {
        const { service, create } = buildAppService({
            id: 'orphan-1',
            name: 'deployer-abc12345',
        })

        const result = await run(
            service.createTunnel('p1', { name: 'deployer-abc12345' })
        )

        // The whole point: no second create, so Cloudflare cannot answer 1013.
        expect(create).not.toHaveBeenCalled()
        expect(result.tunnel.id).toBe('orphan-1')
        // The token is still fetched, so the caller can run a connector.
        expect(result.token).toBe('token-abc')
    })
})

/**
 * NET-002 — the run token is a credential. The management surface may say that a
 * tunnel HAS one; it must never hand the value to the browser.
 */
describe('CloudflareTunnelService.getTunnelToken', () => {
    function buildAppService(token: string) {
        const client = {
            zeroTrust: {
                tunnels: {
                    cloudflared: {
                        token: { get: vi.fn().mockResolvedValue(token) },
                    },
                },
            },
        }
        const appService = {
            getAppView: vi.fn(() =>
                Effect.succeed({
                    isActive: true,
                    name: 'main',
                    features: { dnsManagement: true, tunnelManagement: true },
                } satisfies Partial<DnsProviderAppView>)
            ),
            buildClient: vi.fn(() => Effect.succeed(client)),
            getOrResolveAccountId: vi.fn(() => Effect.succeed('account-1')),
        }
        return tunnelServiceOver(appService)
    }

    it('masks the token instead of returning the secret', async () => {
        const service = buildAppService('super-secret-token-abcd')

        const result = await run(service.getTunnelToken('p1', 'tunnel-1'))

        expect(result.error).toBeNull()
        expect(result.token).toBe('****abcd')
        expect(result.token).not.toContain('super-secret')
    })

    it('answers null when Cloudflare reports no token', async () => {
        const service = buildAppService('')

        await expect(
            run(service.getTunnelToken('p1', 'tunnel-1'))
        ).resolves.toEqual({ token: null, error: null })
    })
})

/**
 * Deleting a tunnel must converge even when it is already gone: the operator can remove the stack
 * tunnel from Cloudflare's own dashboard, and a teardown that then fails forever is a lane nobody
 * can turn off (the replicated state keeps the dead tunnel id).
 */
describe('CloudflareTunnelService.deleteTunnel', () => {
    function buildAppService(remove: () => Promise<unknown>) {
        const client = {
            zeroTrust: {
                tunnels: { cloudflared: { delete: vi.fn(remove) } },
            },
        }
        const appService = {
            getAppView: vi.fn(() =>
                Effect.succeed({
                    isActive: true,
                    name: 'main',
                    features: { dnsManagement: true, tunnelManagement: true },
                } satisfies Partial<DnsProviderAppView>)
            ),
            buildClient: vi.fn(() => Effect.succeed(client)),
            getOrResolveAccountId: vi.fn(() => Effect.succeed('account-1')),
        }
        return tunnelServiceOver(appService)
    }

    it('treats a tunnel Cloudflare no longer has as deleted', async () => {
        const service = buildAppService(() =>
            Promise.reject(
                Object.assign(new Error('Tunnel not found'), { status: 404 })
            )
        )

        await expect(run(service.deleteTunnel('p1', 'tunnel-1'))).resolves.toBe(
            true
        )
    })

    it('still fails when Cloudflare refuses for another reason', async () => {
        const service = buildAppService(() =>
            Promise.reject(new Error('permission denied'))
        )

        await expect(
            run(service.deleteTunnel('p1', 'tunnel-1'))
        ).rejects.toThrow('permission denied')
    })
})

/**
 * Tunnel detail: real connectors, ingress routes and health, with each failed source named so the
 * console can say "could not read" instead of drawing an empty healthy tunnel.
 */
describe('CloudflareTunnelService.getTunnel detail', () => {
    function buildDetail(fakes: {
        get?: () => Promise<unknown>
        connections?: () => Promise<unknown>
        configurations?: () => Promise<unknown>
    }) {
        const client = {
            zeroTrust: {
                tunnels: {
                    cloudflared: {
                        get: vi.fn(
                            fakes.get ??
                                (() =>
                                    Promise.resolve({
                                        id: 'tunnel-1',
                                        name: 'edge',
                                        status: 'healthy',
                                        tun_type: 'cfd_tunnel',
                                        created_at: '2026-12-15T09:00:00.000Z',
                                    }))
                        ),
                        connections: {
                            get: vi.fn(
                                fakes.connections ??
                                    (() =>
                                        Promise.resolve({
                                            result: [
                                                {
                                                    id: 'conn-1',
                                                    client_id: 'client-1',
                                                    colo_name: 'AMS',
                                                    client_version: '2026.1',
                                                    is_pending_reconnect: false,
                                                    opened_at:
                                                        '2026-12-15T10:00:00.000Z',
                                                    origin_ip: '203.0.113.4',
                                                },
                                                {
                                                    id: 'conn-2',
                                                    is_pending_reconnect: true,
                                                },
                                            ],
                                        }))
                            ),
                        },
                        configurations: {
                            get: vi.fn(
                                fakes.configurations ??
                                    (() =>
                                        Promise.resolve({
                                            config: {
                                                ingress: [
                                                    {
                                                        hostname:
                                                            'app.example.com',
                                                        path: '/api',
                                                        service:
                                                            'http://web:3000',
                                                    },
                                                    {
                                                        service:
                                                            'http_status:404',
                                                    },
                                                ],
                                            },
                                        }))
                            ),
                        },
                    },
                },
            },
        }
        const appService = {
            getAppView: vi.fn(() =>
                Effect.succeed({
                    isActive: true,
                    name: 'main',
                    features: { dnsManagement: true, tunnelManagement: true },
                } satisfies Partial<DnsProviderAppView>)
            ),
            buildClient: vi.fn(() => Effect.succeed(client)),
            getOrResolveAccountId: vi.fn(() => Effect.succeed('account-1')),
        }
        return { service: tunnelServiceOver(appService), client }
    }

    it('maps connectors, configured ingress routes and health; traffic is explicitly unavailable', async () => {
        const { service } = buildDetail({})
        const result = await run(service.getTunnel('p1', 'tunnel-1'))

        expect(result.error).toBeNull()
        expect(result.tunnel).toMatchObject({
            id: 'tunnel-1',
            name: 'edge',
            status: 'healthy',
        })
        expect(result.tunnel?.connections).toHaveLength(2)
        expect(result.health).toMatchObject({
            status: 'healthy',
            connections: 1,
            error: null,
        })
        expect(result.routes).toEqual([
            {
                hostname: 'app.example.com',
                path: '/api',
                service: 'http://web:3000',
            },
            { hostname: null, path: null, service: 'http_status:404' },
        ])
        expect(result.routesError).toBeNull()
        expect(result.traffic).toMatchObject({ available: false })
        expect(result.traffic.detail).toContain('traffic')
        expect(result.notChecked).toEqual(['traffic'])
    })

    it('treats a missing tunnel configuration as no routes, not a failure', async () => {
        const missing = Object.assign(
            new Error('Configuration for tunnel not found'),
            { status: 404 }
        )
        const { service } = buildDetail({
            configurations: () => Promise.reject(missing),
        })
        const result = await run(service.getTunnel('p1', 'tunnel-1'))

        expect(result.routes).toEqual([])
        expect(result.routesError).toBeNull()
        expect(result.notChecked).toEqual(['traffic'])
        expect(result.error).toBeNull()
    })

    it('names connections and routes as not checked when Cloudflare refuses those reads', async () => {
        const { service } = buildDetail({
            connections: () => Promise.reject(new Error('connections denied')),
            configurations: () => Promise.reject(new Error('routes denied')),
        })
        const result = await run(service.getTunnel('p1', 'tunnel-1'))

        expect(result.tunnel).not.toBeNull()
        expect(result.routes).toEqual([])
        expect(result.routesError).toContain('routes denied')
        expect(result.health.error).toContain('connections denied')
        expect(result.health.connections).toBe(0)
        expect(result.notChecked).toEqual(['routes', 'connections', 'traffic'])
        expect(result.error).toContain('connections denied')
    })

    it('answers a null tunnel with the provider error when the tunnel read itself fails', async () => {
        const { service } = buildDetail({
            get: () => Promise.reject(new Error('upstream exploded')),
        })
        const result = await run(service.getTunnel('p1', 'tunnel-1'))

        expect(result.tunnel).toBeNull()
        expect(result.routes).toEqual([])
        expect(result.health.status).toBe('unknown')
        expect(result.error).toContain('upstream exploded')
        expect(result.notChecked).toEqual(['routes', 'connections', 'traffic'])
    })
})
