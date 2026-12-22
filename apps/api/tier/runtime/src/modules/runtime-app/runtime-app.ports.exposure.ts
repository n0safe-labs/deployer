import { Context, Effect, Result } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import type { RuntimePortPublicationRecord } from './runtime-app.ports.rules'
import {
    buildTraefikPortHostRule,
    RUNTIME_APP_PORT_ROUTE_PRIORITY,
    RUNTIME_APP_TRAEFIK_PORT_PROVIDER,
    runtimeAppPortPublicationScopeMessage,
    traefikPortEntryPoint,
    traefikPortRouteMatchesPublicHost,
    traefikPortRouteName,
    traefikPortTargetUrl,
} from './runtime-app.ports.traefik'

export const RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY = 'ingress-provider'
export const RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH =
    'Operator → Network → Ingress (add a route from the public hostname to the workload port) or wire fleet ingress provider credentials'

export type RuntimeAppPortExposureRefusal = {
    readonly code: 'ingress_provider_unavailable'
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
}

export type RuntimeAppPortExposureRequest = {
    readonly claims: WorkloadAssertionClaims
    readonly publication: RuntimePortPublicationRecord
    readonly publicHost: string
}

export type RuntimeAppPortExposureResult =
    | {
          readonly ok: true
          readonly provider: string
          readonly routeId: string
          readonly routeName: string
      }
    | { readonly ok: false; readonly refusal: RuntimeAppPortExposureRefusal }

export type RuntimeAppPortRevokeRequest = {
    readonly claims: WorkloadAssertionClaims
    readonly publication: RuntimePortPublicationRecord
}

export type RuntimeAppPortRevokeResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly refusal: RuntimeAppPortExposureRefusal }

export type RuntimeAppPortExposureRequirements =
    TraefikRepository | TraefikConfigRefresher | DatabasePort

export type RuntimeAppPortExposureOutcome<T> =
    Promise<T> | Effect.Effect<T, never, RuntimeAppPortExposureRequirements>

export type RuntimeAppPortExposurePortShape = {
    readonly expose: (
        input: RuntimeAppPortExposureRequest
    ) => RuntimeAppPortExposureOutcome<RuntimeAppPortExposureResult>
    readonly revoke: (
        input: RuntimeAppPortRevokeRequest
    ) => RuntimeAppPortExposureOutcome<RuntimeAppPortRevokeResult>
}

function refusal(message: string): RuntimeAppPortExposureRefusal {
    return {
        code: 'ingress_provider_unavailable',
        dependency: RUNTIME_APP_PORT_EXPOSURE_DEPENDENCY,
        manualPath: RUNTIME_APP_PORT_EXPOSURE_MANUAL_PATH,
        message,
    }
}

/**
 * Injectable public port route exposure port. The live implementation writes
 * Traefik domain-route/target rows for an existing service config through the
 * shared Traefik repository and deactivates them on revoke; missing configs,
 * unsupported protocols, unroutable targets or store failures return typed
 * refusals and never fake success. Tests may provide a Promise- or
 * Effect-based fake.
 */
export class RuntimeAppPortExposurePort extends Context.Service<
    RuntimeAppPortExposurePort,
    RuntimeAppPortExposurePortShape
>()('runtime/RuntimeAppPortExposurePort') {
    static readonly live = class RuntimeAppPortExposurePortImpl implements RuntimeAppPortExposurePortShape {
        expose(
            input: RuntimeAppPortExposureRequest
        ): Effect.Effect<
            RuntimeAppPortExposureResult,
            never,
            RuntimeAppPortExposureRequirements
        > {
            return Effect.gen(function* () {
                const traefik = yield* TraefikRepository
                const refresher = yield* TraefikConfigRefresher
                const refuse = (
                    message: string
                ): RuntimeAppPortExposureResult => ({
                    ok: false,
                    refusal: refusal(message),
                })
                const { claims, publication, publicHost } = input
                const scopeError = runtimeAppPortPublicationScopeMessage(
                    claims,
                    publication
                )
                if (scopeError !== null) return refuse(scopeError)
                if (publication.protocol !== 'tcp') {
                    return refuse(
                        `Protocol '${publication.protocol}' is not supported by the HTTP Traefik ingress route; expose a TCP port or add the route manually`
                    )
                }
                const hostResult = buildTraefikPortHostRule(publicHost)
                if (!hostResult.ok) return refuse(hostResult.message)
                const targetUrl = traefikPortTargetUrl({
                    nodeId: publication.nodeId,
                    targetPort: publication.targetPort,
                })
                if (targetUrl === null) {
                    return refuse(
                        'Public port target node is not a routable hostname; add a reachable node target or route manually'
                    )
                }
                const routeName = traefikPortRouteName(publication.id)
                if (routeName === null) {
                    return refuse(
                        'Public port publication id is missing; cannot derive an ingress route name'
                    )
                }
                const serviceId =
                    typeof claims?.serviceId === 'string'
                        ? claims.serviceId.trim()
                        : ''
                if (serviceId === '') {
                    return refuse(
                        'Workload claims are missing the service scope needed to resolve a route'
                    )
                }
                const configResult = yield* Effect.result(
                    traefik.getServiceConfigByServiceId(serviceId)
                )
                if (Result.isFailure(configResult)) {
                    return refuse(
                        'Traefik ingress store failed while resolving the service route'
                    )
                }
                const config = configResult.success
                if (!config || config.isActive === false) {
                    return refuse(
                        'No active Traefik service config exists for this workload; map a domain to the service or add the route manually'
                    )
                }
                const targetsResult = yield* Effect.result(
                    traefik.getServiceTargetsByConfigId(config.id, undefined)
                )
                if (Result.isFailure(targetsResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service targets'
                    )
                }
                const existingTarget = targetsResult.success.find(
                    (target) => target.url === targetUrl
                )
                if (existingTarget) {
                    if (existingTarget.isActive === false) {
                        const reactivated = yield* Effect.result(
                            traefik.updateServiceTarget(existingTarget.id, {
                                isActive: true,
                            })
                        )
                        if (
                            Result.isFailure(reactivated) ||
                            !reactivated.success
                        ) {
                            return refuse(
                                'Traefik ingress store failed while reactivating the public port target'
                            )
                        }
                    }
                } else {
                    const createdTarget = yield* Effect.result(
                        traefik.createServiceTarget({
                            configId: config.id,
                            url: targetUrl,
                            weight: 1,
                            isActive: true,
                        })
                    )
                    if (
                        Result.isFailure(createdTarget) ||
                        !createdTarget.success
                    ) {
                        return refuse(
                            'Traefik ingress store failed while creating the public port target'
                        )
                    }
                }
                const entryPoint = traefikPortEntryPoint(publication.publicUrl)
                const routesResult = yield* Effect.result(
                    traefik.getDomainRoutesByConfigId(config.id, undefined)
                )
                if (Result.isFailure(routesResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service routes'
                    )
                }
                const existingRoute = routesResult.success.find((route) =>
                    traefikPortRouteMatchesPublicHost(route, hostResult.host)
                )
                let routeId: string
                if (existingRoute) {
                    const updated = yield* Effect.result(
                        traefik.updateDomainRoute(existingRoute.id, {
                            hostRule: hostResult.hostRule,
                            entryPoint,
                            priority: RUNTIME_APP_PORT_ROUTE_PRIORITY,
                            isActive: true,
                        })
                    )
                    if (Result.isFailure(updated) || !updated.success) {
                        return refuse(
                            'Traefik ingress store failed while updating the public port route'
                        )
                    }
                    routeId = updated.success.id
                } else {
                    const created = yield* Effect.result(
                        traefik.createDomainRoute({
                            configId: config.id,
                            hostRule: hostResult.hostRule,
                            entryPoint,
                            priority: RUNTIME_APP_PORT_ROUTE_PRIORITY,
                            isActive: true,
                        })
                    )
                    if (Result.isFailure(created) || !created.success) {
                        return refuse(
                            'Traefik ingress store failed while creating the public port route'
                        )
                    }
                    routeId = created.success.id
                }
                refresher.refresh()
                return {
                    ok: true,
                    provider: RUNTIME_APP_TRAEFIK_PORT_PROVIDER,
                    routeId,
                    routeName,
                }
            })
        }

        revoke(
            input: RuntimeAppPortRevokeRequest
        ): Effect.Effect<
            RuntimeAppPortRevokeResult,
            never,
            RuntimeAppPortExposureRequirements
        > {
            return Effect.gen(function* () {
                const traefik = yield* TraefikRepository
                const refresher = yield* TraefikConfigRefresher
                const refuse = (
                    message: string
                ): RuntimeAppPortRevokeResult => ({
                    ok: false,
                    refusal: refusal(message),
                })
                const { claims, publication } = input
                const scopeError = runtimeAppPortPublicationScopeMessage(
                    claims,
                    publication
                )
                if (scopeError !== null) return refuse(scopeError)
                if (
                    publication.ingressProvider !==
                    RUNTIME_APP_TRAEFIK_PORT_PROVIDER
                ) {
                    return refuse(
                        `Traefik ingress adapter cannot revoke routes owned by provider '${publication.ingressProvider ?? 'unknown'}'; remove the route through that provider or manually`
                    )
                }
                const routeId =
                    typeof publication.ingressRouteId === 'string'
                        ? publication.ingressRouteId.trim()
                        : ''
                if (routeId === '') {
                    return refuse(
                        'Recorded ingress route id is missing; remove the public port route manually'
                    )
                }
                const serviceId =
                    typeof claims?.serviceId === 'string'
                        ? claims.serviceId.trim()
                        : ''
                if (serviceId === '') {
                    return refuse(
                        'Workload claims are missing the service scope needed to revoke a route'
                    )
                }
                const configResult = yield* Effect.result(
                    traefik.getServiceConfigByServiceId(serviceId)
                )
                if (Result.isFailure(configResult)) {
                    return refuse(
                        'Traefik ingress store failed while resolving the service route'
                    )
                }
                const config = configResult.success
                if (!config) {
                    return { ok: true }
                }
                let changed = false
                const routesResult = yield* Effect.result(
                    traefik.getDomainRoutesByConfigId(config.id, undefined)
                )
                if (Result.isFailure(routesResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service routes'
                    )
                }
                const existingRoute = routesResult.success.find(
                    (route) => route.id === routeId
                )
                if (existingRoute) {
                    const hostResult = buildTraefikPortHostRule(
                        publication.publicHost
                    )
                    if (!hostResult.ok) {
                        return refuse(hostResult.message)
                    }
                    if (
                        !traefikPortRouteMatchesPublicHost(
                            existingRoute,
                            hostResult.host
                        )
                    ) {
                        return refuse(
                            'Recorded ingress route does not belong to this public host; remove the route manually'
                        )
                    }
                    if (existingRoute.isActive !== false) {
                        const updated = yield* Effect.result(
                            traefik.updateDomainRoute(existingRoute.id, {
                                isActive: false,
                            })
                        )
                        if (Result.isFailure(updated)) {
                            return refuse(
                                'Traefik ingress store failed while deactivating the public port route'
                            )
                        }
                        if (updated.success) changed = true
                    }
                }
                const targetUrl = traefikPortTargetUrl({
                    nodeId: publication.nodeId,
                    targetPort: publication.targetPort,
                })
                if (targetUrl !== null) {
                    const targetsResult = yield* Effect.result(
                        traefik.getServiceTargetsByConfigId(
                            config.id,
                            undefined
                        )
                    )
                    if (Result.isFailure(targetsResult)) {
                        return refuse(
                            'Traefik ingress store failed while reading the service targets'
                        )
                    }
                    for (const target of targetsResult.success) {
                        if (
                            target.url !== targetUrl ||
                            target.isActive === false
                        ) {
                            continue
                        }
                        const updated = yield* Effect.result(
                            traefik.updateServiceTarget(target.id, {
                                isActive: false,
                            })
                        )
                        if (Result.isFailure(updated)) {
                            return refuse(
                                'Traefik ingress store failed while deactivating the public port target'
                            )
                        }
                        if (updated.success) changed = true
                    }
                }
                if (changed) refresher.refresh()
                return { ok: true }
            })
        }
    }
}
