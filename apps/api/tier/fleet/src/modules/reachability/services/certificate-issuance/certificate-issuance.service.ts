/**
 * CertificateIssuanceService — manual and automatic ACME DNS-01 wildcard issuance.
 *
 * Every issuance is persisted as a `certificateRenewalAttempts` row before a dependency is
 * touched. Preflight refusals are recorded as `refused`; runtime CA/DNS/Traefik failures are
 * `failed`. Temporary `_acme-challenge` TXT records are always removed, and the certificate is only
 * reported as issued after it is stored, assigned and written to Traefik's certificate volume.
 */
import { resolveTxt as dnsResolveTxt } from 'node:dns/promises'

import { Context, Effect } from 'effect'

import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    CustomCertificateService,
    type TlsCertificateView,
} from '@deployer/shared/core/modules/domain/certificates/custom-certificate.service'
import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import { FleetConflict, FleetInvalid } from '@/core/fleet.errors'
import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServices,
} from '@/shared/dns/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type DnsProviderAccountRef,
} from '@/shared/dns/dns-provider.interface'

import { CertificateIssuanceRefused } from '../../reachability.errors'

import {
    AcmeClient,
    AcmeProtocolError,
    type AcmeClientLike,
} from './acme-client'
import {
    buildCsrDer,
    dns01TxtValue,
    generateAcmeAccountKey,
    generateCertificateKey,
    jwkFromPrivateKey,
    jwkThumbprint,
} from './acme-csr'
import {
    normalizeDomainInput,
    resolveDnsProviderZone,
    runCertificateReachabilityCheck,
    type CertificateReachabilityCheckPorts,
    type CertificateReachabilityChecklist,
    type ChecklistCheckKey,
} from './certificate-reachability-checklist'
import {
    CertificateRenewalAttemptRepository,
    type CertificateRenewalAttemptView,
} from './certificate-renewal-attempt.repository'

export type CertificateIssuanceInput = {
    readonly domain: string
    readonly wildcard?: boolean
    readonly dnsProviderId?: string | null
}

export type CertificateIssuanceOptions = {
    readonly trigger?: 'manual' | 'auto'
    readonly createdBy?: string | null
}

export type CertificateIssuanceRuntime = {
    readonly createClient: (options: {
        readonly directoryUrl: string
        readonly accountKeyPem: string
        readonly fetch?: typeof fetch
    }) => AcmeClientLike
    readonly generateAccountKey: () => {
        readonly privateKeyPem: string
        readonly publicKeyPem: string
    }
    readonly generateCertificateKey: () => string
    readonly buildCsr: (input: {
        readonly domains: readonly string[]
        readonly privateKeyPem: string
    }) => Buffer
    readonly resolveTxt: (name: string) => Promise<string[][]>
    readonly sleep: (ms: number) => Effect.Effect<void>
    readonly now: () => Date
    readonly fetch?: typeof fetch
    readonly pollIntervalMs: number
    readonly dnsTimeoutMs: number
    readonly authorizationTimeoutMs: number
    readonly orderTimeoutMs: number
}

const DEFAULT_RUNTIME: CertificateIssuanceRuntime = {
    createClient: (options) => new AcmeClient(options),
    generateAccountKey: generateAcmeAccountKey,
    generateCertificateKey,
    buildCsr: buildCsrDer,
    resolveTxt: (name) => dnsResolveTxt(name),
    sleep: (ms) => Effect.sleep(ms),
    now: () => new Date(),
    pollIntervalMs: 2_000,
    dnsTimeoutMs: 60_000,
    authorizationTimeoutMs: 120_000,
    orderTimeoutMs: 120_000,
}

export type CertificateIssuanceIssueResult = {
    readonly attempt: CertificateRenewalAttemptView
    readonly certificate: TlsCertificateView | null
}

export type CertificateIssuancePorts =
    | TlsSettingsService
    | TlsLaneConfigService
    | DnsProviderRegistryServices
    | CustomCertificateService
    | CertificateRenewalAttemptRepository
    | DatabasePort

export type CertificateIssuanceServiceShape = {
    readonly checkReachability: (
        input: CertificateIssuanceInput
    ) => Effect.Effect<
        CertificateReachabilityChecklist,
        never,
        CertificateReachabilityCheckPorts
    >
    readonly issue: (
        input: CertificateIssuanceInput,
        options?: CertificateIssuanceOptions
    ) => Effect.Effect<
        CertificateIssuanceIssueResult,
        | FleetInvalid
        | FleetConflict
        | CertificateIssuanceRefused
        | StorageFailure,
        CertificateIssuancePorts
    >
    readonly listAttempts: (input: {
        readonly host?: string
        readonly limit?: number
    }) => Effect.Effect<
        { readonly attempts: CertificateRenewalAttemptView[] },
        StorageFailure,
        CertificateRenewalAttemptRepository | DatabasePort
    >
}

const CHECK_FAILURE_CODES: Record<ChecklistCheckKey, string> = {
    accountEmail: 'account_email_invalid',
    ca: 'acme_ca_unreachable',
    dnsProvider: 'dns_provider_unavailable',
    challenge: 'challenge_unavailable',
    traefik: 'traefik_unavailable',
}

type IssuanceFailure = {
    readonly _tag: 'IssuanceFailure'
    readonly status: 'refused' | 'failed'
    readonly code: string
    readonly dependency: string
    readonly detail: string
    readonly certificateId?: string | null
}

const issuanceFailure = (
    input: Omit<IssuanceFailure, '_tag'>
): IssuanceFailure => ({ _tag: 'IssuanceFailure', ...input })

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const describeValue = (value: unknown): string => {
    if (typeof value === 'string') return value
    try {
        return JSON.stringify(value)
    } catch {
        return String(value)
    }
}

const tagOf = (error: unknown): string | null => {
    if (error !== null && typeof error === 'object' && '_tag' in error) {
        const tag = (error as { _tag?: unknown })._tag
        return typeof tag === 'string' ? tag : null
    }
    if (error instanceof Error) return error.name
    return null
}

type AcmeFailureStep =
    'account' | 'order' | 'challenge' | 'finalize' | 'certificate'

const ACME_FAILURE_CODES: Record<AcmeFailureStep, string> = {
    account: 'acme_account_failed',
    order: 'acme_order_failed',
    challenge: 'acme_challenge_failed',
    finalize: 'acme_finalize_failed',
    certificate: 'acme_certificate_download_failed',
}

function acmeFailure(
    error: unknown,
    step: AcmeFailureStep,
    caDirectoryUrl: string
): IssuanceFailure {
    const dependency = `ACME CA (${caDirectoryUrl})`
    const detail = describe(error)
    const type = error instanceof AcmeProtocolError ? (error.type ?? '') : ''
    if (/rate/i.test(type) || /rate\s*limit/i.test(detail)) {
        return issuanceFailure({
            status: 'failed',
            code: 'acme_rate_limited',
            dependency,
            detail,
        })
    }
    return issuanceFailure({
        status: 'failed',
        code: ACME_FAILURE_CODES[step],
        dependency,
        detail,
    })
}

type TxtWaitResult = {
    readonly ok: boolean
    readonly lastError: string | null
}

function waitForTxtRecords(input: {
    readonly name: string
    readonly expected: readonly string[]
    readonly resolveTxt: (name: string) => Promise<string[][]>
    readonly intervalMs: number
    readonly timeoutMs: number
    readonly sleep: (ms: number) => Effect.Effect<void>
}): Effect.Effect<TxtWaitResult> {
    return Effect.gen(function* () {
        const intervalMs = Math.max(1, input.intervalMs)
        const attempts = Math.max(1, Math.ceil(input.timeoutMs / intervalMs))
        let lastError: string | null = null
        for (let attempt = 0; attempt < attempts; attempt++) {
            let records: string[][] = []
            yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await input.resolveTxt(input.name)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            }).pipe(
                Effect.map((resolved) => {
                    records = resolved
                }),
                Effect.catch((error) => {
                    lastError = describe(error)
                    return Effect.void
                })
            )
            const values = new Set(
                records.map((chunks) => chunks.join('').trim())
            )
            if (input.expected.every((value) => values.has(value))) {
                return { ok: true, lastError: null }
            }
            if (attempt < attempts - 1) yield* input.sleep(intervalMs)
        }
        return { ok: false, lastError }
    })
}

function waitForAuthorization(
    client: AcmeClientLike,
    url: string,
    runtime: CertificateIssuanceRuntime
): Effect.Effect<
    { readonly ok: true } | { readonly ok: false; readonly detail: string },
    unknown
> {
    return Effect.gen(function* () {
        const intervalMs = Math.max(1, runtime.pollIntervalMs)
        const attempts = Math.max(
            1,
            Math.ceil(runtime.authorizationTimeoutMs / intervalMs)
        )
        for (let attempt = 0; attempt < attempts; attempt++) {
            const authz = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await client.fetchAuthorization(url)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            if (authz.status === 'valid') return { ok: true as const }
            if (
                authz.status === 'invalid' ||
                authz.status === 'revoked' ||
                authz.status === 'deactivated'
            ) {
                const challengeError = authz.challenges.find(
                    (challenge) => challenge.error !== undefined
                )?.error
                return {
                    ok: false as const,
                    detail: `ACME authorization for ${authz.identifier?.value ?? url} ended ${authz.status}${
                        challengeError === undefined
                            ? ''
                            : `: ${describeValue(challengeError)}`
                    }`,
                }
            }
            if (attempt < attempts - 1) yield* runtime.sleep(intervalMs)
        }
        return {
            ok: false as const,
            detail: `ACME authorization did not become valid within ${String(
                Math.round(runtime.authorizationTimeoutMs / 1000)
            )}s`,
        }
    })
}

function waitForOrderCertificate(
    client: AcmeClientLike,
    orderUrl: string,
    runtime: CertificateIssuanceRuntime
): Effect.Effect<
    | { readonly ok: true; readonly certificateUrl: string }
    | { readonly ok: false; readonly detail: string },
    unknown
> {
    return Effect.gen(function* () {
        const intervalMs = Math.max(1, runtime.pollIntervalMs)
        const attempts = Math.max(
            1,
            Math.ceil(runtime.orderTimeoutMs / intervalMs)
        )
        for (let attempt = 0; attempt < attempts; attempt++) {
            const order = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await client.fetchOrder(orderUrl)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) => error,
            })
            if (order.status === 'valid') {
                if (typeof order.certificate === 'string') {
                    return {
                        ok: true as const,
                        certificateUrl: order.certificate,
                    }
                }
                return {
                    ok: false as const,
                    detail: 'ACME order became valid without a certificate URL',
                }
            }
            if (order.status === 'invalid') {
                return {
                    ok: false as const,
                    detail: `ACME order ended invalid${
                        order.error === undefined
                            ? ''
                            : `: ${describeValue(order.error)}`
                    }`,
                }
            }
            if (attempt < attempts - 1) yield* runtime.sleep(intervalMs)
        }
        return {
            ok: false as const,
            detail: `ACME order did not become valid within ${String(
                Math.round(runtime.orderTimeoutMs / 1000)
            )}s`,
        }
    })
}

export class CertificateIssuanceService extends Context.Service<
    CertificateIssuanceService,
    CertificateIssuanceServiceShape
>()('fleet/CertificateIssuanceService') {
    static readonly live = class CertificateIssuanceServiceImpl implements CertificateIssuanceServiceShape {
        constructor(
            private readonly runtime: CertificateIssuanceRuntime = DEFAULT_RUNTIME
        ) {}

        checkReachability(
            input: CertificateIssuanceInput
        ): ReturnType<CertificateIssuanceServiceShape['checkReachability']> {
            return runCertificateReachabilityCheck({
                domain: input.domain,
                wildcard: input.wildcard,
                dnsProviderId: input.dnsProviderId,
                probeChallenge: true,
                fetch: this.runtime.fetch,
                now: this.runtime.now,
            })
        }

        listAttempts(input: {
            readonly host?: string
            readonly limit?: number
        }): ReturnType<CertificateIssuanceServiceShape['listAttempts']> {
            return Effect.gen(function* () {
                const repository = yield* CertificateRenewalAttemptRepository
                const attempts = yield* repository.list({
                    host: input.host?.trim().toLowerCase(),
                    limit: input.limit,
                })
                return { attempts }
            })
        }

        issue(
            input: CertificateIssuanceInput,
            options: CertificateIssuanceOptions = {}
        ): ReturnType<CertificateIssuanceServiceShape['issue']> {
            const runtime = this.runtime
            return Effect.gen(function* () {
                const parsed = normalizeDomainInput({
                    domain: input.domain,
                    wildcard: input.wildcard ?? true,
                })
                if (parsed === null) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `Invalid certificate domain '${input.domain}'`,
                        })
                    )
                }
                const { host, wildcard } = parsed
                const trigger = options.trigger ?? 'manual'
                const createdBy = options.createdBy ?? null
                const domains = wildcard ? [host, `*.${host}`] : [host]

                const settingsService = yield* TlsSettingsService
                const settings = yield* settingsService.read()
                const checklist = yield* runCertificateReachabilityCheck({
                    domain: host,
                    wildcard,
                    dnsProviderId: input.dnsProviderId ?? null,
                    probeChallenge: false,
                    fetch: runtime.fetch,
                    now: runtime.now,
                })

                const repository = yield* CertificateRenewalAttemptRepository
                const attempt = yield* repository.start({
                    host,
                    domains,
                    trigger,
                    challenge: settings.acme.challenge,
                    ca: settings.acme.ca,
                    checklist,
                    createdBy,
                })
                if (attempt === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `A certificate renewal for ${host} is already running`,
                        })
                    )
                }

                const finishFailure = (failure: IssuanceFailure) =>
                    Effect.gen(function* () {
                        yield* repository.finish(attempt.id, {
                            status: failure.status,
                            failureCode: failure.code,
                            detail: failure.detail,
                            certificateId: failure.certificateId ?? null,
                            checklist,
                        })
                        return yield* Effect.fail(
                            new CertificateIssuanceRefused({
                                code: failure.code,
                                dependency: failure.dependency,
                                detail: failure.detail,
                                attemptId: attempt.id,
                            })
                        )
                    })

                if (!checklist.ready) {
                    const failedCheck =
                        checklist.checks.find(
                            (check) => check.status === 'failed'
                        ) ??
                        checklist.checks.find((check) => check.status !== 'ok')
                    const check =
                        failedCheck ??
                        ({
                            key: 'traefik' as const,
                            detail: 'Reachability checklist is not ready',
                            dependency: null,
                        } as const)
                    const code =
                        check.dependency === 'TLS settings'
                            ? 'tls_settings_unavailable'
                            : CHECK_FAILURE_CODES[check.key]
                    return yield* finishFailure(
                        issuanceFailure({
                            status: 'refused',
                            code,
                            dependency:
                                check.dependency ?? 'Reachability checklist',
                            detail: check.detail,
                        })
                    )
                }

                const explicitProviderId = input.dnsProviderId?.trim()
                const configuredProviderId = settings.acme.dnsProviderId?.trim()
                const providerId =
                    explicitProviderId !== undefined &&
                    explicitProviderId !== ''
                        ? explicitProviderId
                        : configuredProviderId !== undefined &&
                            configuredProviderId !== ''
                          ? configuredProviderId
                          : null
                const dnsProviderDependency = providerId
                    ? `DNS provider ${providerId}`
                    : 'DNS provider account'
                const caDirectoryUrl = settings.acme.caDirectoryUrl
                const acmeDependency = `ACME CA (${caDirectoryUrl})`

                const work = Effect.gen(function* () {
                    const zone = yield* resolveDnsProviderZone({
                        providerId,
                        host,
                    })
                    if (!zone.ok) {
                        return yield* Effect.fail(
                            issuanceFailure({
                                status: 'failed',
                                code: 'dns_provider_unavailable',
                                dependency: dnsProviderDependency,
                                detail: zone.detail,
                            })
                        )
                    }
                    const registry = yield* DnsProviderRegistryService
                    const customCertificates = yield* CustomCertificateService

                    const storedAccount = yield* settingsService
                        .acmeAccount()
                        .pipe(
                            Effect.catch((error) =>
                                Effect.fail(
                                    issuanceFailure({
                                        status: 'failed',
                                        code: 'tls_settings_unavailable',
                                        dependency: 'TLS settings',
                                        detail: describe(error),
                                    })
                                )
                            )
                        )
                    const accountKeyPem =
                        storedAccount?.accountKeyPem ??
                        runtime.generateAccountKey().privateKeyPem
                    const client = runtime.createClient({
                        directoryUrl: caDirectoryUrl,
                        accountKeyPem,
                        ...(runtime.fetch === undefined
                            ? {}
                            : { fetch: runtime.fetch }),
                    })
                    const thumbprint = jwkThumbprint(
                        jwkFromPrivateKey(accountKeyPem)
                    )

                    const account = yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await client.ensureAccount({
                                existingAccountUrl:
                                    storedAccount?.accountUrl ?? null,
                                email: settings.acme.email,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (error) =>
                            acmeFailure(error, 'account', caDirectoryUrl),
                    })
                    if (storedAccount?.accountUrl !== account.accountUrl) {
                        yield* settingsService
                            .saveAcmeAccount({
                                accountUrl: account.accountUrl,
                                accountKeyPem,
                            })
                            .pipe(
                                Effect.catch((error) =>
                                    Effect.fail(
                                        issuanceFailure({
                                            status: 'failed',
                                            code: 'tls_settings_unavailable',
                                            dependency: 'TLS settings',
                                            detail: describe(error),
                                        })
                                    )
                                )
                            )
                    }

                    const order = yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await client.newOrder(domains)
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (error) =>
                            acmeFailure(error, 'order', caDirectoryUrl),
                    })

                    const createdRecords: {
                        readonly account: DnsProviderAccountRef
                        readonly zoneId: string
                        readonly id: string
                    }[] = []

                    const issued = yield* Effect.gen(function* () {
                        const challenges: {
                            readonly url: string
                            readonly txt: string
                        }[] = []
                        for (const authzUrl of order.authorizations) {
                            const authz = yield* Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    const result =
                                        await client.fetchAuthorization(
                                            authzUrl
                                        )
                                    signal.throwIfAborted()
                                    return result
                                },
                                catch: (error) =>
                                    acmeFailure(
                                        error,
                                        'challenge',
                                        caDirectoryUrl
                                    ),
                            })
                            const challenge = authz.challenges.find(
                                (candidate) => candidate.type === 'dns-01'
                            )
                            if (challenge === undefined) {
                                return yield* Effect.fail(
                                    issuanceFailure({
                                        status: 'failed',
                                        code: 'challenge_unavailable',
                                        dependency: 'ACME challenge (dns-01)',
                                        detail: `ACME authorization for ${authz.identifier?.value ?? host} offered no dns-01 challenge`,
                                    })
                                )
                            }
                            const txt = dns01TxtValue(
                                challenge.token,
                                thumbprint
                            )
                            const record = yield* registry
                                .createRecord(zone.account, {
                                    zoneId: zone.zoneId,
                                    type: 'TXT',
                                    name: `_acme-challenge.${host}`,
                                    content: txt,
                                    ttl: 120,
                                    proxied: false,
                                    comment: DEPLOYER_DNS_COMMENT,
                                })
                                .pipe(
                                    Effect.catch((error) =>
                                        Effect.fail(
                                            issuanceFailure({
                                                status: 'failed',
                                                code: 'challenge_unavailable',
                                                dependency:
                                                    dnsProviderDependency,
                                                detail: `Could not create DNS-01 TXT record _acme-challenge.${host}: ${describe(error)}`,
                                            })
                                        )
                                    )
                                )
                            if (record.id === '') {
                                return yield* Effect.fail(
                                    issuanceFailure({
                                        status: 'failed',
                                        code: 'challenge_unavailable',
                                        dependency: dnsProviderDependency,
                                        detail: `DNS provider accepted the TXT record for _acme-challenge.${host} but returned no record id`,
                                    })
                                )
                            }
                            createdRecords.push({
                                account: zone.account,
                                zoneId: zone.zoneId,
                                id: record.id,
                            })
                            challenges.push({ url: challenge.url, txt })
                        }

                        const propagated = yield* waitForTxtRecords({
                            name: `_acme-challenge.${host}`,
                            expected: challenges.map((entry) => entry.txt),
                            resolveTxt: runtime.resolveTxt,
                            intervalMs: runtime.pollIntervalMs,
                            timeoutMs: runtime.dnsTimeoutMs,
                            sleep: runtime.sleep,
                        })
                        if (!propagated.ok) {
                            return yield* Effect.fail(
                                issuanceFailure({
                                    status: 'failed',
                                    code: 'dns_propagation_timeout',
                                    dependency: dnsProviderDependency,
                                    detail: `DNS-01 TXT records for _acme-challenge.${host} did not propagate within ${String(Math.round(runtime.dnsTimeoutMs / 1000))}s${
                                        propagated.lastError === null
                                            ? ''
                                            : ` (last lookup error: ${propagated.lastError})`
                                    }`,
                                })
                            )
                        }

                        for (const challenge of challenges) {
                            yield* Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    const result =
                                        await client.respondChallenge(
                                            challenge.url
                                        )
                                    signal.throwIfAborted()
                                    return result
                                },
                                catch: (error) =>
                                    acmeFailure(
                                        error,
                                        'challenge',
                                        caDirectoryUrl
                                    ),
                            })
                        }
                        for (const authzUrl of order.authorizations) {
                            const valid = yield* waitForAuthorization(
                                client,
                                authzUrl,
                                runtime
                            ).pipe(
                                Effect.catch((error) =>
                                    Effect.fail(
                                        acmeFailure(
                                            error,
                                            'challenge',
                                            caDirectoryUrl
                                        )
                                    )
                                )
                            )
                            if (!valid.ok) {
                                return yield* Effect.fail(
                                    issuanceFailure({
                                        status: 'failed',
                                        code: 'acme_challenge_failed',
                                        dependency: acmeDependency,
                                        detail: valid.detail,
                                    })
                                )
                            }
                        }

                        const certificateKeyPem =
                            runtime.generateCertificateKey()
                        const csr = runtime.buildCsr({
                            domains,
                            privateKeyPem: certificateKeyPem,
                        })
                        yield* Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await client.finalizeOrder(
                                    order.finalize,
                                    csr
                                )
                                signal.throwIfAborted()
                                return result
                            },
                            catch: (error) =>
                                acmeFailure(error, 'finalize', caDirectoryUrl),
                        })
                        const finalized = yield* waitForOrderCertificate(
                            client,
                            order.orderUrl,
                            runtime
                        ).pipe(
                            Effect.catch((error) =>
                                Effect.fail(
                                    acmeFailure(error, 'order', caDirectoryUrl)
                                )
                            )
                        )
                        if (!finalized.ok) {
                            return yield* Effect.fail(
                                issuanceFailure({
                                    status: 'failed',
                                    code: 'acme_order_failed',
                                    dependency: acmeDependency,
                                    detail: finalized.detail,
                                })
                            )
                        }
                        const certificateChainPem = yield* Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await client.downloadCertificate(
                                    finalized.certificateUrl
                                )
                                signal.throwIfAborted()
                                return result
                            },
                            catch: (error) =>
                                acmeFailure(
                                    error,
                                    'certificate',
                                    caDirectoryUrl
                                ),
                        })
                        return { certificateChainPem, certificateKeyPem }
                    }).pipe(
                        Effect.ensuring(
                            Effect.suspend(() => {
                                const records = createdRecords.splice(0)
                                return Effect.forEach(
                                    records,
                                    (record) =>
                                        registry
                                            .deleteRecord(
                                                record.account,
                                                record.zoneId,
                                                record.id
                                            )
                                            .pipe(
                                                Effect.catch((error) =>
                                                    Effect.logWarning(
                                                        `Could not remove DNS-01 TXT record ${record.id}: ${describe(error)}`
                                                    )
                                                )
                                            ),
                                    { discard: true }
                                )
                            })
                        )
                    )

                    const uploaded = yield* customCertificates
                        .upload({
                            host,
                            certificateChainPem: issued.certificateChainPem,
                            privateKeyPem: issued.certificateKeyPem,
                            assignHostname: null,
                            projectDomainId: null,
                            createdBy,
                            source: 'acme',
                            domains,
                        })
                        .pipe(
                            Effect.catch((error) =>
                                Effect.fail(
                                    issuanceFailure({
                                        status: 'failed',
                                        code:
                                            tagOf(error) === 'StorageFailure'
                                                ? 'certificate_store_failed'
                                                : 'certificate_invalid',
                                        dependency: 'Certificate store',
                                        detail: describe(error),
                                    })
                                )
                            )
                        )
                    for (const identifier of domains) {
                        yield* customCertificates
                            .assign({
                                certificateId: uploaded.certificate.id,
                                hostname: identifier,
                                projectDomainId: null,
                                assignedBy: createdBy,
                            })
                            .pipe(
                                Effect.catch((error) =>
                                    Effect.fail(
                                        issuanceFailure({
                                            status: 'failed',
                                            code: 'certificate_assignment_failed',
                                            dependency: 'Certificate store',
                                            detail: describe(error),
                                            certificateId:
                                                uploaded.certificate.id,
                                        })
                                    )
                                )
                            )
                    }

                    const lanes = yield* TlsLaneConfigService
                    const applied = yield* lanes.apply().pipe(
                        Effect.catch((error) =>
                            Effect.fail(
                                issuanceFailure({
                                    status: 'failed',
                                    code: 'traefik_apply_failed',
                                    dependency:
                                        'Traefik certificate volume (TRAEFIK_CONFIG_BASE_PATH)',
                                    detail: describe(error),
                                    certificateId: uploaded.certificate.id,
                                })
                            )
                        )
                    )
                    if (!applied.written) {
                        return yield* Effect.fail(
                            issuanceFailure({
                                status: 'failed',
                                code: 'traefik_apply_failed',
                                dependency:
                                    'Traefik certificate volume (TRAEFIK_CONFIG_BASE_PATH)',
                                detail:
                                    applied.detail ??
                                    `Traefik certificate files were not written (${String(applied.certificateCount)} certificate(s))`,
                                certificateId: uploaded.certificate.id,
                            })
                        )
                    }
                    return {
                        certificate: uploaded.certificate,
                    }
                }).pipe(
                    Effect.catchTag('IssuanceFailure', (failure) =>
                        finishFailure(failure)
                    )
                )

                const completed = yield* work
                const finished = yield* repository.finish(attempt.id, {
                    status: 'succeeded',
                    failureCode: null,
                    detail: null,
                    certificateId: completed.certificate.id,
                    checklist,
                })
                return {
                    attempt: finished,
                    certificate: completed.certificate,
                }
            })
        }
    }
}
