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
    RuntimeAppPortExposurePort,
    type RuntimeAppPortExposureRequirements,
} from './runtime-app.ports.exposure'

import type { RuntimePortPublicationRecord } from './runtime-app.ports.rules'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: 'svc-1',
    deploymentId: 'dep-1',
    node: 'node-1',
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

type RouteRow = {
    id: string
    configId: string
    hostRule: string
    pathRule: string | null
    entryPoint: string | null
    priority: number | null
    isActive: boolean | null
}

type TargetRow = {
    id: string
    configId: string
    url: string
    weight: number
    isActive: boolean | null
}

class TraefikMemory {
    configs = new Map<string, ConfigRow>()
    routes = new Map<string, RouteRow[]>()
    targets = new Map<string, TargetRow[]>()
    createdRoutes: Record<string, unknown>[] = []
    updatedRoutes: { id: string; patch: Record<string, unknown> }[] = []
    createdTargets: Record<string, unknown>[] = []
    updatedTargets: { id: string; patch: Record<string, unknown> }[] = []
    failMethods = new Set<string>()
    private nextRouteId = 0
    private nextTargetId = 0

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
            createDomainRoute: (input: Record<string, unknown>) => {
                const failure = this.failIf('createDomainRoute')
                if (failure) return failure
                this.createdRoutes.push(input)
                const id = `port-route-${String(++this.nextRouteId)}`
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
            createServiceTarget: (input: Record<string, unknown>) => {
                const failure = this.failIf('createServiceTarget')
                if (failure) return failure
                this.createdTargets.push(input)
                const id = `target-${String(++this.nextTargetId)}`
                const target: TargetRow = {
                    id,
                    configId: String(input.configId),
                    url: String(input.url),
                    weight: typeof input.weight === 'number' ? input.weight : 1,
                    isActive: input.isActive !== false,
                }
                this.targets.set(target.configId, [
                    ...(this.targets.get(target.configId) ?? []),
                    target,
                ])
                return Effect.succeed(target)
            },
            updateServiceTarget: (
                id: string,
                patch: Record<string, unknown>
            ) => {
                const failure = this.failIf('updateServiceTarget')
                if (failure) return failure
                this.updatedTargets.push({ id, patch })
                for (const [configId, targets] of this.targets) {
                    const index = targets.findIndex(
                        (target) => target.id === id
                    )
                    if (index < 0) continue
                    const current = targets[index]
                    if (current === undefined) continue
                    const next = {
                        ...current,
                        ...patch,
                    }
                    const copied = [...targets]
                    copied[index] = next
                    this.targets.set(configId, copied)
                    return Effect.succeed(next)
                }
                return Effect.succeed(undefined)
            },
        }) as unknown as TraefikRepositoryShape
}

function publication(
    overrides: Partial<RuntimePortPublicationRecord> = {}
): RuntimePortPublicationRecord {
    return {
        id: 'pub-1',
        organizationId: claims.organizationId,
        projectId: claims.projectId,
        environmentId: claims.environmentId,
        environment: claims.environment,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        workloadId: claims.sub,
        nodeId: 'node-1',
        portLeaseId: 'lease-1',
        processId: null,
        sidecarId: null,
        targetPort: 8080,
        protocol: 'tcp',
        publicHost: 'pub.example.com',
        publicPort: 20000,
        publicUrl: 'https://pub.example.com:20000',
        status: 'allocated',
        ingressProvider: null,
        ingressRouteId: null,
        ingressRouteName: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        routeRevokedAt: null,
        revokeRefusalCode: null,
        revokeDependency: null,
        revokeManualPath: null,
        expiresAt: null,
        releasedAt: null,
        idempotencyKey: null,
        requestFingerprint: null,
        metadata: {},
        createdAt: new Date('2026-01-05T00:00:00.000Z'),
        updatedAt: new Date('2026-01-05T00:00:00.000Z'),
        ...overrides,
    }
}

function harness() {
    const state = new TraefikMemory()
    let refreshes = 0
    const refresher: TraefikConfigRefresherShape = {
        refresh: () => {
            refreshes += 1
        },
    }
    const port = new RuntimeAppPortExposurePort.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppPortExposureRequirements>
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
    return {
        state,
        port,
        run,
        refreshes: () => refreshes,
    }
}

describe('RuntimeAppPortExposurePort (Traefik adapter)', () => {
    it('exposes a TCP public port by creating a target and active host route', async () => {
        const h = harness()
        const result = await h.run(
            h.port.expose({
                claims,
                publication: publication(),
                publicHost: 'pub.example.com',
            })
        )
        expect(result).toEqual({
            ok: true,
            provider: 'traefik',
            routeId: 'port-route-1',
            routeName: 'runtime-port-pub-1',
        })
        expect(h.state.createdTargets).toEqual([
            {
                configId: 'cfg-1',
                url: 'http://node-1:8080',
                weight: 1,
                isActive: true,
            },
        ])
        expect(h.state.createdRoutes).toEqual([
            {
                configId: 'cfg-1',
                hostRule: 'Host(`pub.example.com`)',
                entryPoint: 'websecure',
                priority: 200,
                isActive: true,
            },
        ])
        expect(h.refreshes()).toBe(1)
    })

    it('reuses and reactivates matching target/route rows and uses the web entry point for http URLs', async () => {
        const h = harness()
        h.state.targets.set('cfg-1', [
            {
                id: 'target-existing',
                configId: 'cfg-1',
                url: 'http://node-1:8080',
                weight: 1,
                isActive: false,
            },
        ])
        h.state.routes.set('cfg-1', [
            {
                id: 'route-existing',
                configId: 'cfg-1',
                hostRule: 'Host(`pub.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 10,
                isActive: false,
            },
        ])
        const result = await h.run(
            h.port.expose({
                claims,
                publication: publication({
                    publicUrl: 'http://pub.example.com:20000',
                }),
                publicHost: 'pub.example.com',
            })
        )
        expect(result).toEqual({
            ok: true,
            provider: 'traefik',
            routeId: 'route-existing',
            routeName: 'runtime-port-pub-1',
        })
        expect(h.state.createdRoutes).toEqual([])
        expect(h.state.createdTargets).toEqual([])
        expect(h.state.updatedTargets).toEqual([
            { id: 'target-existing', patch: { isActive: true } },
        ])
        expect(h.state.updatedRoutes).toEqual([
            {
                id: 'route-existing',
                patch: {
                    hostRule: 'Host(`pub.example.com`)',
                    entryPoint: 'web',
                    priority: 200,
                    isActive: true,
                },
            },
        ])
        expect(h.refreshes()).toBe(1)
    })

    it('refuses missing configs, unsupported protocols, invalid hosts/targets, scope mismatches and store failures', async () => {
        const missing = harness()
        missing.state.configs.clear()
        expect(
            await missing.run(
                missing.port.expose({
                    claims,
                    publication: publication(),
                    publicHost: 'pub.example.com',
                })
            )
        ).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                dependency: 'ingress-provider',
                manualPath: expect.stringContaining('Ingress'),
                message: expect.stringContaining(
                    'No active Traefik service config'
                ),
            },
        })
        expect(missing.state.createdRoutes).toEqual([])
        expect(missing.state.createdTargets).toEqual([])

        const inactive = harness()
        inactive.state.configs.get('cfg-1')!.isActive = false
        expect(
            await inactive.run(
                inactive.port.expose({
                    claims,
                    publication: publication(),
                    publicHost: 'pub.example.com',
                })
            )
        ).toMatchObject({ ok: false })

        const udp = harness()
        const udpResult = await udp.run(
            udp.port.expose({
                claims,
                publication: publication({ protocol: 'udp' }),
                publicHost: 'pub.example.com',
            })
        )
        expect(udpResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                dependency: 'ingress-provider',
                message: expect.stringContaining('not supported'),
            },
        })
        expect(udp.state.createdRoutes).toEqual([])
        expect(udp.state.createdTargets).toEqual([])

        const badTarget = harness()
        const badTargetResult = await badTarget.run(
            badTarget.port.expose({
                claims,
                publication: publication({ nodeId: 'http://bad/path' }),
                publicHost: 'pub.example.com',
            })
        )
        expect(badTargetResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('target node'),
            },
        })

        const badHost = harness()
        const badHostResult = await badHost.run(
            badHost.port.expose({
                claims,
                publication: publication(),
                publicHost: 'bad host',
            })
        )
        expect(badHostResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('Public host'),
            },
        })

        const foreign = harness()
        const foreignResult = await foreign.run(
            foreign.port.expose({
                claims: { ...claims, organizationId: 'org-other' },
                publication: publication(),
                publicHost: 'pub.example.com',
            })
        )
        expect(foreignResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('scope does not match'),
            },
        })
        expect(foreign.state.createdRoutes).toEqual([])

        const failing = harness()
        failing.state.failMethods.add('createServiceTarget')
        const failingResult = await failing.run(
            failing.port.expose({
                claims,
                publication: publication(),
                publicHost: 'pub.example.com',
            })
        )
        expect(failingResult).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('store failed'),
            },
        })
        expect(failing.state.createdRoutes).toEqual([])
        expect(failing.refreshes()).toBe(0)
    })

    it('revokes a route by deactivating the route and target rows', async () => {
        const h = harness()
        h.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`pub.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 200,
                isActive: true,
            },
        ])
        h.state.targets.set('cfg-1', [
            {
                id: 'target-1',
                configId: 'cfg-1',
                url: 'http://node-1:8080',
                weight: 1,
                isActive: true,
            },
        ])
        const exposed = publication({
            status: 'exposed',
            ingressProvider: 'traefik',
            ingressRouteId: 'route-1',
            ingressRouteName: 'runtime-port-pub-1',
        })
        const result = await h.run(
            h.port.revoke({ claims, publication: exposed })
        )
        expect(result).toEqual({ ok: true })
        expect(h.state.updatedRoutes).toEqual([
            { id: 'route-1', patch: { isActive: false } },
        ])
        expect(h.state.updatedTargets).toEqual([
            { id: 'target-1', patch: { isActive: false } },
        ])
        expect(h.state.routes.get('cfg-1')?.[0]?.isActive).toBe(false)
        expect(h.state.targets.get('cfg-1')?.[0]?.isActive).toBe(false)
        expect(h.refreshes()).toBe(1)
    })

    it('refuses malformed revocations and idempotently succeeds when the route/config is gone', async () => {
        const h = harness()
        h.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`pub.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 200,
                isActive: true,
            },
        ])
        const base = publication({
            status: 'exposed',
            ingressProvider: 'traefik',
            ingressRouteId: 'route-1',
            ingressRouteName: 'runtime-port-pub-1',
        })

        const wrongProvider = await h.run(
            h.port.revoke({
                claims,
                publication: { ...base, ingressProvider: 'other' },
            })
        )
        expect(wrongProvider).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('cannot revoke'),
            },
        })

        const missingRouteId = await h.run(
            h.port.revoke({
                claims,
                publication: { ...base, ingressRouteId: null },
            })
        )
        expect(missingRouteId).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('route id is missing'),
            },
        })

        const scopeMismatch = await h.run(
            h.port.revoke({
                claims: { ...claims, serviceId: 'svc-other' },
                publication: base,
            })
        )
        expect(scopeMismatch).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('scope does not match'),
            },
        })

        const wrongHost = await h.run(
            h.port.revoke({
                claims,
                publication: { ...base, publicHost: 'other.example.com' },
            })
        )
        expect(wrongHost).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('does not belong'),
            },
        })
        expect(h.state.updatedRoutes).toEqual([])
        expect(h.refreshes()).toBe(0)

        const missingRoute = await h.run(
            h.port.revoke({
                claims,
                publication: { ...base, ingressRouteId: 'route-missing' },
            })
        )
        expect(missingRoute).toEqual({ ok: true })
        expect(h.state.updatedRoutes).toEqual([])

        const goneConfig = harness()
        goneConfig.state.configs.clear()
        expect(
            await goneConfig.run(
                goneConfig.port.revoke({ claims, publication: base })
            )
        ).toEqual({ ok: true })
        expect(goneConfig.state.updatedRoutes).toEqual([])
        expect(goneConfig.refreshes()).toBe(0)

        const failing = harness()
        failing.state.routes.set('cfg-1', [
            {
                id: 'route-1',
                configId: 'cfg-1',
                hostRule: 'Host(`pub.example.com`)',
                pathRule: null,
                entryPoint: 'websecure',
                priority: 200,
                isActive: true,
            },
        ])
        failing.state.failMethods.add('updateDomainRoute')
        const storeRefusal = await failing.run(
            failing.port.revoke({ claims, publication: base })
        )
        expect(storeRefusal).toMatchObject({
            ok: false,
            refusal: {
                code: 'ingress_provider_unavailable',
                message: expect.stringContaining('store failed'),
            },
        })
    })
})
