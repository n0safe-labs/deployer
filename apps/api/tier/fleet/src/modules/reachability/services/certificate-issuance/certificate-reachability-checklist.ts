/**
 * Certificate reachability checklist: the preflight an operator sees before asking ACME for a
 * certificate, and the same preflight issuance runs before touching DNS or the CA.
 *
 * Every check either proves its dependency works (`ok`), names why it does not (`failed`), or says
 * it was skipped (`notChecked`). `ready` is true only when all five are `ok`.
 */
import { randomUUID } from 'node:crypto'

import { Effect } from 'effect'

import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServices,
} from '@/shared/dns/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type DnsProviderAccountRef,
} from '@/shared/dns/dns-provider.interface'

import { probeAcmeDirectory } from './acme-client'

export type ChecklistCheckKey =
    'accountEmail' | 'ca' | 'dnsProvider' | 'challenge' | 'traefik'

export type ChecklistCheckStatus = 'ok' | 'failed' | 'notChecked'

export type ChecklistCheck = {
    readonly key: ChecklistCheckKey
    readonly status: ChecklistCheckStatus
    readonly detail: string
    readonly dependency: string | null
}

export type CertificateReachabilityChecklist = {
    readonly host: string
    readonly wildcard: boolean
    readonly checkedAt: string
    readonly ready: boolean
    readonly checks: ChecklistCheck[]
}

export type CertificateReachabilityCheckInput = {
    readonly domain: string
    readonly wildcard?: boolean
    readonly dnsProviderId?: string | null
    /** Also create/delete a temporary TXT record to prove the provider can write DNS-01. */
    readonly probeChallenge?: boolean
    readonly fetch?: typeof fetch
    readonly now?: () => Date
}

export type CertificateReachabilityCheckPorts =
    TlsSettingsService | TlsLaneConfigService | DnsProviderRegistryServices

export type NormalizedDomainInput = {
    readonly host: string
    readonly wildcard: boolean
}

const CHECK_KEYS: readonly ChecklistCheckKey[] = [
    'accountEmail',
    'ca',
    'dnsProvider',
    'challenge',
    'traefik',
]

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * Normalize `example.com` / `*.example.com` / `EXAMPLE.COM.` into the base host and wildcard
 * flag, refusing malformed or single-label names.
 */
export function normalizeDomainInput(input: {
    readonly domain: string
    readonly wildcard?: boolean
}): NormalizedDomainInput | null {
    const raw = input.domain.trim().toLowerCase().replace(/\.$/, '')
    if (raw.length === 0 || raw.length > 255) return null
    const prefixed = raw.startsWith('*.')
    const wildcard = input.wildcard === true || prefixed
    const host = prefixed ? raw.slice(2) : raw
    if (host.length === 0 || host.length > 253 || host.includes('*')) {
        return null
    }
    const labels = host.split('.')
    if (labels.length < 2) return null
    if (!labels.every((label) => DNS_LABEL.test(label))) return null
    return { host, wildcard }
}

const ACME_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** `example.com`/`.org`/`.net` are reserved for documentation and rejected by public CAs. */
const RESERVED_EMAIL_DOMAIN = /(^|\.)example\.(com|net|org)$/i

/** Local mirror of the supervisor's ACME contact rule. */
export function isUsableAcmeEmail(email: string | undefined): boolean {
    const value = email?.trim()
    if (value === undefined || value === '') return false
    if (!ACME_EMAIL.test(value)) return false
    const domain = value.split('@')[1] ?? ''
    return !RESERVED_EMAIL_DOMAIN.test(domain)
}

export type DnsProviderResolution =
    | {
          readonly ok: true
          readonly account: DnsProviderAccountRef
          readonly zoneId: string
          readonly zoneName: string
      }
    | { readonly ok: false; readonly detail: string }

/** Resolve the configured DNS provider account and the zone that serves `host`. */
export function resolveDnsProviderZone(input: {
    readonly providerId: string | null
    readonly host: string
}): Effect.Effect<DnsProviderResolution, never, DnsProviderRegistryServices> {
    return Effect.gen(function* () {
        const providerId = input.providerId?.trim() ?? ''
        if (providerId === '') {
            return {
                ok: false as const,
                detail: 'No DNS provider account is configured for DNS-01',
            }
        }
        const registry = yield* DnsProviderRegistryService
        const types = yield* registry.listProviderTypes()
        const accounts: DnsProviderAccountRef[] = []
        for (const type of types) {
            accounts.push(...(yield* registry.listAccounts(type)))
        }
        const account = accounts.find(
            (candidate) => candidate.providerId === providerId
        )
        if (account === undefined) {
            return {
                ok: false as const,
                detail: `DNS provider account '${providerId}' was not found`,
            }
        }
        const zone = yield* registry.findZoneForHostname(account, input.host)
        if (zone === null) {
            return {
                ok: false as const,
                detail: `DNS provider account '${providerId}' does not manage the zone for ${input.host}`,
            }
        }
        return {
            ok: true as const,
            account,
            zoneId: zone.zoneId,
            zoneName: zone.zoneName,
        }
    }).pipe(
        Effect.catch((error) =>
            Effect.succeed({
                ok: false as const,
                detail: `DNS provider lookup failed: ${describe(error)}`,
            })
        )
    )
}

/** Run the five certificate reachability checks. Never fails: each dependency reports its own result. */
export function runCertificateReachabilityCheck(
    input: CertificateReachabilityCheckInput
): Effect.Effect<
    CertificateReachabilityChecklist,
    never,
    CertificateReachabilityCheckPorts
> {
    return Effect.gen(function* () {
        const now = input.now ?? (() => new Date())
        const checkedAt = now().toISOString()
        const parsed = normalizeDomainInput({
            domain: input.domain,
            wildcard: input.wildcard,
        })
        if (parsed === null) {
            return {
                host: input.domain.trim().toLowerCase(),
                wildcard:
                    input.wildcard === true ||
                    input.domain.trim().startsWith('*.'),
                checkedAt,
                ready: false,
                checks: CHECK_KEYS.map((key) => ({
                    key,
                    status: 'notChecked' as const,
                    detail: `Invalid domain '${input.domain}'`,
                    dependency: key === 'traefik' ? null : 'Domain',
                })),
            }
        }
        const { host, wildcard } = parsed

        const settingsService = yield* TlsSettingsService
        const settings = yield* settingsService
            .read()
            .pipe(Effect.catch(() => Effect.succeed(null)))
        if (settings === null) {
            return {
                host,
                wildcard,
                checkedAt,
                ready: false,
                checks: CHECK_KEYS.map((key) => ({
                    key,
                    status: 'notChecked' as const,
                    detail: 'TLS settings could not be read',
                    dependency: key === 'traefik' ? null : 'TLS settings',
                })),
            }
        }

        const { acme } = settings
        const checks: ChecklistCheck[] = []

        checks.push(
            isUsableAcmeEmail(acme.email)
                ? {
                      key: 'accountEmail',
                      status: 'ok',
                      detail: `ACME contact ${acme.email.trim()}`,
                      dependency: null,
                  }
                : {
                      key: 'accountEmail',
                      status: 'failed',
                      detail: `ACME contact email '${acme.email}' is missing, malformed or reserved`,
                      dependency: 'ACME account email',
                  }
        )

        const directoryUrl = acme.caDirectoryUrl.trim()
        if (directoryUrl === '') {
            checks.push({
                key: 'ca',
                status: 'failed',
                detail: 'No ACME CA directory URL is configured',
                dependency: 'ACME CA',
            })
        } else {
            const caCheck = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await probeAcmeDirectory(
                        directoryUrl,
                        input.fetch ?? globalThis.fetch
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            }).pipe(
                Effect.as({
                    key: 'ca',
                    status: 'ok',
                    detail: `ACME directory ${directoryUrl} advertises newNonce, newAccount and newOrder`,
                    dependency: null,
                } satisfies ChecklistCheck),
                Effect.catch((error) =>
                    Effect.succeed<ChecklistCheck>({
                        key: 'ca',
                        status: 'failed',
                        detail: `ACME directory ${directoryUrl} is unreachable: ${describe(error)}`,
                        dependency: `ACME CA (${directoryUrl})`,
                    })
                )
            )
            checks.push(caCheck)
        }

        const explicitProviderId = input.dnsProviderId?.trim()
        const configuredProviderId = acme.dnsProviderId?.trim()
        const providerId =
            explicitProviderId !== undefined && explicitProviderId !== ''
                ? explicitProviderId
                : configuredProviderId !== undefined &&
                    configuredProviderId !== ''
                  ? configuredProviderId
                  : null
        if (acme.challenge !== 'dns-01') {
            checks.push({
                key: 'dnsProvider',
                status: 'notChecked',
                detail: 'DNS-01 is not selected; DNS provider check skipped',
                dependency: null,
            })
        } else if (providerId === null) {
            checks.push({
                key: 'dnsProvider',
                status: 'failed',
                detail: 'No DNS provider account is configured for DNS-01',
                dependency: 'DNS provider account',
            })
        } else {
            const resolution = yield* resolveDnsProviderZone({
                providerId,
                host,
            })
            if (!resolution.ok) {
                checks.push({
                    key: 'dnsProvider',
                    status: 'failed',
                    detail: resolution.detail,
                    dependency: `DNS provider ${providerId}`,
                })
            } else if (input.probeChallenge !== true) {
                checks.push({
                    key: 'dnsProvider',
                    status: 'ok',
                    detail: `Account '${providerId}' owns zone ${resolution.zoneName}`,
                    dependency: null,
                })
            } else {
                const registry = yield* DnsProviderRegistryService
                const probeName = `_acme-challenge.${host}`
                const probeContent = `deployer-reachability-probe-${randomUUID()}`
                const created = yield* registry
                    .createRecord(resolution.account, {
                        zoneId: resolution.zoneId,
                        type: 'TXT',
                        name: probeName,
                        content: probeContent,
                        ttl: 120,
                        proxied: false,
                        comment: DEPLOYER_DNS_COMMENT,
                    })
                    .pipe(
                        Effect.map((record) => ({
                            ok: true as const,
                            record,
                        })),
                        Effect.catch((error) =>
                            Effect.succeed({
                                ok: false as const,
                                detail: describe(error),
                            })
                        )
                    )
                if (!created.ok) {
                    checks.push({
                        key: 'dnsProvider',
                        status: 'failed',
                        detail: `DNS provider '${providerId}' could not create the challenge TXT record: ${created.detail}`,
                        dependency: `DNS provider ${providerId}`,
                    })
                } else if (created.record.id === '') {
                    checks.push({
                        key: 'dnsProvider',
                        status: 'failed',
                        detail: `DNS provider '${providerId}' accepted the probe TXT record but returned no record id`,
                        dependency: `DNS provider ${providerId}`,
                    })
                } else {
                    const deleted = yield* registry
                        .deleteRecord(
                            resolution.account,
                            resolution.zoneId,
                            created.record.id
                        )
                        .pipe(
                            Effect.as({ ok: true as const }),
                            Effect.catch((error) =>
                                Effect.succeed({
                                    ok: false as const,
                                    detail: describe(error),
                                })
                            )
                        )
                    checks.push(
                        deleted.ok
                            ? {
                                  key: 'dnsProvider',
                                  status: 'ok',
                                  detail: `Account '${providerId}' owns zone ${resolution.zoneName} and accepted a challenge TXT record`,
                                  dependency: null,
                              }
                            : {
                                  key: 'dnsProvider',
                                  status: 'failed',
                                  detail: `Challenge probe record at ${probeName} could not be removed: ${deleted.detail}`,
                                  dependency: `DNS provider ${providerId}`,
                              }
                    )
                }
            }
        }

        // HTTP-01: Traefik's supervisor wires its own `httpchallenge` entrypoint only for
        // Traefik-managed ACME resolvers; there is no fleet-side file/route injection capability
        // that can answer an arbitrary ACME HTTP-01 token for platform-issued certificates. The
        // honest result is a typed `challenge_unavailable` refusal naming the missing solver.
        checks.push(
            acme.challenge === 'dns-01'
                ? {
                      key: 'challenge',
                      status: 'ok',
                      detail: 'DNS-01 challenge selected',
                      dependency: null,
                  }
                : {
                      key: 'challenge',
                      status: 'failed',
                      detail: wildcard
                          ? 'Wildcard certificate issuance requires the DNS-01 challenge; HTTP-01 cannot validate wildcards. Select dns-01 in TLS settings.'
                          : 'HTTP-01 certificate issuance is unavailable: no Traefik HTTP-01 challenge solver (traefik-http-01-solver) is wired for platform-issued certificates. Use dns-01 or obtain the certificate manually.',
                      dependency: wildcard
                          ? 'ACME challenge (dns-01)'
                          : 'traefik-http-01-solver',
                  }
        )

        const laneConfig = yield* TlsLaneConfigService
        const traefikCheck = yield* laneConfig.status().pipe(
            Effect.map((status): ChecklistCheck =>
                status.writable
                    ? {
                          key: 'traefik',
                          status: 'ok',
                          detail:
                              status.basePath === null
                                  ? 'Certificate volume is writable'
                                  : `Certificate volume writable at ${status.basePath}`,
                          dependency: null,
                      }
                    : {
                          key: 'traefik',
                          status: 'failed',
                          detail:
                              status.detail ??
                              'Traefik certificate volume is not writable',
                          dependency:
                              'Traefik certificate volume (TRAEFIK_CONFIG_BASE_PATH)',
                      }
            ),
            Effect.catch((error) =>
                Effect.succeed<ChecklistCheck>({
                    key: 'traefik',
                    status: 'failed',
                    detail: `Traefik certificate volume check failed: ${describe(error)}`,
                    dependency:
                        'Traefik certificate volume (TRAEFIK_CONFIG_BASE_PATH)',
                })
            )
        )
        checks.push(traefikCheck)

        return {
            host,
            wildcard,
            checkedAt,
            ready: checks.every((check) => check.status === 'ok'),
            checks,
        }
    })
}
