import { Context, Effect } from 'effect'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import { StatusCheckTargets } from '@/modules/status-checks/services/status-check-targets.service'

import {
    buildDeclaredProbeUrl,
    joinProbePath,
    selectServiceHealthTarget,
    type ServiceHealthProbeTarget,
    type ServiceHealthTargetDeclaration,
} from '../service-health.model'

import type { ServiceHealthServiceRow } from '../repositories/service-health.repository'

/**
 * Where a service is reachable for the health probe.
 *
 * ── WHY THE DECLARED FIELDS ARE ONLY A HINT ─────────────────────────────────
 * `health_check_host` defaults to `127.0.0.1`: it names the service from INSIDE its
 * container, which is not an address fleet can reach and must never treat as a probe
 * target. A declared public host is used as a URL; everything else falls back to the
 * verified public custom-domain route the status checker already resolves
 * (`StatusCheckTargets`), with the declared health path appended to the route's base
 * path. A service with neither gets a CONTAINER target: the node-agent runs the probe
 * where the service runs, so a private service is no longer skipped.
 *
 * ── WHY THE STATUS CHECKER'S RESOLVER IS REUSED ─────────────────────────────
 * It reads `PlatformRoutesSource` — the ingress's own statement of which verified public
 * host reaches which live container. Re-implementing that from project tables would be a
 * second opinion. `StatusChecksModule` is deliberately NOT imported (that would
 * instantiate a second status scheduler); this module provides the resolver class
 * directly, and `CorePlatformIngressModule` supplies `PlatformRoutesSource`.
 */

export type ServiceHealthTargetSource = 'declared' | 'published'

/** Kept as the module's public name; the shape now includes the private lane. */
export type ServiceHealthTarget = ServiceHealthProbeTarget

export type ServiceHealthTargetsShape = {
    readonly resolve: (
        services: readonly ServiceHealthServiceRow[]
    ) => Effect.Effect<
        ReadonlyMap<string, ServiceHealthTarget>,
        never,
        StatusCheckTargets | PlatformRoutesSource | DatabasePort
    >
}

const hasCommandProbe = (service: ServiceHealthServiceRow): boolean =>
    (service.healthCheckCommand ?? '').trim() !== ''

const declarationOf = (
    service: ServiceHealthServiceRow
): ServiceHealthTargetDeclaration => ({
    healthCheckCommand: service.healthCheckCommand,
    healthCheckPath: service.healthCheckPath,
    healthCheckMethod: service.healthCheckMethod,
    healthCheckScheme: service.healthCheckScheme,
    healthCheckHost: service.healthCheckHost,
    healthCheckPort: service.healthCheckPort,
    port: service.port,
})

export class ServiceHealthTargets extends Context.Service<
    ServiceHealthTargets,
    ServiceHealthTargetsShape
>()('fleet/ServiceHealthTargets') {
    static readonly live = class ServiceHealthTargetsImpl implements ServiceHealthTargetsShape {
        resolve(
            services: readonly ServiceHealthServiceRow[]
        ): ReturnType<ServiceHealthTargetsShape['resolve']> {
            return Effect.gen({ self: this }, function* () {
                const published = yield* StatusCheckTargets
                const targets = new Map<string, ServiceHealthTarget>()
                const needingRoute: ServiceHealthServiceRow[] = []

                for (const service of services) {
                    if (
                        hasCommandProbe(service) ||
                        buildDeclaredProbeUrl({
                            scheme: service.healthCheckScheme,
                            host: service.healthCheckHost,
                            port: service.healthCheckPort,
                            path: service.healthCheckPath,
                        }) !== null
                    ) {
                        const target = selectServiceHealthTarget(
                            declarationOf(service),
                            null
                        )
                        if (target !== null) targets.set(service.id, target)
                        continue
                    }
                    needingRoute.push(service)
                }

                if (needingRoute.length === 0) return targets

                const resolution = yield* published.resolve(
                    needingRoute.map((service) => service.id)
                )
                for (const service of needingRoute) {
                    const route = resolution.targets.get(service.id)
                    let publishedUrl: string | null = null
                    if (route !== undefined) {
                        const path = joinProbePath(
                            route.path,
                            service.healthCheckPath
                        )
                        if (path === null) {
                            yield* Effect.logDebug(
                                `Service health target for ${service.id} has an unusable declared path; falling back to the container probe.`
                            )
                        } else {
                            // A published custom-domain route is always TLS.
                            publishedUrl = `https://${route.host}${path}`
                        }
                    }
                    const target = selectServiceHealthTarget(
                        declarationOf(service),
                        publishedUrl
                    )
                    if (target === null) {
                        yield* Effect.logDebug(
                            `Service health target for ${service.id} has an unusable probe declaration; skipped.`
                        )
                        continue
                    }
                    targets.set(service.id, target)
                }
                return targets
            })
        }
    }
}
