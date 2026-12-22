import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type { TraefikRepositoryShape } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import type { TraefikConfigRefresherShape } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import {
    RuntimeAppHostnameRoutePort,
    type RuntimeAppHostnameRouteRequirements,
} from './runtime-app.network.hostname-port'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc-1',
    deploymentId: 'dep-1',
    node: 'node_a',
    projectId: 'proj-1',
    organizationId: 'org-1',
    environment: 'production',
    environmentId: 'env-1',
    scopes: ['network.read', 'network.manage'],
    act: 'node-agent',
    jti: 'jti-1',
    requestId: 'req-1',
    traceparent: null,
    iat: 1,
    exp: 2,
}

type ConfigRow = {
    id: string
    serviceId: string
    isActive: boolean | null
    port: number
}

type TargetRow = {
    id: string
    configId: string
    url: string
    weight: number
    isActive: boolean | null
}

type RouteRow = {
    id: string
    configId: string
    hostRule: string
    pathRule: string | null
    entryPoint: string | null
    priority: number | null
    isActive: boolean | null
}

class TraefikMemory {
    configs = new Map<string, ConfigRow>()
    targets = new Map<string, TargetRow[]>()
    routes = new Map<string, RouteRow[]>()
    createdRoutes: Record<string, unknown>[] = []
    updatedRoutes: { id: string; patch: Record<string, unknown> }[] = []
    failMethods = new Set<string>()
    private nextRouteId = 0

    constructor() {
        this.routes.set('cfg-1', [])
        this.targets.set('cfg-1', [])
    }

    private failIf(
        method: string
    ): Effect.Effect<never, StorageFailure> | null {
        if (!this.failMethods.has(method)) return null
        return Effect.fail(
            new StorageFailure({ cause: new Error('traefik db down') })
        )
    }

    repository = (): TraefikRepositoryShape =>
        ({
            getServiceConfigByServiceId: (serviceId: string) => {
                const failure = this.failIf('getServiceConfigByServiceId')
                if (failure) return failure
                return Effect.succeed(
                    [...this.configs.values()].find(
                        (config) => config.serviceId === serviceId
                    )
                )
            },
            getServiceTargetsByConfigId: (
                configId: string,
                isActive?: boolean
            ) => {
                const failure = this.failIf('getServiceTargetsByConfigId')
                if (failure) return failure
                return Effect.succeed(
                    (this.targets.get(configId) ?? []).filter(
                        (target) =>
                            isActive === undefined ||
                            target.isActive === isActive
                    )
                )
            },
            getDomainRoutesByConfigId: (
                configId: string,
                isActive?: boolean
            ) => {
                const failure = this.failIf('getDomainRoutesByConfigId')
                if (failure) return failure
                return Effect.succeed(
                    (this.routes.get(configId) ?? []).filter(
                        (route) =>
                            isActive === undefined ||
                            route.isActive === isActive
                    )
                )
            },
            createDomainRoute: (input: Record<string, unknown>) => {
                const failure = this.failIf('createDomainRoute')
                if (failure) return failure
                this.createdRoutes.push(input)
                const id = `route-${String(++this.nextRouteId)}`
                const route: RouteRow = {
                    id,
                    configId: String(input.configId),
                    hostRule: String(input.hostRule),
                    pathRule:
                        typeof input.pathRule === 'string'
                            ? input.pathRule
                            : null,
                    entryPoint:
                        typeof input.entryPoint === 'string'
                            ? input.entryPoint
                            : null,
                    priority:
                        typeof input.priority === 'number' ? input.priority : 1,
                    isActive: input.isActive !== false,
                }
                this.routes.set(route.configId, [
                    ...(this.routes.get(route.configId) ?? []),
                    route,
                ])
                return Effect.succeed(route)
            },
            updateDomainRoute: (id: string, patch: Record<string, unknown>) => {
                const failure = this.failIf('updateDomainRoute')
                if (failure) return failure
                this.updatedRoutes.push({ id, patch })
                for (const [configId, routes] of this.routes) {
                    const index = routes.findIndex((route) => route.id === id)
                    if (index < 0) continue
                    const current = routes[index]
                    if (current === undefined) continue
                    const next = {
                        ...current,
                        ...patch,
                    }
                    const copied = [...routes]
                    copied[index] = next
                    this.routes.set(configId, copied)
                    return Effect.succeed(next)
                }
                return Effect.succeed(undefined)
            },
        }) as unknown as TraefikRepositoryShape
}

function harness(options: { readonly env?: Record<string, string> } = {}) {
    const state = new TraefikMemory()
    let refreshes = 0
    const refresher: TraefikConfigRefresherShape = {
        refresh: () => {
            refreshes += 1
        },
    }
    const port = new RuntimeAppHostnameRoutePort.live(options.env ?? {})
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppHostnameRouteRequirements>
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(TraefikRepository, state.repository()),
                Effect.provideService(TraefikConfigRefresher, refresher),
                Effect.provideService(DatabasePort, {} as never)
            ) as Effect.Effect<A>
        )
    state.configs.set('cfg-1', {
        id: 'cfg-1',
        serviceId: claims.serviceId,
        isActive: true,
        port: 8080,
    })
    state.targets.set('cfg-1', [
        {
            id: 'target-1',
            configId: 'cfg-1',
            url: 'http://container:8080',
            weight: 1,
            isActive: true,
        },
    ])
    return {
        state,
        port,
        run,
        refreshes: () => refreshes,
    }
}

describe('RuntimeAppHostnameRoutePort (Traefik adapter)', () => {
    it('creates an active domain route for an existing service config and target', async () => {
        const h = harness()
        const result = await h.run(
            h.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'App.Example.com',
                pathPrefix: '/app',
                scheme: 'https',
            })
        )
        expect(result).toEqual({
            ok: true,
            provider: 'traefik',
            ref: 'cfg-1:route-1',
        })
        expect(h.state.createdRoutes).toEqual([
            {
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: 'PathPrefix(`/app`)',
                entryPoint: 'websecure',
                priority: 1004,
                isActive: true,
            },
        ])
        expect(h.state.routes.get('cfg-1')).toEqual([
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: 'PathPrefix(`/app`)',
                entryPoint: 'websecure',
                priority: 1004,
                isActive: true,
            },
        ])
        expect(h.refreshes()).toBe(1)
    })

    it('uses the web entry point and full-host priority for http root routes', async () => {
        const h = harness()
        const result = await h.run(
            h.port.applyHostnameRoute({
                claims,
                recordId: 'record-2',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'http',
            })
        )
        expect(result.ok).toBe(true)
        expect(h.state.createdRoutes[0]).toMatchObject({
            hostRule: 'Host(`app.example.com`)',
            entryPoint: 'web',
            priority: 100,
            isActive: true,
        })
        expect(h.state.createdRoutes[0]?.pathRule).toBeUndefined()
    })

    it('updates and reactivates an existing matching route instead of duplicating it', async () => {
        const h = harness()
        h.state.routes.set('cfg-1', [
            {
                id: 'route-existing',
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: 'PathPrefix(`/app`)',
                entryPoint: 'web',
                priority: 10,
                isActive: false,
            },
        ])
        const result = await h.run(
            h.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
            })
        )
        expect(result).toEqual({
            ok: true,
            provider: 'traefik',
            ref: 'cfg-1:route-existing',
        })
        expect(h.state.createdRoutes).toEqual([])
        expect(h.state.updatedRoutes).toEqual([
            {
                id: 'route-existing',
                patch: {
                    hostRule: 'Host(`app.example.com`)',
                    entryPoint: 'websecure',
                    priority: 1004,
                    isActive: true,
                },
            },
        ])
        expect(h.refreshes()).toBe(1)
    })

    it('refuses with typed refusals when config, active target or store is missing', async () => {
        const missingConfig = harness()
        missingConfig.state.configs.clear()
        const noConfig = await missingConfig.run(
            missingConfig.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(noConfig).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                dependency: 'project-domain-manager',
                manualPath: expect.stringContaining('Networking'),
                message: expect.stringContaining(
                    'No active Traefik service config'
                ),
            },
        })
        expect(missingConfig.state.createdRoutes).toEqual([])
        expect(missingConfig.refreshes()).toBe(0)

        const inactiveConfig = harness()
        inactiveConfig.state.configs.get('cfg-1')!.isActive = false
        const inactive = await inactiveConfig.run(
            inactiveConfig.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(inactive).toMatchObject({ ok: false })

        const noTarget = harness({
            env: { RUNTIME_APP_HOSTNAME_ROUTE_PROVIDER: 'fleet-ingress' },
        })
        noTarget.state.targets.set('cfg-1', [
            {
                id: 'target-inactive',
                configId: 'cfg-1',
                url: 'http://container:8080',
                weight: 1,
                isActive: false,
            },
        ])
        const targetRefusal = await noTarget.run(
            noTarget.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(targetRefusal).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                dependency: 'fleet-ingress',
                message: expect.stringContaining('active target'),
            },
        })

        const failing = harness()
        failing.state.failMethods.add('createDomainRoute')
        const storeRefusal = await failing.run(
            failing.port.applyHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
            })
        )
        expect(storeRefusal).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                message: expect.stringContaining('store failed'),
            },
        })
        expect(failing.refreshes()).toBe(0)
    })

    it('removes a route by deactivating the persisted row and refreshing ingress', async () => {
        const h = harness()
        h.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: 'PathPrefix(`/app`)',
                entryPoint: 'websecure',
                priority: 1004,
                isActive: true,
            },
        ])
        const result = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-1',
            })
        )
        expect(result).toEqual({ ok: true })
        expect(h.state.updatedRoutes).toEqual([
            { id: 'route-1', patch: { isActive: false } },
        ])
        expect(h.state.routes.get('cfg-1')?.[0]?.isActive).toBe(false)
        expect(h.refreshes()).toBe(1)

        const again = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-1',
            })
        )
        expect(again).toEqual({ ok: true })
        expect(h.state.updatedRoutes).toHaveLength(1)
        expect(h.refreshes()).toBe(1)
    })

    it('is idempotent when the route/config is already gone and refuses malformed or mismatched refs', async () => {
        const h = harness()
        h.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: 'PathPrefix(`/app`)',
                entryPoint: 'websecure',
                priority: 1004,
                isActive: true,
            },
        ])
        const missingRoute = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-missing',
            })
        )
        expect(missingRoute).toEqual({ ok: true })

        const malformed = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'not-a-ref',
            })
        )
        expect(malformed).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                dependency: 'project-domain-manager',
            },
        })

        const wrongProvider = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'fleet-ingress',
                ref: 'cfg-1:route-1',
            })
        )
        expect(wrongProvider).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                message: expect.stringContaining('cannot remove'),
            },
        })

        const wrongHost = await h.run(
            h.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'other.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-1',
            })
        )
        expect(wrongHost).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                message: expect.stringContaining('does not match'),
            },
        })
        expect(h.state.updatedRoutes).toEqual([])
        expect(h.refreshes()).toBe(0)

        const goneConfig = harness()
        goneConfig.state.configs.clear()
        expect(
            await goneConfig.run(
                goneConfig.port.removeHostnameRoute({
                    claims,
                    recordId: 'record-1',
                    host: 'app.example.com',
                    pathPrefix: '/app',
                    scheme: 'https',
                    provider: 'traefik',
                    ref: 'cfg-1:route-1',
                })
            )
        ).toEqual({ ok: true })
        expect(goneConfig.state.updatedRoutes).toEqual([])
    })

    it('refuses a ref owned by another service scope and store failures on removal', async () => {
        const h = harness()
        h.state.configs.set('cfg-other', {
            id: 'cfg-other',
            serviceId: 'svc-other',
            isActive: true,
            port: 8080,
        })
        h.state.routes.set('cfg-other', [
            {
                id: 'route-other',
                configId: 'cfg-other',
                hostRule: 'Host(`other.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 100,
                isActive: true,
            },
        ])
        const otherClaims = { ...claims, serviceId: 'svc-other' }
        const crossScope = await h.run(
            h.port.removeHostnameRoute({
                claims: otherClaims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/app',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-1',
            })
        )
        expect(crossScope).toMatchObject({
            ok: false,
            refusal: { code: 'hostname_routing_unavailable' },
        })
        expect(h.state.routes.get('cfg-other')?.[0]?.isActive).toBe(true)
        expect(h.state.updatedRoutes).toEqual([])

        const failing = harness()
        failing.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`app.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 100,
                isActive: true,
            },
        ])
        failing.state.failMethods.add('updateDomainRoute')
        const storeRefusal = await failing.run(
            failing.port.removeHostnameRoute({
                claims,
                recordId: 'record-1',
                host: 'app.example.com',
                pathPrefix: '/',
                scheme: 'https',
                provider: 'traefik',
                ref: 'cfg-1:route-1',
            })
        )
        expect(storeRefusal).toMatchObject({
            ok: false,
            refusal: {
                code: 'hostname_routing_unavailable',
                message: expect.stringContaining('store failed'),
            },
        })
    })
})
