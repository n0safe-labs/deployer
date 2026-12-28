import { Context, Effect } from 'effect'

import { DomainRoutingFailure } from '@deployer/shared/core/modules/domain/errors/index'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import { TraefikSyncService } from '@deployer/shared/core/modules/traefik/services/traefik-sync/traefik-sync.service'
import { TraefikVariableResolverService } from '@deployer/shared/core/modules/traefik/services/traefik-variable-resolver.service'
import { TraefikService } from '@deployer/shared/core/modules/traefik/services/traefik.service'

export type IngressResolvedServiceUrl = {
    mappingId: string
    host: string
    domain: string
    subdomain: string | null
    basePath: string | null
    fullUrl: string
    isPrimary: boolean
    sslEnabled: boolean
    sslProvider: 'letsencrypt' | 'custom' | 'none'
}

export type IngressRouteSyncResult = {
    success: boolean
    reason?: string
    urls: IngressResolvedServiceUrl[]
    primaryUrl: string | null
    configId?: string
}

export type IngressSyncServiceRoutesInput = {
    readonly serviceId: string
    readonly options?: {
        readonly port?: number | undefined
        readonly healthCheckPath?: string | null | undefined
    }
}

export type IngressProvisionTlsCertificateInput = {
    readonly serviceId: string
}

export type IngressProvisionTlsCertificateResult = {
    provisioned: boolean
    host: string | null
    reason?: string
}

export type IngressCreateServiceConfigurationInput = {
    readonly serviceId: string
    readonly domain: string
    readonly subdomain: string
    readonly port: number
    readonly sslEnabled: boolean
    readonly pathPrefix: string
    readonly isActive?: boolean | undefined
}

export type IngressSyncServiceConfigurationInput = {
    readonly serviceId: string
}


export type IngressDeleteServiceConfigsInput = {
    readonly serviceId: string
}

const normalizeBasePath = (basePath: string): string => {
    const trimmed = basePath.trim()
    if (!trimmed || trimmed === '/') return ''
    return `/${trimmed.replace(/^\/+/, '').replace(/\/+$/, '')}`
}

const extractHostFromRule = (hostRule: string): string | null =>
    /^Host\(`(.+)`\)$/.exec(hostRule.trim())?.[1] ?? null

const pickPrimary = (
    urls: IngressResolvedServiceUrl[]
): IngressResolvedServiceUrl | undefined =>
    urls.find((u) => u.isPrimary) ?? urls[0]

class IngressInternalWritesServiceImpl {
    constructor(private readonly peer?: PeerReads) {}

    private resolveServiceUrls(serviceId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { urls } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceDomainUrls({ serviceId })
            )
            return urls.map((row): IngressResolvedServiceUrl => {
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

    private buildVariableMap(
        primary: IngressResolvedServiceUrl,
        options?: {
            pathPrefix?: string | null
            healthCheckPath?: string | null
        }
    ) {
        return Effect.gen(function* () {
            const variables = yield* TraefikVariableResolverService
            return variables.buildVariableMap({
                domain: {
                    domain: primary.domain,
                    subdomain: primary.subdomain ?? undefined,
                    fullDomain: primary.host,
                    baseDomain: primary.domain,
                },
                path: {
                    prefix:
                        options?.pathPrefix ??
                        primary.basePath ??
                        undefined,
                    healthCheck: options?.healthCheckPath ?? '/health',
                },
            })
        })
    }

    syncServiceRoutes(input: IngressSyncServiceRoutesInput) {
        const { serviceId, options } = input
        return Effect.gen({ self: this }, function* () {
            const traefikRepository = yield* TraefikRepository
            const traefikSync = yield* TraefikSyncService
            const urls = yield* this.resolveServiceUrls(serviceId)
            const primary = pickPrimary(urls)
            if (primary === undefined) {
                const config =
                    yield* traefikRepository.getServiceConfigByServiceId(
                        serviceId
                    )
                if (config) {
                    const active =
                        yield* traefikRepository.getDomainRoutesByConfigId(
                            config.id,
                            true
                        )
                    yield* Effect.forEach(active, (route) =>
                        traefikRepository.updateDomainRoute(route.id, {
                            isActive: false,
                        })
                    )
                    if (active.length > 0) {
                        yield* traefikSync.syncServiceConfiguration(config.id)
                    }
                }
                return {
                    success: false,
                    reason: 'no_domain_mappings',
                    urls: [],
                    primaryUrl: null,
                } satisfies IngressRouteSyncResult
            }

            const port = options?.port ?? 80
            const healthCheck = {
                enabled: true,
                path: options?.healthCheckPath ?? '/health',
            }
            const sslProvider =
                primary.sslProvider === 'none' ? undefined : primary.sslProvider

            let config =
                yield* traefikRepository.getServiceConfigByServiceId(serviceId)
            if (!config) {
                yield* traefikRepository.createServiceConfig({
                    serviceId,
                    domain: primary.domain,
                    subdomain: primary.subdomain ?? undefined,
                    port,
                    sslEnabled: primary.sslEnabled,
                    sslProvider,
                    pathPrefix: primary.basePath ?? '/',
                    healthCheck,
                    isActive: true,
                })
                config =
                    yield* traefikRepository.getServiceConfigByServiceId(
                        serviceId
                    )
                if (!config) {
                    return yield* new DomainRoutingFailure({
                        operation: `create the traefik config for service ${serviceId}`,
                    })
                }
            } else {
                const existing = config
                yield* traefikRepository.updateServiceConfig({
                    id: existing.id,
                    domain: primary.domain,
                    subdomain: primary.subdomain ?? undefined,
                    fullDomain: primary.host,
                    port,
                    sslEnabled: primary.sslEnabled,
                    sslProvider,
                    pathPrefix: primary.basePath ?? '/',
                    healthCheck,
                    isActive: true,
                })
            }
            const configId = config.id

            const existingRoutes =
                yield* traefikRepository.getDomainRoutesByConfigId(
                    configId,
                    undefined
                )
            const existingByHost = new Map<
                string,
                { id: string; hostRule: string }
            >()
            for (const route of existingRoutes) {
                const host = extractHostFromRule(route.hostRule)
                if (host) existingByHost.set(host, route)
            }

            const seenHosts = new Set<string>()
            for (const url of urls) {
                const route = {
                    hostRule: `Host(\`${url.host}\`)`,
                    pathRule: url.basePath
                        ? `PathPrefix(\`${url.basePath}\`)`
                        : undefined,
                    entryPoint: url.sslEnabled ? 'websecure' : 'web',
                    priority: url.isPrimary ? 100 : 10,
                    isActive: true,
                }
                const existing = existingByHost.get(url.host)
                yield* existing
                    ? traefikRepository.updateDomainRoute(existing.id, route)
                    : traefikRepository.createDomainRoute({
                          configId,
                          ...route,
                      })
                seenHosts.add(url.host)
            }

            for (const [host, route] of existingByHost) {
                if (!seenHosts.has(host)) {
                    yield* traefikRepository.updateDomainRoute(route.id, {
                        isActive: false,
                    })
                }
            }

            const variableMap = yield* this.buildVariableMap(primary, {
                pathPrefix: primary.basePath,
                healthCheckPath: options?.healthCheckPath,
            })
            yield* Effect.logInfo(
                `Domain routes synced for service ${serviceId} (${String(urls.length)} mappings, ${String(Object.keys(variableMap).length)} variables resolved)`
            )
            yield* traefikSync.syncServiceConfiguration(configId)

            return {
                success: true,
                urls,
                primaryUrl: primary.fullUrl,
                configId,
            } satisfies IngressRouteSyncResult
        })
    }

    provisionTlsCertificate(input: IngressProvisionTlsCertificateInput) {
        const { serviceId } = input
        return Effect.gen({ self: this }, function* () {
            const traefikRepository = yield* TraefikRepository
            const certificates = yield* TraefikService

            const primary = pickPrimary(
                yield* this.resolveServiceUrls(serviceId)
            )
            if (!primary) {
                return {
                    provisioned: false,
                    host: null,
                    reason: 'no_domain_mapping',
                } satisfies IngressProvisionTlsCertificateResult
            }
            if (!primary.sslEnabled || primary.sslProvider === 'none') {
                return {
                    provisioned: false,
                    host: primary.host,
                    reason: 'ssl_disabled',
                } satisfies IngressProvisionTlsCertificateResult
            }

            const config =
                yield* traefikRepository.getServiceConfigByServiceId(serviceId)
            if (!config) {
                return {
                    provisioned: false,
                    host: primary.host,
                    reason: 'no_traefik_config',
                } satisfies IngressProvisionTlsCertificateResult
            }

            const existing =
                yield* traefikRepository.getSSLCertificatesByConfigId(
                    config.id,
                    undefined
                )
            if (existing.some((cert) => cert.domain === primary.host)) {
                return {
                    provisioned: true,
                    host: primary.host,
                    reason: 'already_provisioned',
                } satisfies IngressProvisionTlsCertificateResult
            }

            yield* certificates.addSSLCertificate(config.id, {
                domain: primary.host,
                subjectAltNames: primary.subdomain
                    ? [primary.domain]
                    : undefined,
                issuer:
                    primary.sslProvider === 'custom'
                        ? 'custom'
                        : 'letsencrypt',
                autoRenew: primary.sslProvider !== 'custom',
                renewalThreshold: 30,
                isActive: true,
            })
            yield* Effect.logInfo(
                `TLS certificate provisioned for ${primary.host} (provider=${primary.sslProvider})`
            )
            return {
                provisioned: true,
                host: primary.host,
            } satisfies IngressProvisionTlsCertificateResult
        })
    }

    createServiceConfiguration(input: IngressCreateServiceConfigurationInput) {
        return Effect.gen(function* () {
            const traefik = yield* TraefikService
            yield* traefik.createServiceConfiguration(input.serviceId, {
                domain: input.domain,
                subdomain: input.subdomain,
                port: input.port,
                sslEnabled: input.sslEnabled,
                pathPrefix: input.pathPrefix,
                ...(input.isActive === undefined
                    ? {}
                    : { isActive: input.isActive }),
            })
            return { created: true }
        })
    }

    syncServiceConfiguration(input: IngressSyncServiceConfigurationInput) {
        return Effect.gen(function* () {
            const traefik = yield* TraefikService
            const result = yield* traefik.syncServiceConfiguration(
                input.serviceId
            )
            return {
                success: result.success,
                configId: result.configId,
                configName: result.configName,
                action: result.action,
                message: result.message,
            }
        })
    }

    healthStatus() {
        return Effect.gen(function* () {
            const repository = yield* TraefikRepository
            const rows = yield* repository.getHealthCheckSummary()
            return { rows }
        })
    }

    deleteServiceConfigs(input: IngressDeleteServiceConfigsInput) {
        return Effect.gen(function* () {
            const repository = yield* TraefikRepository
            const removed = yield* repository.deleteServiceConfigsByServiceId(
                input.serviceId
            )
            return { removed }
        })
    }
}

export type IngressInternalWritesServiceShape =
    IngressInternalWritesServiceImpl

export class IngressInternalWritesService extends Context.Service<
    IngressInternalWritesService,
    IngressInternalWritesServiceShape
>()('fleet/IngressInternalWritesService') {
    static readonly live = IngressInternalWritesServiceImpl
}
