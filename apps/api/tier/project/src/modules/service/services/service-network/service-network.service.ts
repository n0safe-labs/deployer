import { Logger } from '@nestjs/common'
import { Context, Effect, Result } from 'effect'
import z from 'zod/v4'

import {
    defaultServiceNetworkConfig,
    serviceNetworkConfigSchema,
    projectNetworkConfigSchema,
    type ServiceNetworkConfig,
} from '@deployer/contracts-entities'
import {
    type ServiceNetworkView,
    type ServiceProvisionDnsRecordInput,
} from '@deployer/project-contracts'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { normalizeHost } from '@deployer/shared/core/modules/platform-ingress/services/reserved-hosts/reserved-hosts'

import {
    checkProvisionedRecord,
    isProvisionableRecordType,
} from '@/modules/network/dns-record-validation'
import { forwardedAuthHeaders } from '@/modules/network/forwarded-auth'
import {
    FILE_MANAGED_SERVICE_REFUSAL,
    isFileManagedServiceMetadata,
} from '@/modules/project/domain/managed'
import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { attempt, refuse } from '@/modules/project/project-effects'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { assertProjectAccess } from '@/modules/project/services/project-access'

import { DnsProvider } from '@project/core/ports/dns-provider.port'

import { ServiceStore } from '../../repositories/service.repository'

/** Validate a provider record type against the contract's full enum. */
const recordTypeSchema = z.enum([
    'A',
    'AAAA',
    'CAA',
    'CERT',
    'CNAME',
    'DNSKEY',
    'DS',
    'HTTPS',
    'LOC',
    'MX',
    'NAPTR',
    'NS',
    'OPENPGPKEY',
    'PTR',
    'SMIMEA',
    'SRV',
    'SVCB',
    'TLSA',
    'TXT',
    'URI',
] as const)

/**
 * A provider record, narrowed to the view shape.
 *
 * `zoneId` is passed in rather than read off the record: the contract identifies the
 * zone in the URL path, so the record it returns does not carry it back.
 */
const mapRecord = (
    zoneId: string,
    r: {
        id: string
        name: string
        type: string
        content: string
        ttl: number
        proxied?: boolean
    }
): ServiceNetworkView['records'][number] => ({
    id: r.id,
    zoneId,
    name: r.name,
    type: recordTypeSchema.safeParse(r.type).success
        ? recordTypeSchema.parse(r.type)
        : 'TXT',
    content: r.content,
    ttl: r.ttl,
    proxied: r.proxied ?? false,
})

const logger = new Logger('ServiceNetworkService')

/** A provider record the service owns; the stored form is the config's `dnsRecords` entry. */
type ProvisionedRecord = ServiceNetworkConfig['dnsRecords'][number]

/**
 * Delete provider records, idempotently.
 *
 * A record the provider no longer has IS removed — the delete failed only because nothing
 * matched. Any other failure is verified against the zone instead of assumed: still there
 * means an orphan, returned to the caller so it can be reported rather than swallowed.
 */
export function deleteProvisionedRecords(
    records: readonly ProvisionedRecord[]
) {
    return Effect.gen(function* () {
        const dns = yield* DnsProvider
        const auth = yield* forwardedAuthHeaders()
        const removed: ProvisionedRecord[] = []
        const orphans: ProvisionedRecord[] = []

        for (const record of records) {
            const gone = yield* attempt(() =>
                dns.deleteRecord(
                    record.providerId,
                    record.zoneId,
                    record.id,
                    auth
                )
            ).pipe(
                Effect.as(true),
                Effect.catch(() =>
                    // Did it fail because the record is already gone, or for a real reason?
                    // Only the zone can answer that, and it must be asked for the one name:
                    // an unfiltered page can be shorter than the zone.
                    attempt(() =>
                        dns.listRecords(
                            record.providerId,
                            record.zoneId,
                            auth,
                            { name: record.name, pageSize: 200 }
                        )
                    ).pipe(
                        Effect.map(
                            (rows) => !rows.some((row) => row.id === record.id)
                        ),
                        Effect.catch(() => Effect.succeed(false))
                    )
                )
            )
            if (gone) removed.push(record)
            else orphans.push(record)
        }

        return { removed, orphans }
    })
}

/** The refusal a caller raises for records it could not delete: name and id are actionable. */
export function orphanedRecordReason(
    orphans: readonly ProvisionedRecord[]
): string {
    const named = orphans
        .map(
            (record) => `"${record.name}" (${record.id}, zone ${record.zoneId})`
        )
        .join(', ')
    return `DNS provider refused to delete ${named}; remove ${orphans.length > 1 ? 'these records' : 'it'} in the provider and retry`
}

/** Build the full URL for a domain binding (subdomain + basePath). */
function buildFullUrl(
    domain: string,
    subdomain: string | null,
    basePath: string | null
): string {
    const host = subdomain?.trim() ? `${subdomain.trim()}.${domain}` : domain
    const path = basePath?.trim()
        ? `/${basePath.replace(/^\/+/, '').replace(/\/+$/, '')}`
        : ''
    return `${host}${path}`
}

/** Resolve the effective provider/zone for a service (override → project). */
function resolveScope(service: {
    id: string
    projectId: string
    network: ServiceNetworkConfig | null
}) {
    return Effect.gen(function* () {
        const projects = yield* ProjectStore
        const project = yield* projects.findById(service.projectId)
        const projectNetwork = project?.network
            ? (projectNetworkConfigSchema.safeParse(project.network).data ??
              null)
            : null

        const svcNetwork = service.network
            ? (serviceNetworkConfigSchema.safeParse(service.network).data ??
              null)
            : null

        const providerId =
            svcNetwork?.dnsProviderId ?? projectNetwork?.dnsProviderId ?? null
        const zoneId = svcNetwork?.zoneId ?? projectNetwork?.zoneId ?? null
        const zoneName =
            svcNetwork?.zoneName ?? projectNetwork?.zoneName ?? null
        return { providerId, zoneId, zoneName }
    })
}

/**
 * The PROJECT's own provider/zone, ignoring any service override.
 *
 * Record creation must land in the project's zone: a service-level `zoneId` is a
 * display/inheritance convenience, and letting it select the write target would
 * let a deploy-level caller point at another project's zone (SEC-008 / NET-005).
 */
function resolveProjectScope(projectId: string) {
    return Effect.gen(function* () {
        const projects = yield* ProjectStore
        const project = yield* projects.findById(projectId)
        const network = project?.network
            ? (projectNetworkConfigSchema.safeParse(project.network).data ??
              null)
            : null
        return {
            providerId: network?.dnsProviderId ?? null,
            zoneId: network?.zoneId ?? null,
            zoneName: network?.zoneName ?? null,
        }
    })
}

/** Build the network view for a service. */
function loadNetworkView(serviceId: string) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const dns = yield* DnsProvider
        const domains = yield* ProjectDomainRepository
        const mappings = yield* ServiceDomainMappingRepository
        // Fleet authenticates the caller, so the request's credentials have to ride along (ARCH-057).
        const auth = yield* forwardedAuthHeaders()

        const service = yield* services.findById(serviceId)
        if (!service) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Service', id: serviceId })
            )
        }

        const network = service.network
            ? (serviceNetworkConfigSchema.safeParse(service.network).data ??
              null)
            : null

        const scope = yield* resolveScope(service)

        let records: ServiceNetworkView['records'] = []
        if (scope.providerId !== null && scope.zoneId !== null) {
            // Narrowed once into locals: the contract takes ids as path params, so the
            // call needs non-null strings and the guard above is the only check.
            const { providerId, zoneId } = scope
            records = yield* attempt(() =>
                dns.listRecords(providerId, zoneId, auth)
            ).pipe(
                Effect.map((providerRecords) =>
                    providerRecords.map((r) => mapRecord(zoneId, r))
                ),
                Effect.catch((err) => {
                    logger.warn(
                        `Failed to fetch zone records for service ${serviceId}: ${err.message}`
                    )
                    return Effect.succeed([] as ServiceNetworkView['records'])
                })
            )
        }

        // Registered project domains (already bound to this project) with their
        // allowed subdomains + existing service mappings — the autocomplete
        // source for this service's domain bindings.
        const rawProjectDomains = yield* refuse(
            domains.findByProjectId(service.projectId)
        )
        const projectDomains: ServiceNetworkView['projectDomains'] = []
        for (const pd of rawProjectDomains) {
            const domain = pd.domain
            const existing = yield* refuse(
                mappings.findByProjectDomainAndPathWithServiceNames(pd.id, null)
            )
            projectDomains.push({
                id: pd.id,
                domain,
                allowedSubdomains: pd.allowedSubdomains,
                isPrimary: pd.isPrimary,
                existingMappings: existing.map((m) => ({
                    serviceId: m.serviceId,
                    serviceName: m.serviceName,
                    subdomain: m.subdomain,
                    basePath: m.basePath,
                    fullUrl: buildFullUrl(domain, m.subdomain, m.basePath),
                })),
            })
        }

        return {
            network,
            dnsProviderId: scope.providerId,
            zoneId: scope.zoneId,
            zoneName: scope.zoneName,
            records,
            projectDomains,
        }
    })
}

/** Update the service network config (overrides project defaults). */
function persistNetwork(serviceId: string, input: Record<string, unknown>) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore

        const service = yield* services.findById(serviceId)
        if (!service) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Service', id: serviceId })
            )
        }

        // The network config is manifest-owned when the service is file-managed:
        // a dashboard write here would be undone by the next apply.
        if (isFileManagedServiceMetadata(service.metadata)) {
            return yield* Effect.fail(
                new ProjectConflict({
                    reason: `${FILE_MANAGED_SERVICE_REFUSAL} (service "${service.name}")`,
                })
            )
        }

        if (
            typeof input.recordType === 'string' &&
            !isProvisionableRecordType(input.recordType)
        ) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason: `Record type ${input.recordType} is not allowed; use A, AAAA, CNAME or TXT`,
                })
            )
        }

        const current = service.network
            ? (serviceNetworkConfigSchema.safeParse(service.network).data ??
              defaultServiceNetworkConfig())
            : defaultServiceNetworkConfig()

        const next: ServiceNetworkConfig = {
            ...current,
            dnsProviderId:
                input.dnsProviderId !== undefined
                    ? (input.dnsProviderId as string | null)
                    : current.dnsProviderId,
            zoneId:
                input.zoneId !== undefined
                    ? (input.zoneId as string | null)
                    : current.zoneId,
            zoneName:
                typeof input.zoneName === 'string'
                    ? input.zoneName
                    : current.zoneName,
            recordType:
                typeof input.recordType === 'string'
                    ? (input.recordType as ServiceNetworkConfig['recordType'])
                    : current.recordType,
            recordContent:
                input.recordContent !== undefined
                    ? (input.recordContent as string | null)
                    : current.recordContent,
            proxied:
                typeof input.proxied === 'boolean'
                    ? input.proxied
                    : current.proxied,
            autoProvision:
                typeof input.autoProvision === 'boolean'
                    ? input.autoProvision
                    : current.autoProvision,
            visibility:
                input.visibility === 'private' || input.visibility === 'public'
                    ? input.visibility
                    : current.visibility,
            tls:
                input.tls && typeof input.tls === 'object'
                    ? {
                          enabled:
                              typeof (input.tls as { enabled?: unknown })
                                  .enabled === 'boolean'
                                  ? (input.tls as { enabled: boolean }).enabled
                                  : current.tls.enabled,
                          httpRedirect:
                              typeof (input.tls as { httpRedirect?: unknown })
                                  .httpRedirect === 'boolean'
                                  ? (input.tls as { httpRedirect: boolean })
                                        .httpRedirect
                                  : current.tls.httpRedirect,
                      }
                    : current.tls,
        }

        yield* services.update(serviceId, { network: next })
        return yield* loadNetworkView(serviceId)
    })
}

/** The service's project, proved readable at `access`; the load is shared by all three network methods. */
function assertNetworkAccess(
    serviceId: string,
    requesterId: string,
    access: 'read' | 'deploy' | 'manage'
) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const service = yield* services.findById(serviceId)
        if (!service) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Service', id: serviceId })
            )
        }
        yield* assertProjectAccess(service.projectId, requesterId, access)
        return service
    })
}

/**
 * Service Network use cases — provider-backed networking for a single service.
 *
 * A service INHERITS the project's DNS provider + zone unless it overrides
 * them in its own `network` config. This service:
 * - Resolves the effective provider/zone (service override → project config).
 * - Reads/writes the service `network` config (persisted in services.network).
 * - Lists zone records (live) for the resolved provider/zone.
 * - Auto-provisions DNS records (A/CNAME/TXT) via the provider.
 */
export class ServiceNetworkServiceImpl {
    /** Build the network view for a service. */
    getNetwork(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertNetworkAccess(serviceId, requesterId, 'read')
            return yield* loadNetworkView(serviceId)
        })
    }

    /** Update the service network config (overrides project defaults). */
    updateNetwork(
        serviceId: string,
        input: Record<string, unknown>,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            yield* assertNetworkAccess(serviceId, requesterId, 'deploy')
            return yield* persistNetwork(serviceId, input)
        })
    }

    /** Auto-provision a DNS record for the service in the resolved zone. */
    provisionDnsRecord(
        serviceId: string,
        input: ServiceProvisionDnsRecordInput,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            const dns = yield* DnsProvider
            const services = yield* ServiceStore
            const auth = yield* forwardedAuthHeaders()

            const service = yield* assertNetworkAccess(
                serviceId,
                requesterId,
                'manage'
            )

            // A file-managed service's records are declared in the manifest; a
            // dashboard-provisioned record would drift from the next apply.
            if (isFileManagedServiceMetadata(service.metadata)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `${FILE_MANAGED_SERVICE_REFUSAL} (service "${service.name}")`,
                    })
                )
            }

            // The PROJECT's zone, not a service override: a record must land inside
            // the project's own zone, wherever the service config points (SEC-008).
            const scope = yield* resolveProjectScope(service.projectId)
            if (!scope.providerId || !scope.zoneId || !scope.zoneName) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'No DNS provider/zone configured. Configure the project network config first (DNS provider + zone).',
                    })
                )
            }

            const checked = checkProvisionedRecord({
                type: input.type,
                name: input.name,
                zoneName: scope.zoneName,
            })
            if (!checked.ok) {
                return yield* Effect.fail(
                    new ProjectInvalid({ reason: checked.reason })
                )
            }

            // Narrowed once into locals: the guard above is the only check, and
            // the closures below would otherwise lose the narrowing.
            const { providerId, zoneId } = scope
            const created = yield* Effect.result(
                attempt(() =>
                    dns.createRecord(
                        providerId,
                        zoneId,
                        {
                            type: input.type,
                            name: checked.name,
                            content: input.content,
                            ttl: input.ttl,
                            proxied: input.proxied ?? true,
                        },
                        auth
                    )
                )
            )
            if (Result.isFailure(created)) {
                logger.error(
                    `Failed to provision DNS record for service ${serviceId}: ${created.failure.message}`
                )
                return {
                    success: false,
                    record: null,
                    message: `Failed to create DNS record: ${created.failure.message}`,
                }
            }

            const record = created.success
            const entry: ProvisionedRecord = {
                id: record.id,
                providerId,
                zoneId,
                name: record.name,
            }

            // The id has to be on the row before the caller hears about the record: an
            // untracked record is the orphan this persistence exists to prevent.
            const current = service.network
                ? (serviceNetworkConfigSchema.safeParse(service.network).data ??
                  defaultServiceNetworkConfig())
                : defaultServiceNetworkConfig()
            const tracked = yield* services
                .update(serviceId, {
                    network: {
                        ...current,
                        dnsRecords: [...current.dnsRecords, entry],
                    },
                })
                .pipe(
                    Effect.as(true),
                    Effect.catch(() => Effect.succeed(false))
                )
            if (!tracked) {
                const { orphans } = yield* deleteProvisionedRecords([entry])
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason:
                            orphans.length > 0
                                ? `DNS record ${entry.name} (id ${entry.id}) was created but could not be recorded, and removing it failed; delete it in the provider`
                                : `DNS record ${entry.name} was created but could not be recorded; it was removed again, retry`,
                    })
                )
            }

            return {
                success: true,
                record: {
                    id: record.id,
                    zoneId,
                    name: record.name,
                    type: recordTypeSchema.safeParse(record.type).success
                        ? recordTypeSchema.parse(record.type)
                        : 'TXT',
                    content: record.content,
                    ttl: record.ttl,
                    proxied: record.proxied ?? false,
                },
                message: `DNS record created: ${record.name} → ${record.content}`,
            }
        })
    }
}

/**
 * Release the provider records a service owns, so a delete does not leave them behind in
 * the zone. The service's config is the record of what it created.
 *
 * `hosts` narrows the release to the bindings that are going away (`removeServiceDomain`,
 * `removeProjectDomain`); omitted, every record the service provisioned goes (service delete).
 * Returns the records the provider still holds, for the caller to report.
 */
export function releaseServiceDnsRecords(
    serviceId: string,
    hosts?: readonly string[]
) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const service = yield* refuse(services.findById(serviceId))
        const network = service?.network
            ? (serviceNetworkConfigSchema.safeParse(service.network).data ??
              null)
            : null
        if (!network || network.dnsRecords.length === 0) return []

        const wanted = hosts?.map((host) => normalizeHost(host))
        const targets = wanted
            ? network.dnsRecords.filter((record) =>
                  wanted.includes(normalizeHost(record.name))
              )
            : network.dnsRecords
        if (targets.length === 0) return []

        const { removed, orphans } = yield* deleteProvisionedRecords(targets)
        if (removed.length > 0) {
            const gone = new Set(removed.map((record) => record.id))
            yield* refuse(
                services.update(serviceId, {
                    network: {
                        ...network,
                        dnsRecords: network.dnsRecords.filter(
                            (record) => !gone.has(record.id)
                        ),
                    },
                })
            )
        }
        return orphans
    })
}

/** The service's public surface is exactly the implementation's methods. */
export type ServiceNetworkServiceShape = ServiceNetworkServiceImpl

/** Effect key = NestJS token. */
export class ServiceNetworkService extends Context.Service<
    ServiceNetworkService,
    ServiceNetworkServiceShape
>()('project/ServiceNetworkService') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: ServiceNetworkServiceShape =
        new ServiceNetworkServiceImpl()
}
