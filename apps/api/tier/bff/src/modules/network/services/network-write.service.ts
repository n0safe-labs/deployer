import { Context, Effect } from 'effect'

import type {
    NetworkCertificateReachabilityCheck,
    NetworkCertificates,
    NetworkCheckCertificateReachabilityInput,
    NetworkCreatedTunnel,
    NetworkDnsRecord,
    NetworkDnsRecordType,
    NetworkDockerNetworkConnectInput,
    NetworkDockerNetworkCreated,
    NetworkDockerNetworkCreateInput,
    NetworkDockerNetworkDisconnectInput,
    NetworkDockerNetworkRemoveInput,
    NetworkDomainQuery,
    NetworkHostnameCheck,
    NetworkIssueCertificateInput,
    NetworkLaneCheck,
    NetworkLaneKey,
    NetworkOverview,
    NetworkReachability,
    NetworkSwarmData,
    NetworkSwarmDataCreateInput,
    NetworkSwarmDataMountInput,
    NetworkSwarmDataMountOutput,
    NetworkSwarmDataRemoveInput,
    NetworkSwarmDataRemoveOutput,
    NetworkSwarmDataRotateInput,
    NetworkSwarmDataRotateOutput,
    NetworkSwarmDataUnmountInput,
    NetworkTlsCertificateAssignInput,
    NetworkTlsCertificateRevokeInput,
    NetworkTlsCertificateUploadInput,
    NetworkTlsSettingsUpdateInput,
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
import {
    isStackTunnel,
    notCheckedLane,
    toLaneCheck,
    toNetworkCertificate,
    toNetworkCertificateReachabilityCheck,
    toNetworkDnsProvider,
    toNetworkDnsRecord,
    toNetworkIssueCertificateOutput,
    toNetworkOverview,
    toNetworkTlsCertificateAssignResult,
    toNetworkTlsCertificateRevokeResult,
    toNetworkTlsCertificateUploadResult,
    toNetworkTlsSettingsUpdateResult,
    toNetworkTunnel,
    type EdgeResourceRow,
} from '../network-mappers'
import { recordTlsAudit, type TlsAuditActor } from '../network-tls-audit'
import { NetworkClientsPort } from '../network.clients.port'
import {
    NetworkCertificateProbeError,
    NetworkProviderEdgeInUseError,
    NetworkProviderEdgeUnverifiedError,
    NetworkProviderNotFoundError,
    NetworkProviderRefusedError,
    NetworkTunnelInUseError,
    NetworkTunnelUnverifiedError,
} from '../network.errors'
import { toNetworkSwarmData } from '../swarm'

import { NetworkReadService } from './network-read.service'

type RecordFields = {
    type: NetworkDnsRecordType
    name: string
    content: string
    ttl?: number | undefined
    proxied?: boolean | undefined
}

/** The body of a record write; unset optional fields are left out, not sent as `undefined`. */
function recordBody(input: RecordFields) {
    return {
        type: input.type,
        name: input.name,
        content: input.content,
        ...(input.ttl === undefined ? {} : { ttl: input.ttl }),
        ...(input.proxied === undefined ? {} : { proxied: input.proxied }),
    }
}

/** The newest probe time across inventory rows, in epoch ms; null when none carries a date. */
function newestProbeAt(
    rows: readonly { lastCheckedAt: string }[]
): number | null {
    let newest: number | null = null
    for (const row of rows) {
        const at = Date.parse(row.lastCheckedAt)
        if (Number.isNaN(at)) continue
        if (newest === null || at > newest) newest = at
    }
    return newest
}

/**
 * Does the active public edge explicitly run on this account?
 *
 * Only an explicit `accountId` match counts here. A null account means the stack owns the tunnel,
 * not that THIS provider carries it (that null-match belongs to `isStackTunnel`, where the tunnel
 * id is known): treating it as every account's would refuse every provider whenever a stack-owned
 * tunnel exists.
 */
function edgeRunsOnAccount(
    resources: readonly EdgeResourceRow[],
    providerId: string
): boolean {
    return resources.some(
        (resource) =>
            resource.kind === 'tunnel' && resource.accountId === providerId
    )
}

/** A flag switched off can withdraw the account the public edge runs on. */
function disablesAccount(input: {
    isActive?: boolean | undefined
    tunnelManagement?: boolean | undefined
}): boolean {
    return input.isActive === false || input.tunnelManagement === false
}

/**
 * The Network's writes.
 *
 * ── WHY THE BFF RE-IMPLEMENTS NONE OF THE RULES ─────────────────────────────
 * The fleet service validates and enforces every write (token verification before a
 * credential is stored, the inbound-port acknowledgement, which record types may change).
 * Each method forwards, reshapes the answer into what the screen needs to update itself, and
 * returns it. The lane changes answer the fresh overview, so the page never makes a second
 * call to see what it just did.
 *
 * A few things are composed here because they are about the screen's safety, not the service's
 * rules: a provider's soft `error` is raised as a failure (so a refusal is never toasted as
 * success), a tunnel that carries the public lane is refused removal, the account the edge runs
 * on cannot be switched off, and a certificate refresh whose rows did not move is reported as a
 * probe that did not run.
 */
class NetworkWriteServiceImpl {
    // ─── Lanes ────────────────────────────────────────────────────────────

    setPrivateLane(input: {
        enabled: boolean
        exposeOnLan?: boolean | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.updateIngress({
                private: {
                    enabled: input.enabled,
                    ...(input.exposeOnLan === undefined
                        ? {}
                        : { exposeOnLan: input.exposeOnLan }),
                },
            })
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    setConsoleVisibility(input: { visibility: 'private' | 'public' }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.updateIngress({
                consoleVisibility: input.visibility,
            })
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    servePublicLane(input: {
        provider: string
        domain: string
        acknowledgedInboundPorts: boolean
        options: Record<string, string | number | boolean | null>
        surfaces?: {
            console?: {
                enabled?: boolean
                host?: string | null
                path?: string | null
            }
            api?: { host?: string | null; path?: string | null }
        }
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.updateIngress({
                public: {
                    action: 'serve' as const,
                    provider: input.provider,
                    domain: input.domain,
                    acknowledgedInboundPorts: input.acknowledgedInboundPorts,
                    options: input.options,
                },
                ...(input.surfaces === undefined
                    ? {}
                    : { surfaces: input.surfaces }),
            })
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    pausePublicLane() {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.updateIngress({
                public: { action: 'pause' as const },
            })
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    resumePublicLane() {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.updateIngress({
                public: { action: 'resume' as const },
            })
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    /**
     * Create the domain's own zone and delegate it from the parent (idempotent).
     * The console offers this when the chosen account owns only the parent; every
     * record it writes is marked `managed by deployer`.
     */
    prepareDomain(input: NetworkDomainQuery) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            return yield* cloudflare.prepareDomain({
                params: { providerId: input.providerId },
                body: { domain: input.domain },
            })
        })
    }

    teardownPublicLane() {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const ingress = yield* reachability.teardownPublicEdge({})
            const overview: NetworkOverview = toNetworkOverview(
                ingress,
                new Date()
            )
            return overview
        })
    }

    // ─── Checks ───────────────────────────────────────────────────────────

    /**
     * Probe a lane's console address from the node serving this request.
     *
     * A probe that cannot run (no address, the ingress unreadable, the check call failing) answers
     * `notChecked` with the reason: that is not the same fact as "unreachable".
     */
    checkLane(input: { lane: NetworkLaneKey }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []
            const now = new Date()

            const ingress = yield* optional(
                sections,
                'ingress',
                reachability.getIngress({})
            )
            if (ingress === null) {
                return notCheckedLane(
                    input.lane,
                    null,
                    'The lanes could not be read, so there is no address to probe.',
                    now
                )
            }
            const url = ingress.consoleUrls[input.lane]
            if (url === null) {
                return notCheckedLane(
                    input.lane,
                    null,
                    'This lane has no console address to probe.',
                    now
                )
            }
            const probe: Section[] = []
            const result = yield* optional(
                probe,
                'check',
                reachability.check({ url })
            )
            if (result === null) {
                return notCheckedLane(
                    input.lane,
                    url,
                    probe.find((section) => !section.ok)?.reason ??
                        'The check did not run.',
                    now
                )
            }
            const check: NetworkLaneCheck = toLaneCheck(
                input.lane,
                url,
                result,
                new Date()
            )
            return check
        })
    }

    /** Resolve a hostname and request it over HTTP; with an expected address, say whether DNS matches. */
    checkHostname(input: { domain: string; expectedIp?: string | undefined }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const sections: Section[] = []
            const expectedIp = input.expectedIp ?? null
            const result = yield* optional(
                sections,
                'check',
                reachability.checkDomain({
                    domain: input.domain,
                    ...(input.expectedIp === undefined
                        ? {}
                        : { expectedIp: input.expectedIp }),
                })
            )
            const checkedAt = new Date().toISOString()
            if (result === null) {
                const unread: NetworkHostnameCheck = {
                    domain: input.domain,
                    expectedIp,
                    outcome: 'notChecked',
                    resolvedIps: [],
                    httpReachable: null,
                    httpStatusCode: null,
                    dnsMatch: null,
                    detail:
                        sections.find((section) => !section.ok)?.reason ??
                        'The check did not run.',
                    checkedAt,
                }
                return unread
            }
            const checked: NetworkHostnameCheck = {
                domain: result.domain,
                expectedIp: result.expectedIp ?? expectedIp,
                outcome: 'checked',
                resolvedIps: [...result.resolvedIps],
                httpReachable: result.httpReachable,
                httpStatusCode: result.httpStatusCode ?? null,
                dnsMatch: result.dnsMatch,
                detail: result.error ?? null,
                checkedAt,
            }
            return checked
        })
    }

    // ─── Certificates ─────────────────────────────────────────────────────

    /**
     * Probe every verified domain now.
     *
     * The fleet's refresh re-reads each host's certificate and rewrites the inventory, so the answer
     * is the fresh list, not a second read. A refusal or an outage FAILS this call: the operator
     * asked for a probe and a folded payload would toast "done" for a probe that never ran.
     *
     * The fleet's refresh swallows a sweep failure and can answer the rows it already had, so the
     * inventory is read first: when it was not empty and no row's `lastCheckedAt` advanced, the
     * sweep did not run and this call fails instead of reporting the stale rows as fresh.
     */
    refreshCertificates() {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const before = yield* reachability.listCertificates({})
            const refreshed = yield* reachability.refreshCertificates({})
            if (before.certificates.length > 0) {
                const previous = newestProbeAt(before.certificates)
                const current = newestProbeAt(refreshed.certificates)
                if (
                    previous === null ||
                    current === null ||
                    current <= previous
                ) {
                    return yield* Effect.fail(
                        new NetworkCertificateProbeError({})
                    )
                }
            }
            const answer: NetworkCertificates = {
                certificates: refreshed.certificates.map(toNetworkCertificate),
                notChecked: [],
                denied: [],
                detail: null,
                generatedAt: new Date().toISOString(),
            }
            return answer
        })
    }

    uploadCertificate(
        input: NetworkTlsCertificateUploadInput,
        actor?: TlsAuditActor
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.uploadTlsCertificate({
                host: input.host,
                certificateChainPem: input.certificateChainPem,
                privateKeyPem: input.privateKeyPem,
                ...(input.assignHostname === undefined
                    ? {}
                    : { assignHostname: input.assignHostname }),
                ...(input.projectDomainId === undefined
                    ? {}
                    : { projectDomainId: input.projectDomainId }),
            })
            const mapped = toNetworkTlsCertificateUploadResult(result)
            if (actor !== undefined) {
                yield* recordTlsAudit(
                    'tls.certificate.upload',
                    {
                        resourceId: mapped.certificate.id,
                        host: mapped.certificate.host,
                        version: mapped.certificate.version,
                        summary:
                            mapped.assignment === null
                                ? `Uploaded TLS certificate v${String(mapped.certificate.version)} for ${mapped.certificate.host}.`
                                : `Uploaded TLS certificate v${String(mapped.certificate.version)} for ${mapped.certificate.host} and assigned ${mapped.assignment.hostname}.`,
                    },
                    actor
                )
            }
            return mapped
        })
    }

    assignCertificate(
        input: NetworkTlsCertificateAssignInput,
        actor?: TlsAuditActor
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.assignTlsCertificate({
                certificateId: input.certificateId,
                hostname: input.hostname,
                ...(input.projectDomainId === undefined
                    ? {}
                    : { projectDomainId: input.projectDomainId }),
            })
            const mapped = toNetworkTlsCertificateAssignResult(result)
            if (actor !== undefined) {
                yield* recordTlsAudit(
                    'tls.certificate.assign',
                    {
                        resourceId: mapped.assignment.certificateId,
                        host: mapped.assignment.hostname,
                        version: mapped.assignment.version,
                        summary: `Assigned TLS certificate v${String(mapped.assignment.version)} to ${mapped.assignment.hostname}.`,
                    },
                    actor
                )
            }
            return mapped
        })
    }

    revokeCertificate(
        input: NetworkTlsCertificateRevokeInput,
        actor?: TlsAuditActor
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.revokeTlsCertificate({
                certificateId: input.certificateId,
                reason: input.reason,
            })
            const mapped = toNetworkTlsCertificateRevokeResult(result)
            if (actor !== undefined) {
                yield* recordTlsAudit(
                    'tls.certificate.revoke',
                    {
                        resourceId: mapped.certificate.id,
                        host: mapped.certificate.host,
                        version: mapped.certificate.version,
                        summary: `Revoked TLS certificate v${String(mapped.certificate.version)} for ${mapped.certificate.host}; removed ${String(mapped.removedAssignments)} assignment(s).`,
                    },
                    actor
                )
            }
            return mapped
        })
    }

    updateTlsSettings(
        input: NetworkTlsSettingsUpdateInput,
        actor?: TlsAuditActor
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.updateTlsSettings(input)
            const mapped = toNetworkTlsSettingsUpdateResult(result)
            if (actor !== undefined) {
                yield* recordTlsAudit(
                    'tls.settings.update',
                    {
                        resourceId: 'default',
                        host: null,
                        version: mapped.settings.rowVersion,
                        summary: `Updated TLS settings (minimum TLS ${mapped.settings.policy.minVersion}, HTTPS redirect ${mapped.settings.policy.httpsRedirect ? 'on' : 'off'}, HSTS ${mapped.settings.policy.hsts.enabled ? 'on' : 'off'}); ${mapped.applied.written ? `wrote ${String(mapped.applied.certificateCount)} certificate file(s)` : 'no certificate files written'}.`,
                    },
                    actor
                )
            }
            return mapped
        })
    }

    checkCertificateReachability(
        input: NetworkCheckCertificateReachabilityInput
    ): Effect.Effect<
        NetworkCertificateReachabilityCheck,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.checkCertificateReachability({
                domain: input.domain,
                ...(input.dnsProviderId === undefined
                    ? {}
                    : { dnsProviderId: input.dnsProviderId }),
            })
            return toNetworkCertificateReachabilityCheck(result)
        })
    }

    issueCertificate(
        input: NetworkIssueCertificateInput,
        actor?: TlsAuditActor
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            const result = yield* reachability.issueCertificate({
                domain: input.domain,
                ...(input.wildcard === undefined
                    ? {}
                    : { wildcard: input.wildcard }),
                ...(input.dnsProviderId === undefined
                    ? {}
                    : { dnsProviderId: input.dnsProviderId }),
            })
            const mapped = toNetworkIssueCertificateOutput(result)
            if (actor !== undefined) {
                yield* recordTlsAudit(
                    'tls.certificate.issue',
                    {
                        resourceId: mapped.attempt.id,
                        host: mapped.attempt.host,
                        version: mapped.certificate?.version ?? null,
                        summary: `Requested TLS certificate for ${mapped.attempt.host} (${mapped.attempt.challenge}); attempt ${mapped.attempt.status}.`,
                    },
                    actor
                )
            }
            return mapped
        })
    }

    // ─── DNS accounts ─────────────────────────────────────────────────────

    createDnsProvider(input: {
        name: string
        providerType: string
        apiToken?: string | undefined
        accountEmail?: string | undefined
        accessKeyId?: string | undefined
        secretAccessKey?: string | undefined
        sessionToken?: string | undefined
        region?: string | undefined
        endpoint?: string | undefined
        hostedZoneId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const created = yield* dns.create({
                name: input.name,
                providerType: input.providerType,
                ...(input.apiToken === undefined
                    ? {}
                    : { apiToken: input.apiToken }),
                ...(input.accountEmail === undefined
                    ? {}
                    : { accountEmail: input.accountEmail }),
                ...(input.accessKeyId === undefined
                    ? {}
                    : { accessKeyId: input.accessKeyId }),
                ...(input.secretAccessKey === undefined
                    ? {}
                    : { secretAccessKey: input.secretAccessKey }),
                ...(input.sessionToken === undefined
                    ? {}
                    : { sessionToken: input.sessionToken }),
                ...(input.region === undefined ? {} : { region: input.region }),
                ...(input.endpoint === undefined
                    ? {}
                    : { endpoint: input.endpoint }),
                ...(input.hostedZoneId === undefined
                    ? {}
                    : { hostedZoneId: input.hostedZoneId }),
            })
            return toNetworkDnsProvider(created)
        })
    }

    updateDnsProvider(input: {
        id: string
        name?: string | undefined
        isActive?: boolean | undefined
        dnsManagement?: boolean | undefined
        tunnelManagement?: boolean | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            // Switching the account off (or withdrawing its tunnel feature) can strand the public
            // edge: the lane keeps a tunnel whose credentials no longer work. Refuse it while the
            // edge runs there, and fail closed when the lanes cannot be read rather than guess.
            if (disablesAccount(input)) {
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
                if (ingress === null) {
                    return yield* Effect.fail(
                        new NetworkProviderEdgeUnverifiedError({
                            providerId: input.id,
                        })
                    )
                }
                const resources = ingress.edge.active?.status.resources ?? []
                if (edgeRunsOnAccount(resources, input.id)) {
                    return yield* Effect.fail(
                        new NetworkProviderEdgeInUseError({
                            providerId: input.id,
                        })
                    )
                }
            }
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const hasFeatures =
                input.dnsManagement !== undefined ||
                input.tunnelManagement !== undefined
            const updated = yield* dns.update({
                params: { id: input.id },
                body: {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    ...(input.isActive === undefined
                        ? {}
                        : { isActive: input.isActive }),
                    ...(hasFeatures
                        ? {
                              features: {
                                  ...(input.dnsManagement === undefined
                                      ? {}
                                      : {
                                            dnsManagement: input.dnsManagement,
                                        }),
                                  ...(input.tunnelManagement === undefined
                                      ? {}
                                      : {
                                            tunnelManagement:
                                                input.tunnelManagement,
                                        }),
                              },
                          }
                        : {}),
                },
            })
            return toNetworkDnsProvider(updated)
        })
    }

    removeDnsProvider(input: { id: string }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const removed = yield* dns.delete({ params: { id: input.id } })
            return { ok: removed.success }
        })
    }

    /** Re-check the token live, then answer the account as it stands now. */
    verifyDnsProvider(input: { id: string }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            yield* dns.checkState({ params: { id: input.id } })
            const listed = yield* dns.list({})
            const account = listed.providers.find(
                (provider) => provider.id === input.id
            )
            if (account === undefined) {
                return yield* Effect.fail(
                    new NetworkProviderNotFoundError({ providerId: input.id })
                )
            }
            return toNetworkDnsProvider(account)
        })
    }

    replaceDnsToken(input: {
        id: string
        apiToken?: string | undefined
        accountEmail?: string | undefined
        accessKeyId?: string | undefined
        secretAccessKey?: string | undefined
        sessionToken?: string | undefined
        region?: string | undefined
        endpoint?: string | undefined
        hostedZoneId?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const dns = clients.effectFor('fleet', dnsProviderAppContract)
            const updated = yield* dns.replaceToken({
                params: { id: input.id },
                body: {
                    ...(input.apiToken === undefined
                        ? {}
                        : { apiToken: input.apiToken }),
                    ...(input.accountEmail === undefined
                        ? {}
                        : { accountEmail: input.accountEmail }),
                    ...(input.accessKeyId === undefined
                        ? {}
                        : { accessKeyId: input.accessKeyId }),
                    ...(input.secretAccessKey === undefined
                        ? {}
                        : { secretAccessKey: input.secretAccessKey }),
                    ...(input.sessionToken === undefined
                        ? {}
                        : { sessionToken: input.sessionToken }),
                    ...(input.region === undefined
                        ? {}
                        : { region: input.region }),
                    ...(input.endpoint === undefined
                        ? {}
                        : { endpoint: input.endpoint }),
                    ...(input.hostedZoneId === undefined
                        ? {}
                        : { hostedZoneId: input.hostedZoneId }),
                },
            })
            return toNetworkDnsProvider(updated)
        })
    }

    // ─── DNS records ──────────────────────────────────────────────────────

    createDnsRecord(
        input: RecordFields & { providerId: string; zoneId: string }
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const created = yield* cloudflare.createRecord({
                params: { providerId: input.providerId, zoneId: input.zoneId },
                body: recordBody(input),
            })
            const record: NetworkDnsRecord = toNetworkDnsRecord(created)
            return record
        })
    }

    updateDnsRecord(
        input: RecordFields & {
            providerId: string
            zoneId: string
            id: string
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const updated = yield* cloudflare.updateRecord({
                params: {
                    providerId: input.providerId,
                    zoneId: input.zoneId,
                    id: input.id,
                },
                body: recordBody(input),
            })
            const record: NetworkDnsRecord = toNetworkDnsRecord(updated)
            return record
        })
    }

    removeDnsRecord(input: { providerId: string; zoneId: string; id: string }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const removed = yield* cloudflare.deleteRecord({
                params: {
                    providerId: input.providerId,
                    zoneId: input.zoneId,
                    id: input.id,
                },
            })
            return { ok: removed.success }
        })
    }

    // ─── Tunnels ──────────────────────────────────────────────────────────

    createTunnel(input: {
        providerId: string
        name: string
        hostname?: string | undefined
    }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
            const created = yield* cloudflare.createTunnel({
                params: { providerId: input.providerId },
                body: {
                    name: input.name,
                    ...(input.hostname === undefined
                        ? {}
                        : { hostname: input.hostname }),
                },
            })
            if (created.error !== null && created.error !== undefined) {
                return yield* Effect.fail(
                    new NetworkProviderRefusedError({ detail: created.error })
                )
            }
            const answer: NetworkCreatedTunnel = {
                tunnel: toNetworkTunnel(created.tunnel, false),
                hostname: created.hostname,
                dnsRecord: created.dnsRecord,
            }
            return answer
        })
    }

    /**
     * Remove a tunnel, unless the public lane's edge runs on it.
     *
     * The check fails closed: if the lanes cannot be read, the removal is refused and says why,
     * because guessing wrong takes the public lane down.
     */
    removeTunnel(input: { providerId: string; id: string }) {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const cloudflare = clients.effectFor(
                'fleet',
                cloudflareProviderContract
            )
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
            if (ingress === null) {
                return yield* Effect.fail(
                    new NetworkTunnelUnverifiedError({ tunnelId: input.id })
                )
            }
            const resources = ingress.edge.active?.status.resources ?? []
            if (isStackTunnel(resources, input.providerId, input.id)) {
                return yield* Effect.fail(
                    new NetworkTunnelInUseError({ tunnelId: input.id })
                )
            }
            const removed = yield* cloudflare.deleteTunnel({
                params: { providerId: input.providerId, id: input.id },
            })
            return { ok: removed.success }
        })
    }

    // ─── Reachability config ──────────────────────────────────────────────

    /**
     * Set or clear the node's public address, then answer the fresh console
     * state. The fleet verifies a new address points at this node; a refusal is
     * the fleet's error and is propagated, not folded into an empty state.
     */
    setReachabilityConfig(input: {
        publicAddress: string | null
    }): Effect.Effect<
        NetworkReachability,
        unknown,
        NetworkClientsPort | NetworkReadService
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const reachability = clients.effectFor(
                'fleet',
                reachabilityContract
            )
            yield* reachability.updateNodeNetworkConfig({
                publicAddress: input.publicAddress,
            })
            const reads = yield* NetworkReadService
            return yield* reads.reachability()
        })
    }

    // ─── Swarm data ───────────────────────────────────────────────────────

    /** Create one secret/config. The value goes in; only the summary comes out. */
    createSwarmData(
        input: NetworkSwarmDataCreateInput
    ): Effect.Effect<NetworkSwarmData, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const result = yield* runtime.swarmData.create(input)
            return toNetworkSwarmData(result.body)
        })
    }

    removeSwarmData(
        input: NetworkSwarmDataRemoveInput
    ): Effect.Effect<
        NetworkSwarmDataRemoveOutput,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            yield* runtime.swarmData.remove(input)
            return { ok: true as const }
        })
    }

    rotateSwarmData(
        input: NetworkSwarmDataRotateInput
    ): Effect.Effect<
        NetworkSwarmDataRotateOutput,
        unknown,
        NetworkClientsPort
    > {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const result = yield* runtime.swarmData.rotate(input)
            return result.body
        })
    }

    mountSwarmData(
        input: NetworkSwarmDataMountInput
    ): Effect.Effect<NetworkSwarmDataMountOutput, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const result = yield* runtime.swarmData.mount(input)
            return result.body
        })
    }

    unmountSwarmData(
        input: NetworkSwarmDataUnmountInput
    ): Effect.Effect<NetworkSwarmDataMountOutput, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const result = yield* runtime.swarmData.unmount(input)
            return result.body
        })
    }

    // ─── Docker networks ──────────────────────────────────────────────────

    createDockerNetwork(
        input: NetworkDockerNetworkCreateInput
    ): Effect.Effect<NetworkDockerNetworkCreated, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            const result = yield* runtime.networks.create(input)
            return result.body
        })
    }

    removeDockerNetwork(
        input: NetworkDockerNetworkRemoveInput
    ): Effect.Effect<{ ok: boolean }, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            yield* runtime.networks.remove(input)
            return { ok: true }
        })
    }

    connectDockerNetwork(
        input: NetworkDockerNetworkConnectInput
    ): Effect.Effect<{ ok: boolean }, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            yield* runtime.networks.connect(input)
            return { ok: true }
        })
    }

    disconnectDockerNetwork(
        input: NetworkDockerNetworkDisconnectInput
    ): Effect.Effect<{ ok: boolean }, unknown, NetworkClientsPort> {
        return Effect.gen(function* () {
            const clients = yield* NetworkClientsPort
            const runtime = clients.effectFor('runtime', dockerContract)
            yield* runtime.networks.disconnect(input)
            return { ok: true }
        })
    }
}

export type NetworkWriteServiceShape = NetworkWriteServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class NetworkWriteService extends Context.Service<
    NetworkWriteService,
    NetworkWriteServiceShape
>()('bff/NetworkWriteService') {
    static readonly live = NetworkWriteServiceImpl
}
