/**
 * ACME HTTP-01 solver service.
 *
 * The service owns the order state machine: account key generation/encryption,
 * directory/account lookup, order creation, HTTP-01 challenge persistence and
 * handler verification, challenge response, authorization/order polling with
 * persisted `Retry-After`/backoff (bounded attempts, injected clock/sleep),
 * finalize with a persisted private key/CSR, certificate download and local
 * X.509 validation, then completion or a typed persisted refusal.
 *
 * Every transition is persisted before the next remote call. A restarted
 * service instance resumes from the persisted account/order/challenges/
 * checkpoint and skips completed remote creates/forwards/finalizes. Caller
 * tenant identity is derived from the request tenant context, never from an
 * input field.
 */
import { Context, Effect, Option } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    AcmeHttp01CancelInput,
    AcmeHttp01ListQuery,
    AcmeHttp01StartInput,
} from '@deployer/fleet-contracts/modules/acme-http01/schemas'
import type {
    AcmeHttp01AttemptView,
    AcmeHttp01OrderView,
} from '@deployer/fleet-contracts/modules/acme-http01/schemas'
import type {
    AcmeHttp01AttemptKind,
    AcmeHttp01AuthorizationRecord,
} from '@deployer/schema/global/fleet/acme-http01'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import {
    buildCsrDer,
    generateAcmeAccountKey,
    generateCertificateKey,
    jwkFromPrivateKey,
    jwkThumbprint,
    keyAuthorization,
} from '../reachability/services/certificate-issuance/acme-csr'

import { AcmeHttp01Refused } from './acme-http01.errors'
import {
    AcmeHttp01ReachabilityProbePort,
    Http01ChallengeHandlerPort,
} from './acme-http01.ports'
import {
    AcmeHttp01Repository,
    toAcmeHttp01AttemptView,
    toAcmeHttp01OrderView,
    type AcmeHttp01AccountRecord,
    type AcmeHttp01OrderPatch,
    type AcmeHttp01OrderRecord,
    type AcmeHttp01RepositoryShape,
} from './acme-http01.repository'
import {
    ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
    ACME_HTTP01_MANUAL_PATH,
    ACME_HTTP01_WILDCARD_MANUAL_PATH,
    acmeHttp01RequestFingerprint,
    canonicalizeHttp01Hostname,
    checkpointRank,
    isActiveOrderStatus,
    isTerminalOrderStatus,
    isValidChallengeToken,
    mapRemoteOrderStatus,
    normalizeHttp01Domains,
    redactAcmeHttp01Detail,
    validateIssuedAcmeHttp01Certificate,
} from './acme-http01.rules'
import {
    AcmeHttp01FetchTransport,
    AcmeHttp01TransportError,
    type AcmeHttp01Order as RemoteOrder,
    type AcmeHttp01Transport,
} from './acme-http01.transport'

export type AcmeHttp01Runtime = {
    readonly createTransport: (options: {
        readonly directoryUrl: string
        readonly accountKeyPem: string
        readonly accountUrl?: string | null
        readonly fetch?: typeof fetch
    }) => AcmeHttp01Transport
    readonly generateAccountKey: () => {
        readonly privateKeyPem: string
        readonly publicKeyPem: string
    }
    readonly generateCertificateKey: () => string
    readonly buildCsr: (input: {
        readonly domains: readonly string[]
        readonly privateKeyPem: string
    }) => Buffer
    readonly sleep: (ms: number) => Effect.Effect<void>
    readonly now: () => Date
    /** Tenant/principal resolver; defaults to the request tenant ALS. */
    readonly organizationId?: () => string
    readonly defaultDirectoryUrl?: string
    readonly defaultContactEmail?: string
    readonly pollIntervalMs?: number
    readonly maxPollAttempts?: number
    readonly authorizationTimeoutMs?: number
    readonly orderTimeoutMs?: number
    readonly staleOrderMs?: number
    readonly challengeTtlMs?: number
    readonly maxRateLimitRetries?: number
    readonly maxRetryAfterMs?: number
    readonly reachabilityProbe?: 'optional' | 'required'
    readonly fetch?: typeof fetch
}

const DEFAULT_DIRECTORY_URL = 'https://acme-v02.api.letsencrypt.org/directory'
const DEFAULT_CONTACT_EMAIL = 'ops@example.invalid'

const DEFAULT_RUNTIME: AcmeHttp01Runtime = {
    createTransport: (options) => new AcmeHttp01FetchTransport(options),
    generateAccountKey: generateAcmeAccountKey,
    generateCertificateKey,
    buildCsr: buildCsrDer,
    sleep: (ms) => Effect.sleep(ms),
    now: () => new Date(),
    organizationId: currentOrganizationId,
    defaultDirectoryUrl: DEFAULT_DIRECTORY_URL,
    defaultContactEmail: DEFAULT_CONTACT_EMAIL,
    pollIntervalMs: 2_000,
    maxPollAttempts: 30,
    authorizationTimeoutMs: 120_000,
    orderTimeoutMs: 120_000,
    staleOrderMs: 30 * 60 * 1000,
    challengeTtlMs: 60 * 60 * 1000,
    maxRateLimitRetries: 3,
    maxRetryAfterMs: 5 * 60 * 1000,
    reachabilityProbe: 'optional',
}

const STEP_FAILURE_CODES: Record<string, string> = {
    directory: 'acme_directory_failed',
    newNonce: 'acme_nonce_failed',
    newAccount: 'acme_account_failed',
    newOrder: 'acme_order_failed',
    authorization: 'acme_authorization_failed',
    challenge: 'acme_challenge_failed',
    order: 'acme_order_failed',
    finalize: 'acme_finalize_failed',
    certificate: 'acme_certificate_download_failed',
}

type ClassifiedTransportError = {
    readonly rateLimited: boolean
    readonly retryAfterSeconds: number | null
    readonly detail: string
    readonly code: string
}

function classifyTransportError(
    error: unknown,
    step: string,
    failureCode?: string
): ClassifiedTransportError {
    const transportError =
        error instanceof AcmeHttp01TransportError ? error : null
    const rawDetail = transportError
        ? transportError.detail
        : error instanceof Error
          ? error.message
          : String(error)
    const type = transportError?.type ?? ''
    const rateLimited =
        transportError?.status === 429 ||
        /rate.?limit/i.test(type) ||
        /rate.?limit|too many requests/i.test(rawDetail)
    return {
        rateLimited,
        retryAfterSeconds: transportError?.retryAfterSeconds ?? null,
        detail: redactAcmeHttp01Detail(rawDetail),
        code:
            failureCode ??
            (rateLimited
                ? 'acme_rate_limited'
                : (STEP_FAILURE_CODES[step] ?? 'acme_request_failed')),
    }
}

function parseOptionalDate(value: string | undefined | null): Date | null {
    if (value === undefined || value === null) return null
    const millis = Date.parse(value)
    return Number.isNaN(millis) ? null : new Date(millis)
}

type Settled<A, E> =
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly error: E }

function settle<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<Settled<A, E>, never, R> {
    return effect.pipe(
        Effect.match({
            onFailure: (error) => ({ ok: false as const, error }),
            onSuccess: (value) => ({ ok: true as const, value }),
        })
    )
}

function orderManualPath(code: string | null): string {
    if (
        code === 'wildcard_requires_dns01' ||
        code === 'challenge_unsupported'
    ) {
        return ACME_HTTP01_WILDCARD_MANUAL_PATH
    }
    if (code === 'challenge_service_unavailable') {
        return ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH
    }
    return ACME_HTTP01_MANUAL_PATH
}

function normalizeStartDomains(input: AcmeHttp01StartInput):
    | {
          readonly ok: true
          readonly hostname: string
          readonly domains: string[]
          readonly wildcardDomain: string | null
          readonly ownerKind:
              'status_page_custom_domain' | 'custom_certificate' | null
          readonly ownerId: string | null
      }
    | { readonly ok: false; readonly reason: string } {
    const normalizedPairs = [
        input.ownerKind ?? null,
        input.ownerId ?? null,
    ] as const
    if ((normalizedPairs[0] === null) !== (normalizedPairs[1] === null)) {
        return {
            ok: false,
            reason: 'ownerKind and ownerId must be supplied together.',
        }
    }
    const rawDomains = input.domains.map((domain) =>
        domain.trim().toLowerCase()
    )
    const wildcardDomain =
        rawDomains.find(
            (domain) => domain.startsWith('*.') || domain.includes('*')
        ) ?? null
    if (wildcardDomain !== null) {
        const base = wildcardDomain.replace(/^\*\./, '').replace(/\*/g, '')
        const parsedBase = canonicalizeHttp01Hostname(base)
        if (!parsedBase.ok) {
            return { ok: false, reason: parsedBase.reason }
        }
        return {
            ok: true,
            hostname: parsedBase.hostname,
            domains: rawDomains,
            wildcardDomain,
            ownerKind: normalizedPairs[0],
            ownerId: normalizedPairs[1],
        }
    }
    const normalized = normalizeHttp01Domains(rawDomains, input.hostname)
    if (!normalized.ok) {
        return { ok: false, reason: normalized.reason }
    }
    return {
        ok: true,
        hostname: normalized.hostname,
        domains: normalized.domains,
        wildcardDomain: null,
        ownerKind: normalizedPairs[0],
        ownerId: normalizedPairs[1],
    }
}

export type AcmeHttp01ServiceError =
    | AcmeHttp01Refused
    | FleetInvalid
    | FleetConflict
    | FleetNotFound
    | StorageFailure

export type AcmeHttp01ServiceRequirements =
    AcmeHttp01Repository | RequirementsOf<AcmeHttp01RepositoryShape>

export type AcmeHttp01ServiceShape = {
    readonly start: (
        input: AcmeHttp01StartInput,
        options?: { readonly actorId?: string | null }
    ) => Effect.Effect<
        AcmeHttp01OrderView,
        AcmeHttp01ServiceError,
        AcmeHttp01ServiceRequirements
    >
    readonly resume: (
        orderId: string,
        options?: { readonly actorId?: string | null }
    ) => Effect.Effect<
        AcmeHttp01OrderView,
        AcmeHttp01ServiceError,
        AcmeHttp01ServiceRequirements
    >
    readonly get: (
        orderId: string
    ) => Effect.Effect<
        AcmeHttp01OrderView,
        FleetNotFound | StorageFailure,
        AcmeHttp01ServiceRequirements
    >
    readonly list: (
        query: AcmeHttp01ListQuery
    ) => Effect.Effect<
        { readonly orders: AcmeHttp01OrderView[] },
        StorageFailure,
        AcmeHttp01ServiceRequirements
    >
    readonly cancel: (
        orderId: string,
        input?: AcmeHttp01CancelInput,
        options?: { readonly actorId?: string | null }
    ) => Effect.Effect<
        AcmeHttp01OrderView,
        FleetNotFound | FleetConflict | StorageFailure,
        AcmeHttp01ServiceRequirements
    >
    readonly retry: (
        orderId: string,
        options?: { readonly actorId?: string | null }
    ) => Effect.Effect<
        AcmeHttp01OrderView,
        AcmeHttp01ServiceError,
        AcmeHttp01ServiceRequirements
    >
    readonly attempts: (
        orderId: string,
        limit?: number
    ) => Effect.Effect<
        { readonly attempts: AcmeHttp01AttemptView[] },
        FleetNotFound | StorageFailure,
        AcmeHttp01ServiceRequirements
    >
}

export class AcmeHttp01Service extends Context.Service<
    AcmeHttp01Service,
    AcmeHttp01ServiceShape
>()('fleet/AcmeHttp01Service') {
    static readonly live = class AcmeHttp01ServiceImpl implements AcmeHttp01ServiceShape {
        constructor(
            private readonly runtime: AcmeHttp01Runtime = DEFAULT_RUNTIME
        ) {}

        private now(): Date {
            return this.runtime.now()
        }

        private organizationId(): string {
            const resolve = this.runtime.organizationId ?? currentOrganizationId
            return resolve()
        }

        private pollIntervalMs(): number {
            return Math.max(1, this.runtime.pollIntervalMs ?? 2_000)
        }

        private maxPollAttempts(): number {
            return Math.max(1, this.runtime.maxPollAttempts ?? 30)
        }

        private maxRateLimitRetries(): number {
            return Math.max(0, this.runtime.maxRateLimitRetries ?? 3)
        }

        private maxRetryAfterMs(): number {
            return Math.max(1, this.runtime.maxRetryAfterMs ?? 300_000)
        }

        private pollDelay(
            retryAfterSeconds: number | null,
            attempt: number
        ): number {
            const exponential =
                this.pollIntervalMs() *
                2 ** Math.min(Math.max(0, attempt - 1), 4)
            const requested =
                retryAfterSeconds !== null && retryAfterSeconds >= 0
                    ? retryAfterSeconds * 1000
                    : 0
            return Math.max(
                1,
                Math.min(
                    this.maxRetryAfterMs(),
                    Math.max(exponential, requested)
                )
            )
        }

        private createTransport(
            directoryUrl: string,
            account: AcmeHttp01AccountRecord
        ): AcmeHttp01Transport {
            return this.runtime.createTransport({
                directoryUrl,
                accountKeyPem: account.accountKeyPem,
                accountUrl: account.accountUrl,
                ...(this.runtime.fetch === undefined
                    ? {}
                    : { fetch: this.runtime.fetch }),
            })
        }

        start(
            input: AcmeHttp01StartInput,
            options: { readonly actorId?: string | null } = {}
        ): ReturnType<AcmeHttp01ServiceShape['start']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const normalized = normalizeStartDomains(input)
                if (!normalized.ok) {
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: normalized.reason })
                    )
                }
                const idempotencyKey = input.idempotencyKey.trim()
                if (
                    idempotencyKey.length === 0 ||
                    idempotencyKey.length > 200
                ) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'idempotencyKey must be 1..200 characters.',
                        })
                    )
                }
                let configuredDirectoryUrl: string | undefined
                let configuredContactEmail: string | undefined
                if (
                    input.directoryUrl === undefined ||
                    input.contactEmail === undefined
                ) {
                    const settingsOption =
                        yield* Effect.serviceOption(TlsSettingsService)
                    if (Option.isSome(settingsOption)) {
                        const settings = yield* settingsOption.value
                            .read()
                            .pipe(
                                Effect.match({
                                    onFailure: () => null,
                                    onSuccess: (value) => value,
                                })
                            )
                        if (settings !== null) {
                            const settingsDirectoryUrl =
                                settings.acme.caDirectoryUrl.trim()
                            if (settingsDirectoryUrl.length > 0) {
                                configuredDirectoryUrl = settingsDirectoryUrl
                            }
                            const settingsContactEmail =
                                settings.acme.email.trim()
                            if (settingsContactEmail.length > 0) {
                                configuredContactEmail = settingsContactEmail
                            }
                        }
                    }
                }
                const directoryUrl = (
                    input.directoryUrl ??
                    configuredDirectoryUrl ??
                    this.runtime.defaultDirectoryUrl ??
                    DEFAULT_DIRECTORY_URL
                ).trim()
                if (
                    directoryUrl.length < 8 ||
                    directoryUrl.length > 2048 ||
                    !directoryUrl.startsWith('https://')
                ) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'directoryUrl must be an https:// ACME v2 directory URL.',
                        })
                    )
                }
                const contactEmail = (
                    input.contactEmail ??
                    configuredContactEmail ??
                    this.runtime.defaultContactEmail ??
                    DEFAULT_CONTACT_EMAIL
                ).trim()
                if (
                    contactEmail.length < 3 ||
                    contactEmail.length > 320 ||
                    !contactEmail.includes('@')
                ) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'contactEmail must be a valid contact email address (3..320 characters).',
                        })
                    )
                }
                const fingerprint = acmeHttp01RequestFingerprint({
                    hostname: normalized.hostname,
                    domains: normalized.domains,
                    directoryUrl,
                    contactEmail,
                    ownerKind: normalized.ownerKind,
                    ownerId: normalized.ownerId,
                })

                const byIdempotency = yield* repository.findOrderByIdempotency({
                    organizationId,
                    idempotencyKey,
                })
                if (byIdempotency !== null) {
                    if (byIdempotency.requestFingerprint !== fingerprint) {
                        return yield* Effect.fail(
                            new FleetConflict({
                                reason: `Idempotency key '${idempotencyKey}' was already used for a different ACME HTTP-01 request.`,
                            })
                        )
                    }
                    return toAcmeHttp01OrderView(byIdempotency)
                }

                const activeForHostname =
                    yield* repository.findActiveOrderByHostname({
                        organizationId,
                        hostname: normalized.hostname,
                    })
                if (activeForHostname !== null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `An ACME HTTP-01 order for ${normalized.hostname} is already active. Resume or cancel it before starting another.`,
                        })
                    )
                }

                let account = yield* repository.findAccount({
                    organizationId,
                    directoryUrl,
                })
                if (account === null) {
                    const key = this.runtime.generateAccountKey()
                    const thumbprint = jwkThumbprint(
                        jwkFromPrivateKey(key.privateKeyPem)
                    )
                    const createdAccount = yield* repository.createAccount({
                        scope: 'organization',
                        organizationId,
                        scopeKey: organizationId,
                        directoryUrl,
                        contactEmail,
                        accountKeyPem: key.privateKeyPem,
                        jwkThumbprint: thumbprint,
                        status: 'active',
                        now: this.now(),
                    })
                    account =
                        createdAccount ??
                        (yield* repository.findAccount({
                            organizationId,
                            directoryUrl,
                        }))
                }
                if (account === null) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: 'The ACME HTTP-01 account row could not be created or loaded.',
                        })
                    )
                }
                const created = yield* repository.createOrder({
                    organizationId,
                    ownerKind: normalized.ownerKind,
                    ownerId: normalized.ownerId,
                    idempotencyKey,
                    requestFingerprint: fingerprint,
                    hostname: normalized.hostname,
                    domains: normalized.domains,
                    accountId: account.id,
                    now: this.now(),
                })
                if (created === null) {
                    const raced = yield* repository.findOrderByIdempotency({
                        organizationId,
                        idempotencyKey,
                    })
                    if (raced !== null) {
                        if (raced.requestFingerprint !== fingerprint) {
                            return yield* Effect.fail(
                                new FleetConflict({
                                    reason: `Idempotency key '${idempotencyKey}' was already used for a different ACME HTTP-01 request.`,
                                })
                            )
                        }
                        return toAcmeHttp01OrderView(raced)
                    }
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `An ACME HTTP-01 order for ${normalized.hostname} is already active or conflicts with an existing order.`,
                        })
                    )
                }

                return yield* this.advanceOrder(
                    created.id,
                    options.actorId ?? null
                )
            })
        }

        resume(
            orderId: string,
            options: { readonly actorId?: string | null } = {}
        ): ReturnType<AcmeHttp01ServiceShape['resume']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const order = yield* repository.findOrderById({
                    organizationId,
                    id: orderId,
                })
                if (order === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                if (order.status === 'valid') {
                    return toAcmeHttp01OrderView(order)
                }
                if (isTerminalOrderStatus(order.status)) {
                    return yield* Effect.fail(
                        new AcmeHttp01Refused({
                            orderId: order.id,
                            code: order.refusalCode ?? `order_${order.status}`,
                            dependency:
                                order.refusalDependency ?? 'ACME HTTP-01 order',
                            detail:
                                order.refusalDetail ??
                                order.error ??
                                `ACME HTTP-01 order is ${order.status}.`,
                            manualPath: orderManualPath(order.refusalCode),
                        })
                    )
                }
                return yield* this.advanceOrder(
                    order.id,
                    options.actorId ?? null
                )
            })
        }

        /** Internal state machine; private via closure on the instance. */
        private advanceOrder(
            orderId: string,
            actorId: string | null
        ): Effect.Effect<
            AcmeHttp01OrderView,
            AcmeHttp01ServiceError,
            AcmeHttp01ServiceRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const foundOrder = yield* repository.findOrderById({
                    organizationId,
                    id: orderId,
                })
                if (foundOrder === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                let order: AcmeHttp01OrderRecord = foundOrder
                if (order.status === 'valid') {
                    return toAcmeHttp01OrderView(order)
                }
                if (isTerminalOrderStatus(order.status)) {
                    return yield* Effect.fail(
                        new AcmeHttp01Refused({
                            orderId: order.id,
                            code: order.refusalCode ?? `order_${order.status}`,
                            dependency:
                                order.refusalDependency ?? 'ACME HTTP-01 order',
                            detail:
                                order.refusalDetail ??
                                order.error ??
                                `ACME HTTP-01 order is ${order.status}.`,
                            manualPath: orderManualPath(order.refusalCode),
                        })
                    )
                }

                const commit = (
                    patch: AcmeHttp01OrderPatch,
                    audit: {
                        readonly kind: AcmeHttp01AttemptKind
                        readonly step: string
                        readonly metadata?: Record<string, unknown>
                    }
                ): Effect.Effect<
                    AcmeHttp01OrderRecord,
                    StorageFailure,
                    AcmeHttp01ServiceRequirements
                > =>
                    Effect.gen({ self: this }, function* () {
                        const commitNow = this.now()
                        const nextAttempt = order.attemptCount + 1
                        const updated = yield* repository.updateOrder({
                            organizationId: order.organizationId,
                            id: order.id,
                            patch: {
                                ...patch,
                                attemptCount: nextAttempt,
                                updatedAt: patch.updatedAt ?? commitNow,
                            },
                        })
                        if (updated === null) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        `ACME HTTP-01 order '${order.id}' was not found while updating.`
                                    ),
                                })
                            )
                        }
                        yield* repository.recordAttempt({
                            orderId: updated.id,
                            organizationId: updated.organizationId,
                            attemptNumber: nextAttempt,
                            kind: audit.kind,
                            step: audit.step.slice(0, 64),
                            orderStatus: updated.status,
                            refusalCode: updated.refusalCode,
                            refusalDependency: updated.refusalDependency,
                            refusalDetail: updated.refusalDetail,
                            error: updated.error,
                            metadata: audit.metadata ?? {},
                            actorId,
                            occurredAt: commitNow,
                        })
                        order = updated
                        return updated
                    })

                const failOrder = (input: {
                    readonly status:
                        'refused' | 'failed' | 'expired' | 'invalid'
                    readonly code: string
                    readonly dependency: string
                    readonly detail: string
                    readonly manualPath: string
                    readonly step: string
                    readonly clearCertificate?: boolean
                }): Effect.Effect<
                    never,
                    AcmeHttp01Refused | StorageFailure,
                    AcmeHttp01ServiceRequirements
                > =>
                    Effect.gen({ self: this }, function* () {
                        const now = this.now()
                        const detail = redactAcmeHttp01Detail(input.detail)
                        const updated = yield* commit(
                            {
                                status: input.status,
                                refusalCode: input.code.slice(0, 120),
                                refusalDependency: input.dependency.slice(
                                    0,
                                    200
                                ),
                                refusalDetail: detail,
                                error: redactAcmeHttp01Detail(detail),
                                completedAt: now,
                                retryAfter: null,
                                backoffUntil: null,
                                ...(input.clearCertificate === true
                                    ? {
                                          certificateSubject: null,
                                          certificateIssuer: null,
                                          certificateSerial: null,
                                          certificateFingerprintSha256: null,
                                          certificateNotBefore: null,
                                          certificateNotAfter: null,
                                          certificateSans: [],
                                          certificatePem: null,
                                          certificatePrivateKeyPem: null,
                                          certificateIssuedAt: null,
                                      }
                                    : {}),
                            },
                            {
                                kind: 'refusal',
                                step: input.step,
                                metadata: {
                                    code: input.code,
                                    dependency: input.dependency,
                                    manualPath: input.manualPath,
                                },
                            }
                        )
                        yield* repository.revokeChallengesForOrder({
                            orderId: updated.id,
                            now: this.now(),
                        })
                        return yield* Effect.fail(
                            new AcmeHttp01Refused({
                                orderId: updated.id,
                                code: input.code,
                                dependency: input.dependency,
                                detail,
                                manualPath: input.manualPath,
                            })
                        )
                    })

                const foundAccount = yield* repository.findAccountById(
                    order.accountId
                )
                if (foundAccount === null) {
                    return yield* failOrder({
                        status: 'refused',
                        code: 'account_unavailable',
                        dependency: 'ACME HTTP-01 account',
                        detail: 'The persisted ACME HTTP-01 account row is missing for this order.',
                        manualPath: ACME_HTTP01_MANUAL_PATH,
                        step: 'account',
                    })
                }
                let account: AcmeHttp01AccountRecord = foundAccount
                const directoryUrl = account.directoryUrl
                const caDependency = `ACME CA (${directoryUrl})`
                if (account.status !== 'active') {
                    return yield* failOrder({
                        status: 'refused',
                        code: 'account_disabled',
                        dependency: `ACME account (${directoryUrl})`,
                        detail: 'The stored ACME HTTP-01 account is disabled.',
                        manualPath: ACME_HTTP01_MANUAL_PATH,
                        step: 'account',
                    })
                }
                const transport = this.createTransport(directoryUrl, account)

                const runRemote = <A>(
                    step: string,
                    operation: () => Promise<A>,
                    failureCode: string
                ): Effect.Effect<
                    A,
                    AcmeHttp01Refused | StorageFailure,
                    AcmeHttp01ServiceRequirements
                > =>
                    Effect.gen({ self: this }, function* () {
                        let rateRetries = 0
                        for (;;) {
                            const attempted = yield* settle(
                                Effect.tryPromise({
                                    try: async (signal) => {
                                        signal.throwIfAborted()
                                        const result = await operation()
                                        signal.throwIfAborted()
                                        return result
                                    },
                                    catch: (error) => error,
                                })
                            )
                            if (attempted.ok) {
                                return attempted.value
                            }
                            const classified = classifyTransportError(
                                attempted.error,
                                step,
                                failureCode
                            )
                            if (
                                classified.rateLimited &&
                                rateRetries < this.maxRateLimitRetries()
                            ) {
                                const retryAfterMs =
                                    classified.retryAfterSeconds !== null
                                        ? classified.retryAfterSeconds * 1000
                                        : Math.min(
                                              this.maxRetryAfterMs(),
                                              this.pollIntervalMs() *
                                                  2 ** (rateRetries + 1)
                                          )
                                if (retryAfterMs <= this.maxRetryAfterMs()) {
                                    rateRetries += 1
                                    const now = this.now()
                                    const retryAt = new Date(
                                        now.getTime() + retryAfterMs
                                    )
                                    order = yield* commit(
                                        {
                                            status:
                                                order.status === 'pending'
                                                    ? 'processing'
                                                    : order.status,
                                            retryAfter: retryAt,
                                            backoffUntil: retryAt,
                                            runMetadata: {
                                                ...order.runMetadata,
                                                lastRateLimitAt:
                                                    now.toISOString(),
                                                nextPollAt:
                                                    retryAt.toISOString(),
                                                rateLimitRetries: rateRetries,
                                            },
                                        },
                                        {
                                            kind: 'rate_limited',
                                            step,
                                            metadata: {
                                                retryAfterSeconds:
                                                    classified.retryAfterSeconds,
                                                delayMs: retryAfterMs,
                                            },
                                        }
                                    )
                                    yield* this.runtime.sleep(retryAfterMs)
                                    continue
                                }
                            }
                            return yield* failOrder({
                                status: 'failed',
                                code: classified.rateLimited
                                    ? 'acme_rate_limited'
                                    : classified.code,
                                dependency: caDependency,
                                detail: classified.detail,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step,
                            })
                        }
                    })

                // Wildcard names cannot pass HTTP-01; refuse/persist before any remote call.
                const wildcardDomain = order.domains.find(
                    (domain) => domain.startsWith('*.') || domain.includes('*')
                )
                if (wildcardDomain !== undefined) {
                    return yield* failOrder({
                        status: 'refused',
                        code: 'wildcard_requires_dns01',
                        dependency: 'DNS-01',
                        detail: `Wildcard domain ${wildcardDomain} requires DNS-01; HTTP-01 cannot validate wildcard identifiers.`,
                        manualPath: ACME_HTTP01_WILDCARD_MANUAL_PATH,
                        step: 'challenge_selection',
                    })
                }

                const expiryNow = this.now()
                if (
                    order.expiresAt !== null &&
                    expiryNow.getTime() >= order.expiresAt.getTime()
                ) {
                    return yield* failOrder({
                        status: 'expired',
                        code: 'order_expired',
                        dependency: caDependency,
                        detail: `ACME HTTP-01 order expired at ${order.expiresAt.toISOString()}.`,
                        manualPath: ACME_HTTP01_MANUAL_PATH,
                        step: 'expiry',
                    })
                }
                const staleOrderMs = this.runtime.staleOrderMs ?? 30 * 60 * 1000
                if (
                    isActiveOrderStatus(order.status) &&
                    expiryNow.getTime() - order.updatedAt.getTime() >
                        staleOrderMs
                ) {
                    return yield* failOrder({
                        status: 'expired',
                        code: 'order_stale',
                        dependency: 'ACME HTTP-01 order',
                        detail: `ACME HTTP-01 order was stale for more than ${String(
                            Math.round(staleOrderMs / 1000)
                        )}s before it finished.`,
                        manualPath: ACME_HTTP01_MANUAL_PATH,
                        step: 'stale',
                    })
                }

                // ── Account registration (local key already persisted) ────────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('account_ready')
                ) {
                    if (account.accountUrl === null) {
                        yield* runRemote(
                            'directory',
                            () => transport.directory(),
                            'acme_directory_failed'
                        )
                        let accountUrl: string | null = null
                        const lookupAccount = transport.lookupAccount
                        if (typeof lookupAccount === 'function') {
                            accountUrl = yield* runRemote(
                                'newAccount',
                                () => lookupAccount(account.contactEmail),
                                'acme_account_failed'
                            )
                        }
                        if (accountUrl === null) {
                            const ensured = yield* runRemote(
                                'newAccount',
                                () =>
                                    transport.ensureAccount({
                                        existingAccountUrl: null,
                                        email: account.contactEmail,
                                    }),
                                'acme_account_failed'
                            )
                            accountUrl = ensured.accountUrl
                        }
                        yield* repository.updateAccount(account.id, {
                            accountUrl,
                            lastUsedAt: this.now(),
                            updatedAt: this.now(),
                        })
                        account = {
                            ...account,
                            accountUrl,
                            lastUsedAt: this.now(),
                        }
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'account_ready',
                            runMetadata: {
                                ...order.runMetadata,
                                accountReadyAt: this.now().toISOString(),
                            },
                        },
                        { kind: 'transition', step: 'account_ready' }
                    )
                }

                // ── Order creation (persist order before remote) ──────────────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('order_created')
                ) {
                    if (order.orderUrl === null) {
                        const created = yield* runRemote(
                            'newOrder',
                            () => transport.newOrder(order.domains),
                            'acme_order_failed'
                        )
                        if (created.authorizations.length === 0) {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'acme_order_failed',
                                dependency: caDependency,
                                detail: 'ACME order response contained no authorization URLs.',
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'newOrder',
                            })
                        }
                        const remoteStatus =
                            mapRemoteOrderStatus(created.status) ?? 'pending'
                        order = yield* commit(
                            {
                                checkpoint: 'order_created',
                                orderUrl: created.orderUrl,
                                finalizeUrl: created.finalize,
                                authzUrl: created.authorizations[0] ?? null,
                                challengeUrl: null,
                                status:
                                    remoteStatus === 'invalid' ||
                                    remoteStatus === 'expired'
                                        ? 'pending'
                                        : remoteStatus,
                                expiresAt:
                                    parseOptionalDate(created.expiresAt) ??
                                    order.expiresAt,
                                runMetadata: {
                                    ...order.runMetadata,
                                    authorizationUrls: [
                                        ...created.authorizations,
                                    ],
                                    orderCreatedAt: this.now().toISOString(),
                                },
                            },
                            {
                                kind: 'transition',
                                step: 'order_created',
                                metadata: {
                                    authorizationCount:
                                        created.authorizations.length,
                                },
                            }
                        )
                    } else {
                        order = yield* commit(
                            { checkpoint: 'order_created' },
                            { kind: 'transition', step: 'order_created' }
                        )
                    }
                }

                // ── Authorization fetch + HTTP-01 token persistence ───────────
                let challenges = yield* repository.findChallengesByOrder({
                    orderId: order.id,
                })
                const needsAuthorizationFetch =
                    checkpointRank(order.checkpoint) <
                        checkpointRank('authorization_fetched') ||
                    order.authorizations.length === 0
                if (needsAuthorizationFetch) {
                    let authzUrls: string[] = order.authorizations.map(
                        (record) => record.authzUrl
                    )
                    if (authzUrls.length === 0) {
                        const stored = order.runMetadata.authorizationUrls
                        if (Array.isArray(stored)) {
                            authzUrls = stored.filter(
                                (value): value is string =>
                                    typeof value === 'string'
                            )
                        }
                    }
                    if (authzUrls.length === 0 && order.orderUrl !== null) {
                        const orderUrl = order.orderUrl
                        const fetched = yield* runRemote(
                            'order',
                            () => transport.fetchOrder(orderUrl),
                            'acme_order_failed'
                        )
                        authzUrls = [...(fetched.authorizations ?? [])]
                    }
                    if (authzUrls.length === 0 && order.authzUrl !== null) {
                        authzUrls = [order.authzUrl]
                    }
                    if (authzUrls.length === 0) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'acme_order_failed',
                            dependency: caDependency,
                            detail: 'ACME order has no authorization URLs to satisfy.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'authorization',
                        })
                    }
                    const records: AcmeHttp01AuthorizationRecord[] = []
                    for (const authzUrl of authzUrls) {
                        const authz = yield* runRemote(
                            'authorization',
                            () => transport.fetchAuthorization(authzUrl),
                            'acme_authorization_failed'
                        )
                        const identifierValue =
                            authz.identifier?.value ?? order.hostname
                        if (
                            authz.wildcard === true ||
                            identifierValue.startsWith('*.') ||
                            identifierValue.includes('*')
                        ) {
                            return yield* failOrder({
                                status: 'refused',
                                code: 'wildcard_requires_dns01',
                                dependency: 'DNS-01',
                                detail: `ACME authorization for ${identifierValue} requires DNS-01; HTTP-01 does not support wildcard identifiers.`,
                                manualPath: ACME_HTTP01_WILDCARD_MANUAL_PATH,
                                step: 'authorization',
                            })
                        }
                        if (
                            authz.identifier !== undefined &&
                            authz.identifier.type !== 'dns'
                        ) {
                            return yield* failOrder({
                                status: 'refused',
                                code: 'challenge_unsupported',
                                dependency: 'ACME authorization (http-01)',
                                detail: `ACME authorization identifier type '${authz.identifier.type}' is not supported by HTTP-01.`,
                                manualPath: ACME_HTTP01_WILDCARD_MANUAL_PATH,
                                step: 'authorization',
                            })
                        }
                        const normalizedDomain =
                            canonicalizeHttp01Hostname(identifierValue)
                        if (!normalizedDomain.ok) {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'challenge_token_invalid',
                                dependency: caDependency,
                                detail: `ACME authorization identifier '${identifierValue}' is not a valid DNS hostname.`,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'authorization',
                            })
                        }
                        const httpChallenge = authz.challenges.find(
                            (candidate) => candidate.type === 'http-01'
                        )
                        if (httpChallenge === undefined) {
                            return yield* failOrder({
                                status: 'refused',
                                code: 'challenge_unsupported',
                                dependency: 'ACME challenge (http-01)',
                                detail: `ACME authorization for ${normalizedDomain.hostname} offered no http-01 challenge; DNS-01 or a manual certificate is required.`,
                                manualPath: ACME_HTTP01_WILDCARD_MANUAL_PATH,
                                step: 'authorization',
                            })
                        }
                        if (!isValidChallengeToken(httpChallenge.token)) {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'challenge_token_invalid',
                                dependency: caDependency,
                                detail: 'ACME http-01 challenge token is not a bounded base64url token.',
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'authorization',
                            })
                        }
                        const keyAuth = keyAuthorization(
                            httpChallenge.token,
                            account.jwkThumbprint
                        )
                        let challenge =
                            challenges.find(
                                (candidate) =>
                                    candidate.token === httpChallenge.token &&
                                    candidate.domain ===
                                        normalizedDomain.hostname
                            ) ?? null
                        if (challenge === null) {
                            const ttl =
                                this.runtime.challengeTtlMs ?? 60 * 60 * 1000
                            const now = this.now()
                            const expiresAt = new Date(
                                Math.min(
                                    now.getTime() + ttl,
                                    order.expiresAt?.getTime() ??
                                        now.getTime() + ttl
                                )
                            )
                            const createdChallenge =
                                yield* repository.createChallenge({
                                    organizationId: order.organizationId,
                                    orderId: order.id,
                                    domain: normalizedDomain.hostname,
                                    token: httpChallenge.token,
                                    keyAuthorization: keyAuth,
                                    accountThumbprint: account.jwkThumbprint,
                                    expiresAt,
                                    now,
                                })
                            if (createdChallenge === null) {
                                challenges =
                                    yield* repository.findChallengesByOrder({
                                        orderId: order.id,
                                    })
                                challenge =
                                    challenges.find(
                                        (candidate) =>
                                            candidate.token ===
                                                httpChallenge.token &&
                                            candidate.domain ===
                                                normalizedDomain.hostname
                                    ) ?? null
                                if (challenge === null) {
                                    return yield* failOrder({
                                        status: 'failed',
                                        code: 'challenge_token_conflict',
                                        dependency:
                                            'HTTP-01 challenge token store',
                                        detail: 'The ACME challenge token conflicts with another stored order token.',
                                        manualPath: ACME_HTTP01_MANUAL_PATH,
                                        step: 'authorization',
                                    })
                                }
                            } else {
                                challenges = [...challenges, createdChallenge]
                            }
                        }
                        records.push({
                            authzUrl,
                            challengeUrl: httpChallenge.url,
                            domain: normalizedDomain.hostname,
                            token: httpChallenge.token,
                            status:
                                authz.status === 'valid' ? 'valid' : 'pending',
                        })
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'authorization_fetched',
                            status:
                                order.status === 'pending'
                                    ? 'processing'
                                    : order.status,
                            authzUrl: records[0]?.authzUrl ?? order.authzUrl,
                            challengeUrl:
                                records[0]?.challengeUrl ?? order.challengeUrl,
                            authorizations: records,
                            runMetadata: {
                                ...order.runMetadata,
                                authorizationUrls: authzUrls,
                            },
                        },
                        {
                            kind: 'transition',
                            step: 'authorization_fetched',
                            metadata: {
                                authorizationCount: records.length,
                            },
                        }
                    )
                }

                // ── Challenge handler serve + optional reachability probe ────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('challenge_ready')
                ) {
                    const handlerOption = yield* Effect.serviceOption(
                        Http01ChallengeHandlerPort
                    )
                    if (Option.isNone(handlerOption)) {
                        return yield* failOrder({
                            status: 'refused',
                            code: 'challenge_service_unavailable',
                            dependency: 'HTTP-01 challenge handler',
                            detail: 'HTTP-01 challenge service unavailable: no handler is bound to serve /.well-known/acme-challenge/<token>.',
                            manualPath:
                                ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                            step: 'challenge_service',
                        })
                    }
                    const handler = handlerOption.value
                    const probeOption = yield* Effect.serviceOption(
                        AcmeHttp01ReachabilityProbePort
                    )
                    if (
                        Option.isNone(probeOption) &&
                        this.runtime.reachabilityProbe === 'required'
                    ) {
                        return yield* failOrder({
                            status: 'refused',
                            code: 'challenge_service_unavailable',
                            dependency: 'HTTP-01 challenge reachability probe',
                            detail: 'HTTP-01 challenge service unavailable: required reachability probe port is not bound.',
                            manualPath:
                                ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                            step: 'challenge_probe',
                        })
                    }
                    const readyNow = this.now()
                    for (const record of order.authorizations) {
                        if (record.status === 'valid') continue
                        const tokenRecord = challenges.find(
                            (candidate) =>
                                candidate.token === record.token &&
                                candidate.domain === record.domain
                        )
                        if (tokenRecord?.status !== 'active') {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'challenge_service_unavailable',
                                dependency: 'HTTP-01 challenge handler',
                                detail: `HTTP-01 challenge service unavailable: active token row for ${record.domain} is missing or not active.`,
                                manualPath:
                                    ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                step: 'challenge_service',
                            })
                        }
                        if (
                            tokenRecord.expiresAt.getTime() <=
                            readyNow.getTime()
                        ) {
                            return yield* failOrder({
                                status: 'expired',
                                code: 'challenge_expired',
                                dependency: 'HTTP-01 challenge handler',
                                detail: `HTTP-01 challenge token for ${record.domain} expired before it could be served.`,
                                manualPath:
                                    ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                step: 'challenge_service',
                            })
                        }
                        const servedEither = yield* settle(
                            handler.handle({
                                token: record.token,
                                hostname: record.domain,
                                now: readyNow,
                            })
                        )
                        if (!servedEither.ok) {
                            return yield* failOrder({
                                status: 'refused',
                                code: 'challenge_service_unavailable',
                                dependency: 'HTTP-01 challenge handler',
                                detail: `HTTP-01 challenge service unavailable: handler failed for ${record.domain}: ${redactAcmeHttp01Detail(servedEither.error)}`,
                                manualPath:
                                    ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                step: 'challenge_service',
                            })
                        }
                        if (
                            servedEither.value.status !== 200 ||
                            servedEither.value.body !==
                                tokenRecord.keyAuthorization
                        ) {
                            return yield* failOrder({
                                status: 'refused',
                                code: 'challenge_service_unavailable',
                                dependency: 'HTTP-01 challenge handler',
                                detail: `HTTP-01 challenge service unavailable: handler did not serve the active token for ${record.domain}.`,
                                manualPath:
                                    ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                step: 'challenge_service',
                            })
                        }
                        if (Option.isSome(probeOption)) {
                            const probed = yield* settle(
                                probeOption.value.probe({
                                    hostname: record.domain,
                                    token: record.token,
                                    keyAuthorization:
                                        tokenRecord.keyAuthorization,
                                })
                            )
                            if (!probed.ok) {
                                return yield* failOrder({
                                    status: 'failed',
                                    code: 'challenge_probe_failed',
                                    dependency:
                                        'HTTP-01 challenge reachability',
                                    detail: `HTTP-01 reachability probe failed for ${record.domain}: ${redactAcmeHttp01Detail(probed.error)}`,
                                    manualPath:
                                        ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                    step: 'challenge_probe',
                                })
                            }
                            if (!probed.value.ok) {
                                return yield* failOrder({
                                    status: 'failed',
                                    code: 'challenge_probe_failed',
                                    dependency:
                                        'HTTP-01 challenge reachability',
                                    detail:
                                        probed.value.detail ??
                                        `HTTP-01 reachability probe did not observe the expected key authorization for ${record.domain}.`,
                                    manualPath:
                                        ACME_HTTP01_CHALLENGE_SERVICE_MANUAL_PATH,
                                    step: 'challenge_probe',
                                })
                            }
                        }
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'challenge_ready',
                            status: 'processing',
                            retryAfter: null,
                            backoffUntil: null,
                            runMetadata: {
                                ...order.runMetadata,
                                challengeReadyAt: this.now().toISOString(),
                            },
                        },
                        { kind: 'transition', step: 'challenge_ready' }
                    )
                }

                // ── Respond challenge (persist each responded authz) ─────────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('challenge_responded')
                ) {
                    for (const [
                        index,
                        record,
                    ] of order.authorizations.entries()) {
                        if (
                            record.status === 'valid' ||
                            record.status === 'responded'
                        ) {
                            continue
                        }
                        yield* runRemote(
                            'challenge',
                            () =>
                                transport.respondChallenge(record.challengeUrl),
                            'acme_challenge_failed'
                        )
                        const nextAuthorizations = order.authorizations.map(
                            (entry, entryIndex) =>
                                entryIndex === index
                                    ? { ...entry, status: 'responded' }
                                    : entry
                        )
                        order = yield* commit(
                            {
                                status: 'processing',
                                authorizations: nextAuthorizations,
                            },
                            {
                                kind: 'transition',
                                step: `challenge_responded:${record.domain}`,
                                metadata: { domain: record.domain },
                            }
                        )
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'challenge_responded',
                            status: 'processing',
                            runMetadata: {
                                ...order.runMetadata,
                                challengeRespondedAt: this.now().toISOString(),
                            },
                        },
                        { kind: 'transition', step: 'challenge_responded' }
                    )
                }

                // ── Poll authorizations with persisted backoff / Retry-After ─
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('authorized')
                ) {
                    for (const [
                        index,
                        initialRecord,
                    ] of order.authorizations.entries()) {
                        let record = initialRecord
                        if (record.status === 'valid') continue
                        const authorizationStart = this.now().getTime()
                        const authorizationTimeout =
                            this.runtime.authorizationTimeoutMs ?? 120_000
                        let pollAttempts = 0
                        let rateRetries = 0
                        for (;;) {
                            const deadline =
                                authorizationStart + authorizationTimeout
                            const loopNow = this.now()
                            if (
                                order.expiresAt !== null &&
                                loopNow.getTime() >= order.expiresAt.getTime()
                            ) {
                                return yield* failOrder({
                                    status: 'expired',
                                    code: 'order_expired',
                                    dependency: caDependency,
                                    detail: `ACME HTTP-01 order expired at ${order.expiresAt.toISOString()} while waiting for authorization.`,
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'authorization',
                                })
                            }
                            if (
                                pollAttempts >= this.maxPollAttempts() ||
                                loopNow.getTime() >= deadline
                            ) {
                                return yield* failOrder({
                                    status: 'failed',
                                    code: 'authorization_timeout',
                                    dependency: caDependency,
                                    detail: `ACME authorization for ${record.domain} did not become valid within ${String(
                                        Math.round(authorizationTimeout / 1000)
                                    )}s (${String(pollAttempts)} bounded poll attempt(s)).`,
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'authorization',
                                })
                            }
                            const fetched = yield* settle(
                                Effect.tryPromise({
                                    try: async (signal) => {
                                        signal.throwIfAborted()
                                        const result =
                                            await transport.fetchAuthorization(
                                                record.authzUrl
                                            )
                                        signal.throwIfAborted()
                                        return result
                                    },
                                    catch: (error) => error,
                                })
                            )
                            if (!fetched.ok) {
                                const classified = classifyTransportError(
                                    fetched.error,
                                    'authorization',
                                    'acme_authorization_failed'
                                )
                                if (
                                    classified.rateLimited &&
                                    rateRetries < this.maxRateLimitRetries()
                                ) {
                                    const retryAfterMs =
                                        classified.retryAfterSeconds !== null
                                            ? classified.retryAfterSeconds *
                                              1000
                                            : Math.min(
                                                  this.maxRetryAfterMs(),
                                                  this.pollIntervalMs() *
                                                      2 ** (rateRetries + 1)
                                              )
                                    if (
                                        retryAfterMs <= this.maxRetryAfterMs()
                                    ) {
                                        rateRetries += 1
                                        const retryNow = this.now()
                                        const retryAt = new Date(
                                            retryNow.getTime() + retryAfterMs
                                        )
                                        order = yield* commit(
                                            {
                                                status: 'processing',
                                                retryAfter: retryAt,
                                                backoffUntil: retryAt,
                                                runMetadata: {
                                                    ...order.runMetadata,
                                                    lastPolledAt:
                                                        retryNow.toISOString(),
                                                    nextPollAt:
                                                        retryAt.toISOString(),
                                                    rateLimitRetries:
                                                        rateRetries,
                                                },
                                            },
                                            {
                                                kind: 'rate_limited',
                                                step: 'authorization',
                                                metadata: {
                                                    domain: record.domain,
                                                    retryAfterSeconds:
                                                        classified.retryAfterSeconds,
                                                    delayMs: retryAfterMs,
                                                },
                                            }
                                        )
                                        yield* this.runtime.sleep(retryAfterMs)
                                        continue
                                    }
                                }
                                return yield* failOrder({
                                    status: 'failed',
                                    code: classified.rateLimited
                                        ? 'acme_rate_limited'
                                        : classified.code,
                                    dependency: caDependency,
                                    detail: classified.detail,
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'authorization',
                                })
                            }
                            const authz = fetched.value
                            if (authz.status === 'valid') {
                                record = { ...record, status: 'valid' }
                                const nextAuthorizations =
                                    order.authorizations.map(
                                        (entry, entryIndex) =>
                                            entryIndex === index
                                                ? record
                                                : entry
                                    )
                                order = yield* commit(
                                    {
                                        status: 'processing',
                                        retryAfter: null,
                                        backoffUntil: null,
                                        authorizations: nextAuthorizations,
                                    },
                                    {
                                        kind: 'transition',
                                        step: `authorization_valid:${record.domain}`,
                                        metadata: { domain: record.domain },
                                    }
                                )
                                break
                            }
                            if (
                                authz.status === 'invalid' ||
                                authz.status === 'revoked' ||
                                authz.status === 'deactivated' ||
                                authz.status === 'expired'
                            ) {
                                const challengeError = authz.challenges.find(
                                    (challenge) => challenge.error !== undefined
                                )?.error
                                return yield* failOrder({
                                    status:
                                        authz.status === 'expired'
                                            ? 'expired'
                                            : 'failed',
                                    code:
                                        authz.status === 'expired'
                                            ? 'authorization_expired'
                                            : 'acme_authorization_invalid',
                                    dependency: caDependency,
                                    detail: `ACME authorization for ${record.domain} ended ${authz.status}${
                                        challengeError === undefined
                                            ? ''
                                            : `: ${redactAcmeHttp01Detail(challengeError)}`
                                    }`,
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'authorization',
                                })
                            }
                            pollAttempts += 1
                            const pollNow = this.now()
                            const delayMs = this.pollDelay(
                                authz.retryAfterSeconds ?? null,
                                pollAttempts
                            )
                            const retryAt = new Date(
                                pollNow.getTime() + delayMs
                            )
                            order = yield* commit(
                                {
                                    status: 'processing',
                                    retryAfter: retryAt,
                                    backoffUntil: retryAt,
                                    runMetadata: {
                                        ...order.runMetadata,
                                        lastPolledAt: pollNow.toISOString(),
                                        nextPollAt: retryAt.toISOString(),
                                        pollAttempts,
                                        lastAuthorizationStatus: authz.status,
                                    },
                                },
                                {
                                    kind: 'poll',
                                    step: 'authorization',
                                    metadata: {
                                        domain: record.domain,
                                        pollAttempts,
                                        delayMs,
                                        retryAfterSeconds:
                                            authz.retryAfterSeconds ?? null,
                                    },
                                }
                            )
                            const remaining = deadline - pollNow.getTime()
                            if (
                                pollAttempts >= this.maxPollAttempts() ||
                                remaining <= 0
                            ) {
                                return yield* failOrder({
                                    status: 'failed',
                                    code: 'authorization_timeout',
                                    dependency: caDependency,
                                    detail: `ACME authorization for ${record.domain} did not become valid within ${String(
                                        Math.round(authorizationTimeout / 1000)
                                    )}s.`,
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'authorization',
                                })
                            }
                            yield* this.runtime.sleep(
                                Math.min(delayMs, Math.max(1, remaining))
                            )
                        }
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'authorized',
                            status: 'ready',
                            retryAfter: null,
                            backoffUntil: null,
                            runMetadata: {
                                ...order.runMetadata,
                                authorizedAt: this.now().toISOString(),
                            },
                        },
                        { kind: 'transition', step: 'authorized' }
                    )
                    yield* repository.consumeChallengesForOrder({
                        orderId: order.id,
                        now: this.now(),
                    })
                }

                // ── Finalize with persisted certificate private key + CSR ────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('finalized')
                ) {
                    let finalizeUrl = order.finalizeUrl
                    if (finalizeUrl === null && order.orderUrl !== null) {
                        const orderUrl = order.orderUrl
                        const fetched = yield* runRemote(
                            'order',
                            () => transport.fetchOrder(orderUrl),
                            'acme_order_failed'
                        )
                        finalizeUrl = fetched.finalize ?? null
                    }
                    if (finalizeUrl === null) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'acme_order_failed',
                            dependency: caDependency,
                            detail: 'ACME order has no finalize URL.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'finalize',
                        })
                    }
                    let privateKeyPem = order.certificatePrivateKeyPem
                    if (privateKeyPem === null) {
                        privateKeyPem = this.runtime.generateCertificateKey()
                        order = yield* commit(
                            {
                                status: 'processing',
                                certificatePrivateKeyPem: privateKeyPem,
                            },
                            {
                                kind: 'attempt',
                                step: 'certificate_key_persisted',
                            }
                        )
                    }
                    const csr = this.runtime.buildCsr({
                        domains: order.domains,
                        privateKeyPem,
                    })
                    const finalized = yield* runRemote(
                        'finalize',
                        () => transport.finalizeOrder(finalizeUrl, csr),
                        'acme_finalize_failed'
                    )
                    order = yield* commit(
                        {
                            checkpoint: 'finalized',
                            status: 'processing',
                            finalizeUrl,
                            certificateUrl:
                                finalized.certificate ?? order.certificateUrl,
                            expiresAt:
                                parseOptionalDate(finalized.expiresAt) ??
                                order.expiresAt,
                            runMetadata: {
                                ...order.runMetadata,
                                finalizedAt: this.now().toISOString(),
                                remoteFinalizeStatus: finalized.status,
                            },
                        },
                        {
                            kind: 'transition',
                            step: 'finalized',
                            metadata: { remoteStatus: finalized.status },
                        }
                    )
                }

                // ── Poll order until valid + certificate URL ─────────────────
                if (
                    checkpointRank(order.checkpoint) <
                        checkpointRank('certificate_downloaded') &&
                    (order.certificateUrl === null ||
                        order.runMetadata.orderValidatedAt === undefined)
                ) {
                    if (order.orderUrl === null) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'acme_order_failed',
                            dependency: caDependency,
                            detail: 'ACME order URL is missing while polling for the certificate.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'order',
                        })
                    }
                    const orderUrl = order.orderUrl
                    const orderStart = this.now().getTime()
                    const orderTimeout = this.runtime.orderTimeoutMs ?? 120_000
                    let pollAttempts = 0
                    let rateRetries = 0
                    for (;;) {
                        const loopNow = this.now()
                        const deadline = orderStart + orderTimeout
                        if (
                            order.expiresAt !== null &&
                            loopNow.getTime() >= order.expiresAt.getTime()
                        ) {
                            return yield* failOrder({
                                status: 'expired',
                                code: 'order_expired',
                                dependency: caDependency,
                                detail: `ACME HTTP-01 order expired at ${order.expiresAt.toISOString()} while polling.`,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'order',
                            })
                        }
                        if (
                            pollAttempts >= this.maxPollAttempts() ||
                            loopNow.getTime() >= deadline
                        ) {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'acme_order_timeout',
                                dependency: caDependency,
                                detail: `ACME order did not become valid within ${String(
                                    Math.round(orderTimeout / 1000)
                                )}s (${String(pollAttempts)} bounded poll attempt(s)).`,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'order',
                            })
                        }
                        const fetched = yield* settle(
                            Effect.tryPromise({
                                try: async (signal) => {
                                    signal.throwIfAborted()
                                    const result =
                                        await transport.fetchOrder(orderUrl)
                                    signal.throwIfAborted()
                                    return result
                                },
                                catch: (error) => error,
                            })
                        )
                        if (!fetched.ok) {
                            const classified = classifyTransportError(
                                fetched.error,
                                'order',
                                'acme_order_failed'
                            )
                            if (
                                classified.rateLimited &&
                                rateRetries < this.maxRateLimitRetries()
                            ) {
                                const retryAfterMs =
                                    classified.retryAfterSeconds !== null
                                        ? classified.retryAfterSeconds * 1000
                                        : Math.min(
                                              this.maxRetryAfterMs(),
                                              this.pollIntervalMs() *
                                                  2 ** (rateRetries + 1)
                                          )
                                if (retryAfterMs <= this.maxRetryAfterMs()) {
                                    rateRetries += 1
                                    const retryNow = this.now()
                                    const retryAt = new Date(
                                        retryNow.getTime() + retryAfterMs
                                    )
                                    order = yield* commit(
                                        {
                                            status: 'processing',
                                            retryAfter: retryAt,
                                            backoffUntil: retryAt,
                                            runMetadata: {
                                                ...order.runMetadata,
                                                lastOrderPolledAt:
                                                    retryNow.toISOString(),
                                                nextOrderPollAt:
                                                    retryAt.toISOString(),
                                                rateLimitRetries: rateRetries,
                                            },
                                        },
                                        {
                                            kind: 'rate_limited',
                                            step: 'order',
                                            metadata: {
                                                retryAfterSeconds:
                                                    classified.retryAfterSeconds,
                                                delayMs: retryAfterMs,
                                            },
                                        }
                                    )
                                    yield* this.runtime.sleep(retryAfterMs)
                                    continue
                                }
                            }
                            return yield* failOrder({
                                status: 'failed',
                                code: classified.rateLimited
                                    ? 'acme_rate_limited'
                                    : classified.code,
                                dependency: caDependency,
                                detail: classified.detail,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'order',
                            })
                        }
                        const remote: RemoteOrder = fetched.value
                        if (remote.status === 'valid') {
                            if (
                                typeof remote.certificate !== 'string' ||
                                remote.certificate.length === 0
                            ) {
                                return yield* failOrder({
                                    status: 'failed',
                                    code: 'acme_order_failed',
                                    dependency: caDependency,
                                    detail: 'ACME order became valid without a certificate URL.',
                                    manualPath: ACME_HTTP01_MANUAL_PATH,
                                    step: 'order',
                                })
                            }
                            order = yield* commit(
                                {
                                    status: 'processing',
                                    retryAfter: null,
                                    backoffUntil: null,
                                    certificateUrl: remote.certificate,
                                    expiresAt:
                                        parseOptionalDate(remote.expiresAt) ??
                                        order.expiresAt,
                                    runMetadata: {
                                        ...order.runMetadata,
                                        orderValidatedAt:
                                            this.now().toISOString(),
                                        remoteFinalizeStatus: remote.status,
                                    },
                                },
                                {
                                    kind: 'transition',
                                    step: 'order_valid',
                                    metadata: {
                                        certificateUrlPresent: true,
                                    },
                                }
                            )
                            break
                        }
                        if (
                            remote.status === 'invalid' ||
                            remote.status === 'expired'
                        ) {
                            return yield* failOrder({
                                status:
                                    remote.status === 'expired'
                                        ? 'expired'
                                        : 'failed',
                                code:
                                    remote.status === 'expired'
                                        ? 'order_expired'
                                        : 'acme_order_invalid',
                                dependency: caDependency,
                                detail: `ACME order ended ${remote.status}${
                                    remote.error === undefined
                                        ? ''
                                        : `: ${redactAcmeHttp01Detail(remote.error)}`
                                }`,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'order',
                            })
                        }
                        if (remote.status === 'ready') {
                            // Finalize was submitted; a ready order means the CA has not
                            // processed the finalize yet. Keep the bounded loop waiting.
                        }
                        pollAttempts += 1
                        const pollNow = this.now()
                        const delayMs = this.pollDelay(
                            remote.retryAfterSeconds ?? null,
                            pollAttempts
                        )
                        const retryAt = new Date(pollNow.getTime() + delayMs)
                        order = yield* commit(
                            {
                                status: 'processing',
                                retryAfter: retryAt,
                                backoffUntil: retryAt,
                                expiresAt:
                                    parseOptionalDate(remote.expiresAt) ??
                                    order.expiresAt,
                                runMetadata: {
                                    ...order.runMetadata,
                                    lastOrderPolledAt: pollNow.toISOString(),
                                    nextOrderPollAt: retryAt.toISOString(),
                                    orderPollAttempts: pollAttempts,
                                    lastRemoteOrderStatus: remote.status,
                                },
                            },
                            {
                                kind: 'poll',
                                step: 'order',
                                metadata: {
                                    pollAttempts,
                                    delayMs,
                                    retryAfterSeconds:
                                        remote.retryAfterSeconds ?? null,
                                },
                            }
                        )
                        const remaining = deadline - pollNow.getTime()
                        if (
                            pollAttempts >= this.maxPollAttempts() ||
                            remaining <= 0
                        ) {
                            return yield* failOrder({
                                status: 'failed',
                                code: 'acme_order_timeout',
                                dependency: caDependency,
                                detail: `ACME order did not become valid within ${String(
                                    Math.round(orderTimeout / 1000)
                                )}s.`,
                                manualPath: ACME_HTTP01_MANUAL_PATH,
                                step: 'order',
                            })
                        }
                        yield* this.runtime.sleep(
                            Math.min(delayMs, Math.max(1, remaining))
                        )
                    }
                }

                // ── Download + validate certificate; persist only valid cert ─
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('certificate_downloaded')
                ) {
                    if (order.certificateUrl === null) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'acme_order_failed',
                            dependency: caDependency,
                            detail: 'ACME order has no certificate URL to download.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'certificate',
                        })
                    }
                    if (order.certificatePrivateKeyPem === null) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'certificate_key_mismatch',
                            dependency: `ACME certificate validation (${directoryUrl})`,
                            detail: 'The persisted certificate private key is missing; refusing to trust a certificate that cannot be matched to it.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'certificate',
                            clearCertificate: true,
                        })
                    }
                    const certificateUrl = order.certificateUrl
                    const downloaded = yield* runRemote(
                        'certificate',
                        () => transport.downloadCertificate(certificateUrl),
                        'acme_certificate_download_failed'
                    )
                    const validation = validateIssuedAcmeHttp01Certificate({
                        pem: downloaded.pem,
                        domains: order.domains,
                        privateKeyPem: order.certificatePrivateKeyPem,
                        now: this.now(),
                    })
                    if (!validation.ok) {
                        return yield* failOrder({
                            status: 'failed',
                            code: validation.code,
                            dependency: `ACME certificate validation (${directoryUrl})`,
                            detail: validation.detail,
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'certificate',
                            clearCertificate: true,
                        })
                    }
                    order = yield* commit(
                        {
                            checkpoint: 'certificate_downloaded',
                            status: 'processing',
                            certificatePem: validation.pem,
                            certificateSubject: validation.metadata.subject,
                            certificateIssuer: validation.metadata.issuer,
                            certificateSerial: validation.metadata.serial,
                            certificateFingerprintSha256:
                                validation.metadata.fingerprintSha256,
                            certificateNotBefore: validation.metadata.notBefore,
                            certificateNotAfter: validation.metadata.notAfter,
                            certificateSans: validation.metadata.sans,
                            certificateIssuedAt: this.now(),
                            retryAfter: null,
                            backoffUntil: null,
                            runMetadata: {
                                ...order.runMetadata,
                                certificateDownloadedAt:
                                    this.now().toISOString(),
                            },
                        },
                        {
                            kind: 'transition',
                            step: 'certificate_downloaded',
                            metadata: {
                                fingerprintSha256:
                                    validation.metadata.fingerprintSha256,
                            },
                        }
                    )
                }

                // ── Complete ──────────────────────────────────────────────────
                if (
                    checkpointRank(order.checkpoint) <
                    checkpointRank('completed')
                ) {
                    if (order.certificatePem === null) {
                        return yield* failOrder({
                            status: 'failed',
                            code: 'certificate_parse_failed',
                            dependency: `ACME certificate validation (${directoryUrl})`,
                            detail: 'Certificate metadata reached completion without a validated public certificate.',
                            manualPath: ACME_HTTP01_MANUAL_PATH,
                            step: 'completed',
                            clearCertificate: true,
                        })
                    }
                    const completedAt = this.now()
                    order = yield* commit(
                        {
                            checkpoint: 'completed',
                            status: 'valid',
                            completedAt,
                            retryAfter: null,
                            backoffUntil: null,
                            refusalCode: null,
                            refusalDependency: null,
                            refusalDetail: null,
                            error: null,
                            runMetadata: {
                                ...order.runMetadata,
                                completedAt: completedAt.toISOString(),
                            },
                        },
                        {
                            kind: 'transition',
                            step: 'completed',
                            metadata: {
                                fingerprintSha256:
                                    order.certificateFingerprintSha256,
                            },
                        }
                    )
                    yield* repository.consumeChallengesForOrder({
                        orderId: order.id,
                        now: this.now(),
                    })
                }

                return toAcmeHttp01OrderView(order)
            })
        }

        get(orderId: string): ReturnType<AcmeHttp01ServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const order = yield* repository.findOrderById({
                    organizationId: this.organizationId(),
                    id: orderId,
                })
                if (order === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                return toAcmeHttp01OrderView(order)
            })
        }

        list(
            query: AcmeHttp01ListQuery
        ): ReturnType<AcmeHttp01ServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const rows = yield* repository.listOrders({
                    organizationId: this.organizationId(),
                    ...(query.status === undefined
                        ? {}
                        : { status: query.status }),
                    ...(query.ownerKind === undefined
                        ? {}
                        : { ownerKind: query.ownerKind }),
                    ...(query.ownerId === undefined
                        ? {}
                        : { ownerId: query.ownerId }),
                    ...(query.hostname === undefined
                        ? {}
                        : {
                              hostname: query.hostname.trim().toLowerCase(),
                          }),
                    ...(query.limit === undefined
                        ? {}
                        : { limit: query.limit }),
                })
                return { orders: rows.map(toAcmeHttp01OrderView) }
            })
        }

        cancel(
            orderId: string,
            input: AcmeHttp01CancelInput = {},
            options: { readonly actorId?: string | null } = {}
        ): ReturnType<AcmeHttp01ServiceShape['cancel']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const order = yield* repository.findOrderById({
                    organizationId,
                    id: orderId,
                })
                if (order === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                if (order.status === 'valid') {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: 'A valid ACME HTTP-01 order cannot be cancelled.',
                        })
                    )
                }
                if (isTerminalOrderStatus(order.status)) {
                    return toAcmeHttp01OrderView(order)
                }
                const now = this.now()
                const reason = (input.reason ?? '').trim()
                const detail = redactAcmeHttp01Detail(
                    reason === ''
                        ? 'Cancelled by operator.'
                        : `Cancelled by operator: ${reason}`
                )
                const nextAttempt = order.attemptCount + 1
                const updated = yield* repository.updateOrder({
                    organizationId,
                    id: order.id,
                    patch: {
                        status: 'failed',
                        checkpoint: order.checkpoint,
                        refusalCode: 'cancelled',
                        refusalDependency: 'operator',
                        refusalDetail: detail,
                        error: null,
                        completedAt: now,
                        retryAfter: null,
                        backoffUntil: null,
                        attemptCount: nextAttempt,
                        updatedAt: now,
                    },
                })
                if (updated === null) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                `ACME HTTP-01 order '${order.id}' was not found while cancelling.`
                            ),
                        })
                    )
                }
                yield* repository.revokeChallengesForOrder({
                    orderId: order.id,
                    now,
                })
                yield* repository.recordAttempt({
                    orderId: order.id,
                    organizationId,
                    attemptNumber: nextAttempt,
                    kind: 'cancel',
                    step: 'cancel',
                    orderStatus: updated.status,
                    refusalCode: updated.refusalCode,
                    refusalDependency: updated.refusalDependency,
                    refusalDetail: updated.refusalDetail,
                    error: null,
                    metadata: { reason },
                    actorId: options.actorId ?? null,
                    occurredAt: now,
                })
                return toAcmeHttp01OrderView(updated)
            })
        }

        retry(
            orderId: string,
            options: { readonly actorId?: string | null } = {}
        ): ReturnType<AcmeHttp01ServiceShape['retry']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const order = yield* repository.findOrderById({
                    organizationId,
                    id: orderId,
                })
                if (order === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                if (order.status === 'valid') {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: 'A valid ACME HTTP-01 order cannot be retried as a new issuance.',
                        })
                    )
                }
                if (isActiveOrderStatus(order.status)) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: 'This ACME HTTP-01 order is still active; resume it instead of retrying.',
                        })
                    )
                }
                const activeForHostname =
                    yield* repository.findActiveOrderByHostname({
                        organizationId,
                        hostname: order.hostname,
                    })
                if (
                    activeForHostname !== null &&
                    activeForHostname.id !== order.id
                ) {
                    return yield* Effect.fail(
                        new FleetConflict({
                            reason: `Another ACME HTTP-01 order for ${order.hostname} is already active.`,
                        })
                    )
                }
                const now = this.now()
                const previousRetries =
                    typeof order.runMetadata.retries === 'number'
                        ? order.runMetadata.retries
                        : 0
                const nextAttempt = order.attemptCount + 1
                const reset = yield* repository.updateOrder({
                    organizationId,
                    id: order.id,
                    patch: {
                        status: 'pending',
                        checkpoint: 'created',
                        orderUrl: null,
                        authzUrl: null,
                        challengeUrl: null,
                        finalizeUrl: null,
                        certificateUrl: null,
                        authorizations: [],
                        retryAfter: null,
                        backoffUntil: null,
                        expiresAt: null,
                        refusalCode: null,
                        refusalDependency: null,
                        refusalDetail: null,
                        error: null,
                        certificateSubject: null,
                        certificateIssuer: null,
                        certificateSerial: null,
                        certificateFingerprintSha256: null,
                        certificateNotBefore: null,
                        certificateNotAfter: null,
                        certificateSans: [],
                        certificatePem: null,
                        certificatePrivateKeyPem: null,
                        certificateIssuedAt: null,
                        runMetadata: {
                            ...order.runMetadata,
                            retries: previousRetries + 1,
                            retriedAt: now.toISOString(),
                        },
                        completedAt: null,
                        attemptCount: nextAttempt,
                        updatedAt: now,
                    },
                })
                if (reset === null) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                `ACME HTTP-01 order '${order.id}' was not found while retrying.`
                            ),
                        })
                    )
                }
                yield* repository.revokeChallengesForOrder({
                    orderId: order.id,
                    now,
                })
                yield* repository.recordAttempt({
                    orderId: order.id,
                    organizationId,
                    attemptNumber: nextAttempt,
                    kind: 'retry',
                    step: 'retry',
                    orderStatus: reset.status,
                    refusalCode: null,
                    refusalDependency: null,
                    refusalDetail: null,
                    error: null,
                    metadata: { retryNumber: previousRetries + 1 },
                    actorId: options.actorId ?? null,
                    occurredAt: now,
                })
                return yield* this.advanceOrder(
                    order.id,
                    options.actorId ?? null
                )
            })
        }

        attempts(
            orderId: string,
            limit?: number
        ): ReturnType<AcmeHttp01ServiceShape['attempts']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AcmeHttp01Repository
                const organizationId = this.organizationId()
                const order = yield* repository.findOrderById({
                    organizationId,
                    id: orderId,
                })
                if (order === null) {
                    return yield* Effect.fail(
                        new FleetNotFound({
                            reason: 'ACME HTTP-01 order not found.',
                        })
                    )
                }
                const rows = yield* repository.listAttempts({
                    organizationId,
                    orderId,
                    ...(limit === undefined ? {} : { limit }),
                })
                return { attempts: rows.map(toAcmeHttp01AttemptView) }
            })
        }
    }
}
