import { Context, Effect } from 'effect'

import type {
    NetworkCertificateRenewalAttempts,
    NetworkCertificates,
    NetworkDnsProviders,
    NetworkDnsRecordCheck,
    NetworkDnsRecords,
    NetworkDnsZones,
    NetworkDockerNetworks,
    NetworkDomainQuery,
    NetworkDomainState,
    NetworkOverview,
    NetworkPublicIp,
    NetworkReachability,
    NetworkSwarmDataList,
    NetworkTlsCertificateAssignments,
    NetworkTlsCertificates,
    NetworkTlsSettings,
    NetworkTunnelAccount,
    NetworkTunnelDetail,
    NetworkTunnelDetailQuery,
    NetworkTunnels,
} from '@deployer/bff-contracts'
import {
    cloudflareProviderContract,
    dnsProviderAppContract,
    reachabilityContract,
} from '@deployer/fleet-contracts'
import { dockerContract } from '@deployer/runtime-contracts'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { readCertificateInventory } from '../network-certificates'
import {
    classifyTunnelAccounts,
    isStackTunnel,
    toNetworkCertificateRenewalAttempt,
    toNetworkDnsProvider,
    toNetworkDnsRecord,
    toNetworkDockerNetwork,
    toNetworkOverview,
    toNetworkTlsCertificate,
    toNetworkTlsCertificateAssignment,
    toNetworkTlsSettings,
    toNetworkTunnel,
    toNetworkTunnelDetail,
    unreadOverview,
} from '../network-mappers'
import { NetworkClientsPort } from '../network.clients.port'
import { degradeReachability, toNetworkReachability } from '../reachability'
import { toNetworkSwarmData } from '../swarm'

type ZonesQuery = { providerId: string }
type RecordsQuery = {
    providerId: string
    zoneId: string
    type?: 'A' | 'AAAA' | 'CNAME' | 'TXT' | undefined
    name?: string | undefined
    page?: number | undefined
    pageSize?: number | undefined
}
type RecordCheckQuery = {
    providerId: string
    zoneId: string
    recordName: string
    recordType?: 'A' | 'AAAA' | 'CNAME' | 'TXT' | undefined
    recordContent?: string | undefined
}

const DEFAULT_PAGE_SIZE = 50

/** The reason the first failed section carries, for a block that names what it could not read. */
function firstFailure(sections: readonly Section[]): string | null {
    return sections.find((section) => !section.ok)?.reason ?? null
}

/**
 * The Network's reads: the lanes, tunnels, DNS accounts, zones, records and the certificate inventory.
 *
 * ── WHY EVERY SOURCE IS OPTIONAL ────────────────────────────────────────────
 * The ingress, the DNS accounts and each account's tunnels are separate answers from separate
 * providers. A Cloudflare outage must not blank the lanes, and one account whose token was
 * revoked must not hide the tunnels of another. Each read is folded under `optional`, and a
 * failure is NAMED (`notChecked`, `readError`) with its block left empty, never `0`.
 *
 * ── WHY THE PROVIDER'S SOFT `error` COUNTS AS NOT CHECKED ───────────────────
 * The zone, record and tunnel lists answer `200` with an `error` field when the provider
 * refused. An empty `records` next to an `error` is not "the zone has no records".
 */
class NetworkReadServiceImpl {
    /** The lanes page. */
    overview(): Effect.Effect<NetworkOverview, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []
            const ingress = yield* optional(
                sections,
                'ingress',
                reachability.getIngress({})
            )
            const now = new Date()
            return ingress === null
                ? unreadOverview(now)
                : toNetworkOverview(ingress, now)
        })
    }

    /** Tunnels of every DNS account that can run them, each read on its own. */
    tunnels(): Effect.Effect<NetworkTunnels, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []

            const [providers, ingress] = yield* Effect.all(
                [
                    optional(sections, 'dnsProviders', dns.list({})),
                    optional(sections, 'ingress', reachability.getIngress({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const { eligible, excluded } = classifyTunnelAccounts(
                providers?.providers ?? []
            )
            const resources = ingress?.edge.active?.status.resources ?? []

            const accounts = yield* Effect.all(
                eligible.map((account) =>
                    Effect.gen(function* () {
                        const own: Section[] = []
                        const listed = yield* optional(
                            own,
                            'tunnels',
                            cloudflare.listTunnels({
                                params: { providerId: account.id },
                            })
                        )
                        const readError =
                            listed === null
                                ? (firstFailure(own) ??
                                  'The provider did not answer.')
                                : (listed.error ?? null)
                        const row: NetworkTunnelAccount = {
                            providerId: account.id,
                            providerName: account.name,
                            tunnels:
                                listed === null || readError !== null
                                    ? []
                                    : listed.tunnels.map((tunnel) =>
                                          toNetworkTunnel(
                                              tunnel,
                                              isStackTunnel(
                                                  resources,
                                                  account.id,
                                                  tunnel.id
                                              )
                                          )
                                      ),
                            readError,
                        }
                        return row
                    })
                ),
                { concurrency: 4 }
            )

            return {
                accounts,
                excluded,
                notChecked: sections.flatMap((section) =>
                    section.ok
                        ? []
                        : [section.name as NetworkTunnels['notChecked'][number]]
                ),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** One tunnel's real connectors, ingress routes and health, with per-source errors. */
    tunnelDetail(
        query: NetworkTunnelDetailQuery
    ): Effect.Effect<NetworkTunnelDetail, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const detail = yield* cloudflare.getTunnel({
                params: {
                    providerId: query.providerId,
                    id: query.tunnelId,
                },
            })
            return toNetworkTunnelDetail(detail)
        })
    }

    /** Docker networks reported by the runtime, for the edge network surface. */
    dockerNetworks(): Effect.Effect<
        NetworkDockerNetworks,
        never,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const listed = yield* optional(
                sections,
                'dockerNetworks',
                runtime.networks.list({
                    query: {
                        limit: 500,
                        offset: 0,
                        sortBy: 'name',
                        sortDirection: 'asc',
                    },
                })
            )
            return {
                networks: (listed?.data ?? []).map((network) =>
                    toNetworkDockerNetwork(network)
                ),
                total: listed?.meta.total ?? null,
                notChecked: listed === null ? ['dockerNetworks' as const] : [],
                detail: firstFailure(sections),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** The DNS accounts, with the live state each last reported. */
    dnsProviders(): Effect.Effect<
        NetworkDnsProviders,
        never,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const sections: Section[] = []
            const listed = yield* optional(
                sections,
                'dnsProviders',
                dns.list({})
            )
            return {
                providers: (listed?.providers ?? []).map(toNetworkDnsProvider),
                notChecked: listed === null ? ['dnsProviders' as const] : [],
            }
        })
    }

    /** Whether the chosen account can host `*.<domain>` (zone, delegable parent, or neither). */
    inspectDomain(
        query: NetworkDomainQuery
    ): Effect.Effect<NetworkDomainState, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            return yield* cloudflare.inspectDomain({
                params: { providerId: query.providerId },
                query: { domain: query.domain },
            })
        })
    }

    /** The zones one account can manage. */
    dnsZones(
        query: ZonesQuery
    ): Effect.Effect<NetworkDnsZones, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const sections: Section[] = []
            const listed = yield* optional(
                sections,
                'zones',
                cloudflare.listZones({
                    params: { providerId: query.providerId },
                })
            )
            const detail =
                listed === null
                    ? firstFailure(sections)
                    : (listed.error ?? null)
            if (listed === null || detail !== null) {
                return {
                    zones: [],
                    total: 0,
                    notChecked: ['zones' as const],
                    detail: detail ?? 'The provider did not answer.',
                }
            }
            return {
                zones: listed.zones.map((zone) => ({
                    id: zone.id,
                    name: zone.name,
                    status: zone.status,
                    nameServers: zone.nameServers ?? [],
                })),
                total: listed.zones.length,
                notChecked: [],
                detail: null,
            }
        })
    }

    /** One page of a zone's records, filtered by type and exact name at the provider. */
    dnsRecords(
        query: RecordsQuery
    ): Effect.Effect<NetworkDnsRecords, never, NetworkClientsPort> {
        const page = query.page ?? 1
        const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const sections: Section[] = []
            const listed = yield* optional(
                sections,
                'records',
                cloudflare.listRecords({
                    params: {
                        providerId: query.providerId,
                        zoneId: query.zoneId,
                    },
                    query: {
                        ...(query.type === undefined
                            ? {}
                            : { type: query.type }),
                        ...(query.name === undefined || query.name === ''
                            ? {}
                            : { name: query.name }),
                        page,
                        pageSize,
                    },
                })
            )
            const detail =
                listed === null
                    ? firstFailure(sections)
                    : (listed.error ?? null)
            if (listed === null || detail !== null) {
                return {
                    records: [],
                    total: 0,
                    page,
                    pageSize,
                    notChecked: ['records' as const],
                    detail: detail ?? 'The provider did not answer.',
                }
            }
            return {
                records: listed.records.map(toNetworkDnsRecord),
                total: listed.total,
                page: listed.page,
                pageSize: listed.pageSize,
                notChecked: [],
                detail: null,
            }
        })
    }

    /** What a name answers in a zone right now. */
    dnsRecordCheck(
        query: RecordCheckQuery
    ): Effect.Effect<NetworkDnsRecordCheck, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const sections: Section[] = []
            const checked = yield* optional(
                sections,
                'record',
                cloudflare.checkRecord({
                    params: {
                        providerId: query.providerId,
                        zoneId: query.zoneId,
                    },
                    query: {
                        recordName: query.recordName,
                        ...(query.recordType === undefined
                            ? {}
                            : { recordType: query.recordType }),
                        ...(query.recordContent === undefined
                            ? {}
                            : { recordContent: query.recordContent }),
                    },
                })
            )
            const detail =
                checked === null
                    ? firstFailure(sections)
                    : (checked.error ?? null)
            if (checked === null || detail !== null) {
                return {
                    exists: null,
                    records: [],
                    matchesContent: null,
                    notChecked: ['record' as const],
                    detail: detail ?? 'The provider did not answer.',
                }
            }
            return {
                exists: checked.exists,
                records: checked.records.map(toNetworkDnsRecord),
                matchesContent: checked.matchContent,
                notChecked: [],
                detail: null,
            }
        })
    }

    /** The address this API reaches the internet from. */
    publicIp(): Effect.Effect<NetworkPublicIp, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []
            const answer = yield* optional(
                sections,
                'publicIp',
                reachability.getPublicIp({})
            )
            return answer === null
                ? { ip: null, notChecked: ['publicIp' as const] }
                : { ip: answer.ip, notChecked: [] }
        })
    }

    /**
     * The reachability console: configured address, live access point, peers.
     *
     * The access point read is a live probe with its own budget: the fleet checks
     * the public URL during `getPublicAccessPoint`, and the screen's 2 s default
     * is shorter than a real cross-internet check.
     */
    reachability(): Effect.Effect<
        NetworkReachability,
        never,
        NetworkClientsPort
    > {
        return this.composeReachability(12_000)
    }

    /** Probe now: the same composition, with the live check given the same budget. */
    probeReachability(): Effect.Effect<
        NetworkReachability,
        never,
        NetworkClientsPort
    > {
        return this.composeReachability(12_000)
    }

    private composeReachability(
        accessPointTimeoutMs: number
    ): Effect.Effect<NetworkReachability, never, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []
            const [config, accessPoint, ingress] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'reachabilityConfig',
                        reachability.getNodeNetworkConfig({})
                    ),
                    optional(
                        sections,
                        'reachabilityAccessPoint',
                        reachability.getPublicAccessPoint({}),
                        { timeoutMs: accessPointTimeoutMs }
                    ),
                    // Shares the `ingress` breaker with the overview: it is the
                    // same fleet dependency, so one timeout spares both screens.
                    optional(sections, 'ingress', reachability.getIngress({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const view = toNetworkReachability(
                { config, accessPoint, ingress },
                new Date()
            )
            const failures: Partial<
                Record<'config' | 'accessPoint' | 'ingress', string>
            > = {}
            for (const section of sections) {
                if (section.ok) continue
                const source =
                    section.name === 'reachabilityConfig'
                        ? 'config'
                        : section.name === 'reachabilityAccessPoint'
                          ? 'accessPoint'
                          : section.name === 'ingress'
                            ? 'ingress'
                            : null
                if (source === null) continue
                failures[source] =
                    section.reason ?? 'The source did not answer.'
            }
            return degradeReachability(view, failures)
        })
    }

    /**
     * Every secret and config the runtime holds, redacted.
     *
     * The two kinds are read independently: a runtime that cannot list secrets
     * can still list configs, and the answer says which half is missing. The
     * runtime's rows carry no value; the mapper drops any that ever would.
     */
    swarmData(): Effect.Effect<
        NetworkSwarmDataList,
        never,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const sections: Section[] = []
            const [secrets, configs] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'swarmSecrets',
                        runtime.swarmData.list({ query: { kind: 'secret' } })
                    ),
                    optional(
                        sections,
                        'swarmConfigs',
                        runtime.swarmData.list({ query: { kind: 'config' } })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )
            return {
                secrets: (secrets ?? []).map(toNetworkSwarmData),
                configs: (configs ?? []).map(toNetworkSwarmData),
                notChecked: sections.flatMap((section) =>
                    section.ok
                        ? []
                        : [
                              section.name === 'swarmSecrets'
                                  ? ('secrets' as const)
                                  : ('configs' as const),
                          ]
                ),
                detail: firstFailure(sections),
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** The last certificate each verified domain presented, as the fleet probed it. */
    certificates(): Effect.Effect<
        NetworkCertificates,
        never,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            return yield* readCertificateInventory(
                reachability.listCertificates({}),
                new Date()
            )
        })
    }

    /** Every uploaded/ACME certificate version, including superseded and revoked history. */
    managedCertificates(): Effect.Effect<
        NetworkTlsCertificates,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const listed = yield* reachability.listTlsCertificates({})
            return {
                certificates: listed.certificates.map(toNetworkTlsCertificate),
            }
        })
    }

    /** Which active certificate serves each hostname. */
    certificateAssignments(): Effect.Effect<
        NetworkTlsCertificateAssignments,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const listed = yield* reachability.listTlsCertificateAssignments({})
            return {
                assignments: listed.assignments.map(
                    toNetworkTlsCertificateAssignment
                ),
            }
        })
    }

    /** The operator's TLS policy and ACME renewal settings. */
    tlsSettings(): Effect.Effect<
        NetworkTlsSettings,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            return toNetworkTlsSettings(yield* reachability.getTlsSettings({}))
        })
    }

    /** Recent manual/automatic certificate issuance attempts. */
    certificateAttempts(query: {
        host?: string | undefined
        limit?: number | undefined
    }): Effect.Effect<
        NetworkCertificateRenewalAttempts,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const listed = yield* reachability.listCertificateRenewalAttempts({
                query: {
                    ...(query.host === undefined ? {} : { host: query.host }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                },
            })
            return {
                attempts: listed.attempts.map(
                    toNetworkCertificateRenewalAttempt
                ),
            }
        })
    }
}

export type NetworkReadServiceShape = NetworkReadServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class NetworkReadService extends Context.Service<
    NetworkReadService,
    NetworkReadServiceShape
>()('bff/NetworkReadService') {
    static readonly live = NetworkReadServiceImpl
}
