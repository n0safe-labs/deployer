import { Effect } from 'effect'

import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'

import type {
    DomainRoutingShape,
    ResolvedServiceUrl,
} from '@/core/ports/domain-routing.port'

const normalizeBasePath = (basePath: string): string => {
    const trimmed = basePath.trim()
    if (!trimmed || trimmed === '/') return ''
    return `/${trimmed.replace(/^\/+/, '').replace(/\/+$/, '')}`
}

const extractHostFromRule = (hostRule: string): string | null =>
    /^Host\(`(.+)`\)$/.exec(hostRule.trim())?.[1] ?? null

/**
 * Fleet's domain routing over project's peer contract and its own Traefik tables.
 *
 * Project owns the domain mappings, so URLs are read through
 * `projectInternalReadsContract.serviceDomainUrls`; Traefik route rows are fleet's.
 */
export class FleetDomainRoutingService {
    static readonly live = class FleetDomainRoutingServiceImpl implements DomainRoutingShape {
        constructor(private readonly peer?: PeerReads) {}

        resolveServiceUrls(
            serviceId: string
        ): ReturnType<DomainRoutingShape['resolveServiceUrls']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { urls } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceDomainUrls({ serviceId })
                )
                return urls.map((row): ResolvedServiceUrl => {
                    const subdomain = row.subdomain?.trim()
                        ? row.subdomain.trim()
                        : null
                    const basePath = row.basePath?.trim()
                        ? normalizeBasePath(row.basePath)
                        : null
                    const host = subdomain
                        ? `${subdomain}.${row.domain}`
                        : row.domain
                    return {
                        mappingId: row.id,
                        host,
                        domain: row.domain,
                        subdomain,
                        basePath,
                        fullUrl: `https://${host}${basePath ?? ''}`,
                        isPrimary: row.isPrimary,
                        sslEnabled: row.sslEnabled,
                        sslProvider:
                            row.sslProvider === 'custom' ||
                            row.sslProvider === 'none'
                                ? row.sslProvider
                                : 'letsencrypt',
                    }
                })
            })
        }

        addPreviewRoute(
            serviceId: string,
            host: string,
            options?: { sslEnabled?: boolean }
        ): ReturnType<DomainRoutingShape['addPreviewRoute']> {
            return Effect.gen(function* () {
                const traefikRepository = yield* TraefikRepository

                const found =
                    yield* traefikRepository.getServiceConfigByServiceId(
                        serviceId
                    )
                if (!found) {
                    // Stable routes not yet synced: create a minimal config so the preview route has a home.
                    const domain = host.includes('.')
                        ? host.split('.').slice(-2).join('.')
                        : host
                    const subdomain = host.includes('.')
                        ? host.split('.').slice(0, -2).join('.')
                        : undefined
                    const created =
                        yield* traefikRepository.createServiceConfig({
                            serviceId,
                            domain,
                            subdomain,
                            port: 80,
                            sslEnabled: options?.sslEnabled ?? true,
                            sslProvider: 'letsencrypt',
                            pathPrefix: '/',
                            isActive: true,
                        })
                    if (!created) return null
                }
                const config =
                    yield* traefikRepository.getServiceConfigByServiceId(
                        serviceId
                    )
                if (!config) return null

                const routes =
                    yield* traefikRepository.getDomainRoutesByConfigId(
                        config.id,
                        undefined
                    )
                const existing = routes.find(
                    (r) => extractHostFromRule(r.hostRule) === host
                )
                if (existing) {
                    yield* traefikRepository.updateDomainRoute(existing.id, {
                        isActive: true,
                        entryPoint: 'websecure',
                        priority: 50,
                    })
                    return { configId: config.id, routeId: existing.id }
                }
                const route = yield* traefikRepository.createDomainRoute({
                    configId: config.id,
                    hostRule: `Host(\`${host}\`)`,
                    entryPoint: 'websecure',
                    priority: 50,
                    isActive: true,
                })
                return route
                    ? { configId: config.id, routeId: route.id }
                    : null
            })
        }

        removePreviewRoute(
            serviceId: string,
            host: string
        ): ReturnType<DomainRoutingShape['removePreviewRoute']> {
            return Effect.gen(function* () {
                const traefikRepository = yield* TraefikRepository

                const config =
                    yield* traefikRepository.getServiceConfigByServiceId(
                        serviceId
                    )
                if (!config) return false
                const routes =
                    yield* traefikRepository.getDomainRoutesByConfigId(
                        config.id,
                        undefined
                    )
                const target = routes.find(
                    (r) => extractHostFromRule(r.hostRule) === host
                )
                if (!target) return false
                yield* traefikRepository.updateDomainRoute(target.id, {
                    isActive: false,
                })
                return true
            })
        }
    }
}
