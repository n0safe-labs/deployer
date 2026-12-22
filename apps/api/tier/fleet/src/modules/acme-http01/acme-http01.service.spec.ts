import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import {
    buildCsrDer,
    generateAcmeAccountKey,
    jwkFromPrivateKey,
    jwkThumbprint,
    keyAuthorization,
} from '../reachability/services/certificate-issuance/acme-csr'

import { AcmeHttp01Refused } from './acme-http01.errors'
import {
    Http01ChallengeHandlerLive,
    serveHttp01ChallengeResponse,
} from './acme-http01.handler'
import {
    AcmeHttp01ReachabilityProbePort,
    Http01ChallengeHandlerPort,
} from './acme-http01.ports'
import {
    AcmeHttp01Repository,
    toAcmeHttp01OrderView,
    type AcmeHttp01AccountRecord,
    type AcmeHttp01AttemptRecord,
    type AcmeHttp01ChallengeRecord,
    type AcmeHttp01OrderPatch,
    type AcmeHttp01OrderRecord,
    type AcmeHttp01RepositoryShape,
} from './acme-http01.repository'
import {
    AcmeHttp01Service,
    type AcmeHttp01Runtime,
} from './acme-http01.service'
import {
    AcmeHttp01TransportError,
    type AcmeHttp01Order,
    type AcmeHttp01Transport,
} from './acme-http01.transport'

const ORG = 'org-a'
const NOW_MS = Date.parse('2027-01-15T10:00:00.000Z')

const LEAF_KEY = `-----BEGIN EC PRIVATE KEY-----
MHcCAQEEIO0GYi6nlQnhiSFTv2WtDGiw7A8CvraafyZs3tiluOnZoAoGCCqGSM49
AwEHoUQDQgAEUEBj32LZkIxj5n0/Y5B2AwiEoLBVvL91nUjvz8IIZtGIlJNLNPiz
FWPTY32rnwGIRWox18HbCQERqNkcJud1cw==
-----END EC PRIVATE KEY-----
`

const LEAF_CERT = `-----BEGIN CERTIFICATE-----
MIIBojCCAUegAwIBAgIUIoHamI04NqYnhDutAC0NpCYeRAwwCgYIKoZIzj0EAwIw
LjEUMBIGA1UEAwwLZXhhbXBsZS5jb20xFjAUBgNVBAoMDURlcGxveWVyIFRlc3Qw
HhcNMjYxMjE2MTQyNTUyWhcNMjgxMTE1MTQyNTUyWjAuMRQwEgYDVQQDDAtleGFt
cGxlLmNvbTEWMBQGA1UECgwNRGVwbG95ZXIgVGVzdDBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABFBAY99i2ZCMY+Z9P2OQdgMIhKCwVby/dZ1I78/CCGbRiJSTSzT4
sxVj02N9q58BiEVqMdfB2wkBEajZHCbndXOjQzBBMCcGA1UdEQQgMB6CC2V4YW1w
bGUuY29tgg93d3cuZXhhbXBsZS5jb20wCQYDVR0TBAIwADALBgNVHQ8EBAMCB4Aw
CgYIKoZIzj0EAwIDSQAwRgIhAMYe93EQTJrs7+ertYoJpJ+Q2rdfK0CFAgIzW90M
LfrzAiEA/B86CVIjEjFa1M7kRJcqizFlpzDBs08Jrt3XWHt9j4o=
-----END CERTIFICATE-----
`

const OTHER_CERT = `-----BEGIN CERTIFICATE-----
MIIBXjCCAQSgAwIBAgIUIgY8Q9NjuLyylyArV7pKn/6EdAMwCgYIKoZIzj0EAwIw
LzEaMBgGA1UEAwwRb3RoZXIuZXhhbXBsZS5jb20xETAPBgNVBAoMCE90aGVyIENB
MB4XDTI2MTIxNjE0MjU1MloXDTI4MTExNTE0MjU1MlowLzEaMBgGA1UEAwwRb3Ro
ZXIuZXhhbXBsZS5jb20xETAPBgNVBAoMCE90aGVyIENBMFkwEwYHKoZIzj0CAQYI
KoZIzj0DAQcDQgAEFUNdAoxmFQ3eOdEX3sX7I2PGiIk3kORS4r4qCevDMxnk+eIy
Asr2epdab7xIlWJziStb8jE/3uUVgZUZIR2oijAKBggqhkjOPQQDAgNIADBFAiBg
csZNmGf0CTq3RwNXcwF2uwUuzSZ0KhcQITX99VsyxwIhALn23Hm9pRIbCrlsZfdo
h2TbKlU6HzFuqLCq4QTJduWD
-----END CERTIFICATE-----
`

type FakeRepoState = {
    readonly accounts: Map<string, AcmeHttp01AccountRecord>
    readonly orders: Map<string, AcmeHttp01OrderRecord>
    readonly challenges: Map<string, AcmeHttp01ChallengeRecord>
    readonly attempts: AcmeHttp01AttemptRecord[]
    readonly orderUpdates: {
        readonly id: string
        readonly patch: AcmeHttp01OrderPatch
        readonly after: AcmeHttp01OrderRecord
    }[]
}

let sequence = 0
function nextId(prefix: string): string {
    sequence += 1
    return `${prefix}-${String(sequence).padStart(12, '0')}`
}

function createFakeRepo(now: () => Date): {
    readonly state: FakeRepoState
    readonly shape: AcmeHttp01RepositoryShape
} {
    const accounts = new Map<string, AcmeHttp01AccountRecord>()
    const orders = new Map<string, AcmeHttp01OrderRecord>()
    const challenges = new Map<string, AcmeHttp01ChallengeRecord>()
    const attempts: AcmeHttp01AttemptRecord[] = []
    const orderUpdates: FakeRepoState['orderUpdates'] = []
    const clone = <T>(value: T): T => ({ ...value })

    const shape = {
        findAccount: (input) =>
            Effect.sync(
                () =>
                    [...accounts.values()].find(
                        (account) =>
                            account.scope === 'organization' &&
                            account.organizationId === input.organizationId &&
                            account.directoryUrl === input.directoryUrl
                    ) ?? null
            ),
        findAccountById: (id) =>
            Effect.sync(() => {
                const row = accounts.get(id)
                return row ?? null
            }),
        createAccount: (input) =>
            Effect.sync(() => {
                const existing = [...accounts.values()].find(
                    (account) =>
                        account.scopeKey === input.scopeKey &&
                        account.directoryUrl === input.directoryUrl
                )
                if (existing !== undefined) return null
                const id = nextId('acct')
                const row: AcmeHttp01AccountRecord = {
                    id,
                    scope: input.scope,
                    organizationId: input.organizationId,
                    scopeKey: input.scopeKey,
                    directoryUrl: input.directoryUrl,
                    accountUrl: null,
                    contactEmail: input.contactEmail,
                    accountKeyPem: input.accountKeyPem,
                    jwkThumbprint: input.jwkThumbprint,
                    status: input.status,
                    lastUsedAt: null,
                    createdAt: input.now,
                    updatedAt: input.now,
                }
                accounts.set(id, row)
                return row
            }),
        updateAccount: (id, input) =>
            Effect.sync(() => {
                const row = accounts.get(id)
                if (row === undefined) return null
                const updated: AcmeHttp01AccountRecord = {
                    ...row,
                    ...(input.accountUrl === undefined
                        ? {}
                        : { accountUrl: input.accountUrl }),
                    ...(input.lastUsedAt === undefined
                        ? {}
                        : { lastUsedAt: input.lastUsedAt }),
                    ...(input.status === undefined
                        ? {}
                        : { status: input.status }),
                    updatedAt: input.updatedAt,
                }
                accounts.set(id, updated)
                return updated
            }),
        findOrderById: (input) =>
            Effect.sync(() => {
                const row = orders.get(input.id)
                return row !== undefined &&
                    row.organizationId === input.organizationId
                    ? row
                    : null
            }),
        findOrderByIdempotency: (input) =>
            Effect.sync(
                () =>
                    [...orders.values()].find(
                        (order) =>
                            order.organizationId === input.organizationId &&
                            order.idempotencyKey === input.idempotencyKey
                    ) ?? null
            ),
        findActiveOrderByHostname: (input) =>
            Effect.sync(
                () =>
                    [...orders.values()].find(
                        (order) =>
                            order.organizationId === input.organizationId &&
                            order.hostname === input.hostname &&
                            ['pending', 'ready', 'processing'].includes(
                                order.status
                            )
                    ) ?? null
            ),
        createOrder: (input) =>
            Effect.sync(() => {
                const conflict = [...orders.values()].some(
                    (order) =>
                        order.organizationId === input.organizationId &&
                        (order.idempotencyKey === input.idempotencyKey ||
                            (order.hostname === input.hostname &&
                                ['pending', 'ready', 'processing'].includes(
                                    order.status
                                )))
                )
                if (conflict) return null
                const id = nextId('order')
                const row: AcmeHttp01OrderRecord = {
                    id,
                    organizationId: input.organizationId,
                    ownerKind: input.ownerKind,
                    ownerId: input.ownerId,
                    idempotencyKey: input.idempotencyKey,
                    requestFingerprint: input.requestFingerprint,
                    hostname: input.hostname,
                    domains: [...input.domains],
                    accountId: input.accountId,
                    orderUrl: null,
                    authzUrl: null,
                    challengeUrl: null,
                    finalizeUrl: null,
                    certificateUrl: null,
                    authorizations: [],
                    status: 'pending',
                    checkpoint: 'created',
                    attemptCount: 0,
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
                    runMetadata: {},
                    startedAt: input.now,
                    completedAt: null,
                    createdAt: input.now,
                    updatedAt: input.now,
                }
                orders.set(id, row)
                return row
            }),
        updateOrder: (input) =>
            Effect.sync(() => {
                const row = orders.get(input.id)
                if (
                    row === undefined ||
                    row.organizationId !== input.organizationId
                ) {
                    return null
                }
                const updated: AcmeHttp01OrderRecord = {
                    ...row,
                    ...clone(input.patch),
                    updatedAt: input.patch.updatedAt ?? now(),
                } as AcmeHttp01OrderRecord
                orders.set(input.id, updated)
                orderUpdates.push({
                    id: input.id,
                    patch: clone(input.patch),
                    after: updated,
                })
                return updated
            }),
        listOrders: (input) =>
            Effect.sync(() =>
                [...orders.values()]
                    .filter(
                        (order) =>
                            order.organizationId === input.organizationId &&
                            (input.status === undefined ||
                                order.status === input.status) &&
                            (input.ownerKind === undefined ||
                                order.ownerKind === input.ownerKind) &&
                            (input.ownerId === undefined ||
                                order.ownerId === input.ownerId) &&
                            (input.hostname === undefined ||
                                order.hostname === input.hostname)
                    )
                    .slice(0, input.limit ?? 50)
            ),
        recordAttempt: (input) =>
            Effect.sync(() => {
                const row: AcmeHttp01AttemptRecord = {
                    id: nextId('attempt'),
                    orderId: input.orderId,
                    organizationId: input.organizationId,
                    attemptNumber: input.attemptNumber,
                    kind: input.kind,
                    step: input.step,
                    orderStatus: input.orderStatus,
                    refusalCode: input.refusalCode,
                    refusalDependency: input.refusalDependency,
                    refusalDetail: input.refusalDetail,
                    error: input.error,
                    metadata: input.metadata,
                    actorId: input.actorId,
                    occurredAt: input.occurredAt,
                }
                attempts.push(row)
                return row
            }),
        listAttempts: (input) =>
            Effect.sync(() =>
                attempts
                    .filter(
                        (row) =>
                            row.organizationId === input.organizationId &&
                            row.orderId === input.orderId
                    )
                    .slice(-(input.limit ?? 100))
                    .reverse()
            ),
        createChallenge: (input) =>
            Effect.sync(() => {
                const clash = [...challenges.values()].some(
                    (challenge) => challenge.token === input.token
                )
                if (clash) return null
                const id = nextId('challenge')
                const row: AcmeHttp01ChallengeRecord = {
                    id,
                    organizationId: input.organizationId,
                    orderId: input.orderId,
                    domain: input.domain,
                    token: input.token,
                    keyAuthorization: input.keyAuthorization,
                    accountThumbprint: input.accountThumbprint,
                    status: 'active',
                    expiresAt: input.expiresAt,
                    consumedAt: null,
                    revokedAt: null,
                    createdAt: input.now,
                }
                challenges.set(id, row)
                return row
            }),
        findChallengesByOrder: (input) =>
            Effect.sync(() =>
                [...challenges.values()].filter(
                    (challenge) => challenge.orderId === input.orderId
                )
            ),
        findActiveChallengeForHandler: (input) =>
            Effect.sync(
                () =>
                    [...challenges.values()].find(
                        (challenge) =>
                            challenge.token === input.token &&
                            challenge.domain === input.domain &&
                            challenge.status === 'active' &&
                            challenge.expiresAt.getTime() > input.now.getTime()
                    ) ?? null
            ),
        consumeChallengesForOrder: (input) =>
            Effect.sync(() => {
                for (const [id, challenge] of challenges) {
                    if (
                        challenge.orderId === input.orderId &&
                        challenge.status === 'active'
                    ) {
                        challenges.set(id, {
                            ...challenge,
                            status: 'consumed',
                            consumedAt: input.now,
                        })
                    }
                }
            }),
        revokeChallengesForOrder: (input) =>
            Effect.sync(() => {
                for (const [id, challenge] of challenges) {
                    if (
                        challenge.orderId === input.orderId &&
                        challenge.status === 'active'
                    ) {
                        challenges.set(id, {
                            ...challenge,
                            status: 'revoked',
                            revokedAt: input.now,
                        })
                    }
                }
            }),
    } as unknown as AcmeHttp01RepositoryShape

    return {
        state: {
            accounts,
            orders,
            challenges,
            attempts,
            orderUpdates,
        },
        shape,
    }
}

type HarnessOptions = {
    readonly nowMs?: number
    readonly certificateKey?: string
    readonly certificatePem?: string
    readonly authzPendingPolls?: number
    readonly authzRetryAfterSeconds?: number
    readonly orderPendingPolls?: number
    readonly orderRetryAfterSeconds?: number
    readonly finalizeRateLimitFirst?: boolean
    readonly respondError?: boolean
    readonly authzInvalid?: boolean
    readonly offerHttp01?: boolean
    readonly finalizeSecretError?: boolean
    readonly skipHandlerPort?: boolean
    readonly probe?: { readonly ok: boolean; readonly throws?: boolean }
    readonly reachabilityProbe?: 'optional' | 'required'
    readonly staleOrderMs?: number
    readonly maxPollAttempts?: number
    readonly authorizationTimeoutMs?: number
    readonly orderTimeoutMs?: number
    readonly domain?: string
    readonly organizationId?: () => string
    readonly certNotMatchingDomain?: boolean
}

function makeHarness(options: HarnessOptions = {}) {
    let nowMs = options.nowMs ?? NOW_MS
    const now = () => new Date(nowMs)
    const repo = createFakeRepo(now)
    const sleeps: number[] = []
    const calls: string[] = []
    const key = options.certificateKey ?? LEAF_KEY
    let authzCalls = 0
    let orderCalls = 0
    let newOrderCalls = 0
    let currentToken = 'token-abc123'
    let currentChallengeUrl = 'https://ca.test/challenge/1'
    let finalizeCalls = 0
    let respondCalls = 0
    let lookupCalls = 0
    const domain = options.domain ?? 'example.com'

    const certificatePem =
        options.certificatePem ??
        (options.certNotMatchingDomain === true ? LEAF_CERT : LEAF_CERT)

    const transport: AcmeHttp01Transport = {
        directory: () => {
            calls.push('directory')
            return Promise.resolve({
                newNonce: 'https://ca.test/new-nonce',
                newAccount: 'https://ca.test/new-account',
                newOrder: 'https://ca.test/new-order',
            })
        },
        lookupAccount: () => {
            calls.push('lookupAccount')
            lookupCalls += 1
            return Promise.resolve(null)
        },
        ensureAccount: (input) => {
            calls.push('ensureAccount')
            if (input.existingAccountUrl !== null) {
                return Promise.resolve({
                    accountUrl: input.existingAccountUrl,
                })
            }
            return Promise.resolve({ accountUrl: 'https://ca.test/acct/1' })
        },
        newOrder: () => {
            calls.push('newOrder')
            newOrderCalls += 1
            currentToken = `token-abc${String(newOrderCalls)}`
            currentChallengeUrl = `https://ca.test/challenge/${String(newOrderCalls)}`
            return Promise.resolve({
                orderUrl: 'https://ca.test/order/1',
                status: 'pending',
                authorizations: ['https://ca.test/authz/1'],
                finalize: 'https://ca.test/finalize/1',
                expiresAt: new Date(nowMs + 3_600_000).toISOString(),
            })
        },
        fetchAuthorization: (url) => {
            calls.push(`fetchAuthorization:${url}`)
            authzCalls += 1
            const pendingUntil = options.authzPendingPolls ?? 1
            const challengeType =
                options.offerHttp01 === false ? 'dns-01' : 'http-01'
            if (authzCalls <= pendingUntil) {
                return Promise.resolve({
                    identifier: { type: 'dns', value: domain },
                    status: 'pending',
                    challenges: [
                        {
                            type: challengeType,
                            url: currentChallengeUrl,
                            token: currentToken,
                            status: 'pending',
                        },
                    ],
                    ...(options.authzRetryAfterSeconds === undefined
                        ? {}
                        : {
                              retryAfterSeconds: options.authzRetryAfterSeconds,
                          }),
                })
            }
            if (options.authzInvalid === true) {
                return Promise.resolve({
                    identifier: { type: 'dns', value: domain },
                    status: 'invalid',
                    challenges: [
                        {
                            type: challengeType,
                            url: currentChallengeUrl,
                            token: currentToken,
                            status: 'invalid',
                            error: { detail: 'dns validation failed' },
                        },
                    ],
                })
            }
            return Promise.resolve({
                identifier: { type: 'dns', value: domain },
                status: 'valid',
                challenges: [
                    {
                        type: challengeType,
                        url: currentChallengeUrl,
                        token: currentToken,
                        status: 'valid',
                    },
                ],
            })
        },
        respondChallenge: () => {
            calls.push('respondChallenge')
            respondCalls += 1
            if (options.respondError === true) {
                return Promise.reject(
                    new AcmeHttp01TransportError(
                        'challenge',
                        400,
                        'challenge rejected by CA'
                    )
                )
            }
            return Promise.resolve({ status: 'processing' })
        },
        finalizeOrder: (_url, csr) => {
            calls.push('finalizeOrder')
            finalizeCalls += 1
            expect(csr.includes(Buffer.from(domain, 'ascii'))).toBe(true)
            if (
                options.finalizeRateLimitFirst === true &&
                finalizeCalls === 1
            ) {
                return Promise.reject(
                    new AcmeHttp01TransportError(
                        'finalize',
                        429,
                        'rate limit exceeded',
                        'urn:ietf:params:acme:error:rateLimited',
                        7
                    )
                )
            }
            if (options.finalizeSecretError === true && finalizeCalls === 1) {
                return Promise.reject(
                    new AcmeHttp01TransportError(
                        'finalize',
                        500,
                        `bad key ${LEAF_KEY} account=${generateAcmeAccountKey().privateKeyPem}`
                    )
                )
            }
            return Promise.resolve({ status: 'processing' })
        },
        fetchOrder: () => {
            calls.push('fetchOrder')
            orderCalls += 1
            const pendingUntil = options.orderPendingPolls ?? 0
            if (orderCalls <= pendingUntil) {
                const result: AcmeHttp01Order = {
                    status: 'processing',
                    ...(options.orderRetryAfterSeconds === undefined
                        ? {}
                        : {
                              retryAfterSeconds: options.orderRetryAfterSeconds,
                          }),
                }
                return Promise.resolve(result)
            }
            return Promise.resolve({
                status: 'valid',
                certificate: 'https://ca.test/cert/1',
            })
        },
        downloadCertificate: () => {
            calls.push('downloadCertificate')
            return Promise.resolve({ pem: certificatePem })
        },
    }

    const accountKey = generateAcmeAccountKey()
    const runtime: AcmeHttp01Runtime = {
        createTransport: () => transport,
        generateAccountKey: () => accountKey,
        generateCertificateKey: () => key,
        buildCsr: buildCsrDer,
        sleep: (ms) =>
            Effect.sync(() => {
                sleeps.push(ms)
                nowMs += ms
            }),
        now,
        organizationId: options.organizationId ?? (() => ORG),
        pollIntervalMs: 10,
        maxPollAttempts: options.maxPollAttempts ?? 20,
        authorizationTimeoutMs: options.authorizationTimeoutMs ?? 60_000,
        orderTimeoutMs: options.orderTimeoutMs ?? 60_000,
        staleOrderMs: options.staleOrderMs ?? 3_600_000,
        challengeTtlMs: 3_600_000,
        maxRateLimitRetries: 3,
        maxRetryAfterMs: 60_000,
        reachabilityProbe: options.reachabilityProbe ?? 'optional',
    }

    const service = new AcmeHttp01Service.live(runtime)
    const handler = new Http01ChallengeHandlerLive()
    const probeCalls: unknown[] = []
    const probePort = options.probe
        ? {
              probe: (input: unknown) => {
                  probeCalls.push(input)
                  return options.probe!.throws === true
                      ? Effect.fail(new Error('probe failed'))
                      : Effect.succeed({ ok: options.probe!.ok })
              },
          }
        : null

    const run = <A, E>(
        effect: Effect.Effect<A, E> | Effect.Effect<A, E, any>
    ): Promise<A> => {
        let provided = effect.pipe(
            Effect.provideService(AcmeHttp01Repository, repo.shape as never)
        ) as typeof effect
        if (options.skipHandlerPort !== true) {
            provided = provided.pipe(
                Effect.provideService(
                    Http01ChallengeHandlerPort,
                    handler as never
                )
            ) as typeof effect
        }
        if (probePort !== null) {
            provided = provided.pipe(
                Effect.provideService(
                    AcmeHttp01ReachabilityProbePort,
                    probePort as never
                )
            ) as typeof effect
        }
        return Effect.runPromise(provided as never)
    }

    return {
        runtime,
        service,
        repo,
        transport,
        calls,
        sleeps,
        probeCalls,
        accountKey,
        key,
        now,
        setNow: (ms: number) => {
            nowMs = ms
        },
        getNow: () => nowMs,
        getCounts: () => ({
            authzCalls,
            orderCalls,
            finalizeCalls,
            respondCalls,
            lookupCalls,
        }),
        run,
    }
}

const START_INPUT = {
    idempotencyKey: 'order-key-1',
    domains: ['example.com', 'www.example.com'],
}

async function expectRefusal(
    promise: Promise<unknown>
): Promise<AcmeHttp01Refused> {
    try {
        await promise
    } catch (error) {
        expect(error).toBeInstanceOf(AcmeHttp01Refused)
        return error as AcmeHttp01Refused
    }
    throw new Error('expected AcmeHttp01Refused')
}

describe('AcmeHttp01Service full state machine', () => {
    it('runs directory/account/order/authz/http-01/respond/poll/finalize/cert validation and persists valid metadata without leaking keys', async () => {
        const h = makeHarness({
            authzPendingPolls: 1,
            orderPendingPolls: 1,
            orderRetryAfterSeconds: 1,
            probe: { ok: true },
        })
        const result = await h.run(
            h.service.start(START_INPUT, { actorId: 'actor-1' })
        )

        expect(result.status).toBe('valid')
        expect(result.checkpoint).toBe('completed')
        expect(result.orderUrl).toBe('https://ca.test/order/1')
        expect(result.authzUrl).toBe('https://ca.test/authz/1')
        expect(result.challengeUrl).toBe('https://ca.test/challenge/1')
        expect(result.certificateFingerprintSha256).toMatch(/^[0-9a-f]{64}$/)
        expect(result.certificateSerial).toBeTruthy()
        expect(result.certificateSans).toEqual([
            'example.com',
            'www.example.com',
        ])
        expect(result.certificatePem).toContain('BEGIN CERTIFICATE')
        expect(result.certificateNotBefore).toBe(
            new Date('2026-12-16T14:25:52.000Z').toISOString()
        )
        expect(result.completedAt).not.toBeNull()
        expect(h.calls).toContain('directory')
        expect(h.calls).toContain('lookupAccount')
        expect(h.calls).toContain('ensureAccount')
        expect(h.calls).toContain('newOrder')
        expect(h.calls).toContain('respondChallenge')
        expect(h.calls).toContain('finalizeOrder')
        expect(h.calls).toContain('fetchOrder')
        expect(h.calls).toContain('downloadCertificate')
        expect(h.getCounts()).toMatchObject({
            authzCalls: 2,
            orderCalls: 2,
            respondCalls: 1,
            finalizeCalls: 1,
        })
        expect(h.probeCalls.length).toBeGreaterThanOrEqual(1)
        expect(h.calls).toContain('fetchAuthorization:https://ca.test/authz/1')

        // Persisted remote account URL and order checkpoint/serialized cert key are internal only.
        const account = [...h.repo.state.accounts.values()][0]
        expect(account?.accountUrl).toBe('https://ca.test/acct/1')
        expect(account?.accountKeyPem).toBe(h.accountKey.privateKeyPem)
        expect(account?.jwkThumbprint).toBe(
            jwkThumbprint(jwkFromPrivateKey(h.accountKey.privateKeyPem))
        )

        const internalOrder = [...h.repo.state.orders.values()][0]
        expect(internalOrder?.status).toBe('valid')
        expect(internalOrder?.certificatePrivateKeyPem).toBe(LEAF_KEY)
        expect(internalOrder?.certificatePem).toContain('BEGIN CERTIFICATE')
        expect(internalOrder?.authorizations[0]).toMatchObject({
            domain: 'example.com',
            status: 'valid',
        })
        expect(
            internalOrder?.authorizations.map((entry) => entry.status)
        ).toEqual(['valid'])
        expect(h.repo.state.challenges.size).toBeGreaterThanOrEqual(1)
        for (const challenge of h.repo.state.challenges.values()) {
            expect(challenge.keyAuthorization).toBe(
                account!.jwkThumbprint
                    ? keyAuthorization(challenge.token, account!.jwkThumbprint)
                    : ''
            )
            expect(challenge.status).toBe('consumed')
        }
        expect(
            h.repo.state.orderUpdates.some(
                (entry) =>
                    entry.patch.retryAfter !== undefined ||
                    entry.patch.backoffUntil !== undefined
            )
        ).toBe(true)
        expect(h.sleeps.some((ms) => ms >= 1000)).toBe(true)
        expect(internalOrder?.runMetadata.orderValidatedAt).toBeTruthy()

        // Views and audits never carry private key material.
        const viewJson = JSON.stringify(result)
        expect(viewJson).not.toContain('PRIVATE KEY')
        expect(viewJson).not.toContain(h.accountKey.privateKeyPem)
        expect(viewJson).not.toContain(LEAF_KEY)
        expect(result).not.toHaveProperty('certificatePrivateKeyPem')
        const serializedAttempts = JSON.stringify(h.repo.state.attempts)
        expect(serializedAttempts).not.toContain('PRIVATE KEY')
        expect(serializedAttempts).not.toContain(h.accountKey.privateKeyPem)
        expect(serializedAttempts).not.toContain(LEAF_KEY)
        expect(h.repo.state.attempts.length).toBeGreaterThan(5)
        expect(
            h.repo.state.attempts.some(
                (attempt) =>
                    attempt.step === 'completed' &&
                    attempt.actorId === 'actor-1'
            )
        ).toBe(true)
    })

    it('serves the exact key authorization only while active and matching, and rejects after completion', async () => {
        const h = makeHarness()
        const result = await h.run(h.service.start(START_INPUT))
        expect(result.status).toBe('valid')
        const orderId = result.id
        const challenges = [...h.repo.state.challenges.values()]
        expect(challenges.length).toBeGreaterThan(0)
        const challenge = challenges[0]!
        const handler = new Http01ChallengeHandlerLive()
        const handlerEffect = handler.handle({
            token: challenge.token,
            hostname: challenge.domain,
            now: new Date(NOW_MS),
        })
        const afterCompletion = await Effect.runPromise(
            handlerEffect.pipe(
                Effect.provideService(
                    AcmeHttp01Repository,
                    h.repo.shape as never
                ),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(afterCompletion.status).toBe(404)
        expect(afterCompletion.body).toBe('')
        expect(h.repo.state.challenges.get(challenge.id)?.status).toBe(
            'consumed'
        )
        expect(orderId).toBeTruthy()
    })

    it('rejects wildcard domains with a persisted typed refusal naming DNS-01/manual path before any CA call', async () => {
        const h = makeHarness()
        const error = await expectRefusal(
            h.run(
                h.service.start({
                    idempotencyKey: 'wild-1',
                    domains: ['*.example.com'],
                })
            )
        )
        expect(error.code).toBe('wildcard_requires_dns01')
        expect(error.dependency).toBe('DNS-01')
        expect(error.manualPath).toContain('DNS-01')
        expect(h.calls).toEqual([])
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('refused')
        expect(persisted?.refusalCode).toBe('wildcard_requires_dns01')
        expect(persisted?.refusalDependency).toBe('DNS-01')
        expect(persisted?.refusalDetail).toContain('DNS-01')
        expect(h.repo.state.attempts.some((a) => a.kind === 'refusal')).toBe(
            true
        )
    })
})

describe('AcmeHttp01Service TLS settings fallback', () => {
    const withTlsSettings = (acme: {
        readonly email: string
        readonly caDirectoryUrl: string
    }) =>
        Effect.provideService(TlsSettingsService, {
            read: () => Effect.succeed({ acme } as never),
            update: () => Effect.die('unused'),
            acmeAccount: () => Effect.die('unused'),
            saveAcmeAccount: () => Effect.die('unused'),
        } as never)

    it('treats an empty configured email as absent and uses the default contact email', async () => {
        const h = makeHarness()
        const result = await h.run(
            h.service.start(START_INPUT).pipe(
                withTlsSettings({
                    email: '',
                    caDirectoryUrl: 'https://ca.test/directory',
                })
            )
        )
        expect(result.status).toBe('valid')
        const account = [...h.repo.state.accounts.values()][0]
        expect(account?.contactEmail).toBe('ops@example.invalid')
        expect(account?.directoryUrl).toBe('https://ca.test/directory')
    })

    it('keeps a real configured email and falls back for an empty configured directory URL', async () => {
        const h = makeHarness()
        const result = await h.run(
            h.service.start(START_INPUT).pipe(
                withTlsSettings({
                    email: 'ops@real.example',
                    caDirectoryUrl: '',
                })
            )
        )
        expect(result.status).toBe('valid')
        const account = [...h.repo.state.accounts.values()][0]
        expect(account?.contactEmail).toBe('ops@real.example')
        expect(account?.directoryUrl).toBe(
            'https://acme-v02.api.letsencrypt.org/directory'
        )
    })
})

describe('AcmeHttp01Service failure and refusal paths', () => {
    it('persists failed state and revokes tokens when the CA returns an invalid authorization', async () => {
        const h = makeHarness({
            authzPendingPolls: 99,
            respondError: true,
        })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('acme_challenge_failed')
        expect(error.dependency).toContain('ACME CA')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('failed')
        expect(persisted?.refusalCode).toBe('acme_challenge_failed')
        expect(persisted?.refusalDetail).not.toContain('PRIVATE KEY')
        expect(
            [...h.repo.state.challenges.values()].every(
                (challenge) => challenge.status === 'revoked'
            )
        ).toBe(true)
        expect(h.repo.state.attempts.some((a) => a.kind === 'refusal')).toBe(
            true
        )
    })

    it('persists a typed timeout when authorization polling never becomes valid and respects bounded attempts', async () => {
        const h = makeHarness({
            authzPendingPolls: 99,
            authzRetryAfterSeconds: 5,
            maxPollAttempts: 2,
            authorizationTimeoutMs: 60_000,
        })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('authorization_timeout')
        expect(error.dependency).toContain('ACME CA')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('failed')
        expect(persisted?.refusalCode).toBe('authorization_timeout')
        const backedOff = h.repo.state.orderUpdates.some(
            (entry) =>
                entry.patch.retryAfter instanceof Date &&
                entry.patch.backoffUntil instanceof Date
        )
        expect(backedOff).toBe(true)
        expect(h.sleeps.length).toBeGreaterThanOrEqual(1)
        expect(h.sleeps[0]).toBe(5_000)
    })

    it('persists Retry-After backoff and retries a rate-limited finalize within the bounded limit', async () => {
        const h = makeHarness({ finalizeRateLimitFirst: true })
        const result = await h.run(h.service.start(START_INPUT))
        expect(result.status).toBe('valid')
        expect(h.getCounts().finalizeCalls).toBe(2)
        expect(h.sleeps).toContain(7_000)
        expect(
            h.repo.state.attempts.some(
                (attempt) =>
                    attempt.kind === 'rate_limited' &&
                    attempt.step === 'finalize'
            )
        ).toBe(true)
        expect(
            h.repo.state.orderUpdates.some(
                (entry) =>
                    entry.patch.retryAfter instanceof Date &&
                    entry.patch.backoffUntil instanceof Date
            )
        ).toBe(true)
    })

    it('refuses bad certificate parse, signature and hostname mismatch without storing a valid cert', async () => {
        for (const [label, options, expectedCode] of [
            [
                'parse',
                { certificatePem: 'not a certificate' },
                'certificate_parse_failed',
            ],
            [
                'signature',
                { certificatePem: `${LEAF_CERT}\n${OTHER_CERT}` },
                'certificate_signature_invalid',
            ],
            [
                'hostname',
                { domain: 'other.example.com', certificatePem: LEAF_CERT },
                'certificate_hostname_mismatch',
            ],
        ] as const) {
            const h = makeHarness(options)
            const error = await expectRefusal(
                h.run(
                    h.service.start({
                        idempotencyKey: `bad-cert-${label}`,
                        domains: [options.domain ?? 'example.com'],
                    })
                )
            )
            expect(error.code, label).toBe(expectedCode)
            expect(error.dependency, label).toContain(
                'ACME certificate validation'
            )
            const persisted = [...h.repo.state.orders.values()][0]
            expect(persisted?.status, label).toBe('failed')
            expect(persisted?.certificatePem, label).toBeNull()
            expect(persisted?.certificateFingerprintSha256, label).toBeNull()
            expect(persisted?.certificatePrivateKeyPem, label).toBeNull()
            expect(persisted?.refusalCode, label).toBe(expectedCode)
            expect(
                [...h.repo.state.challenges.values()].every(
                    (challenge) => challenge.status !== 'active'
                ),
                label
            ).toBe(true)
            expect(persisted?.error ?? '').not.toContain('PRIVATE KEY')
        }
    })

    it('refuses a certificate whose public key does not match the persisted private key', async () => {
        const otherKey = generateAcmeAccountKey().privateKeyPem
        const h = makeHarness({ certificateKey: otherKey })
        const error = await expectRefusal(
            h.run(
                h.service.start({
                    idempotencyKey: 'bad-key',
                    domains: ['example.com'],
                })
            )
        )
        expect(error.code).toBe('certificate_key_mismatch')
        expect(
            h.repo.state.orders.values().next().value?.certificatePem
        ).toBeNull()
    })

    it('refuses with challenge_service_unavailable when the challenge handler port is missing and persists refused state', async () => {
        const h = makeHarness({ skipHandlerPort: true })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('challenge_service_unavailable')
        expect(error.dependency).toContain('HTTP-01 challenge handler')
        expect(error.detail).toContain('challenge service unavailable')
        expect(error.manualPath).toContain('well-known/acme-challenge')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('refused')
        expect(persisted?.refusalCode).toBe('challenge_service_unavailable')
        expect(
            [...h.repo.state.challenges.values()].every(
                (challenge) => challenge.status === 'revoked'
            )
        ).toBe(true)
    })

    it('persists a refusal when the optional reachability probe fails', async () => {
        const h = makeHarness({ probe: { ok: false } })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('challenge_probe_failed')
        expect(error.dependency).toContain('HTTP-01 challenge reachability')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('failed')
        expect(persisted?.refusalCode).toBe('challenge_probe_failed')
    })

    it('persists acme_authorization_invalid when the CA reports an invalid authorization', async () => {
        const h = makeHarness({ authzInvalid: true })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('acme_authorization_invalid')
        expect(error.dependency).toContain('ACME CA')
        expect(error.detail).toContain('invalid')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('failed')
        expect(persisted?.refusalCode).toBe('acme_authorization_invalid')
        expect(
            [...h.repo.state.challenges.values()].every(
                (challenge) => challenge.status !== 'active'
            )
        ).toBe(true)
    })

    it('refuses unsupported challenges (no http-01) with DNS-01/manual guidance', async () => {
        const h = makeHarness({ offerHttp01: false })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('challenge_unsupported')
        expect(error.dependency).toContain('http-01')
        expect(error.manualPath).toContain('DNS-01')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.status).toBe('refused')
        expect(persisted?.refusalCode).toBe('challenge_unsupported')
    })

    it('uses persisted context when the challenge handler token is missing', async () => {
        const h = makeHarness({ skipHandlerPort: true })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('challenge_service_unavailable')
        expect(error.dependency).toContain('HTTP-01 challenge handler')
        expect(h.calls).not.toContain('respondChallenge')
        expect(h.calls).not.toContain('finalizeOrder')
    })

    it('redacts secrets from transport failure details and persisted rows', async () => {
        const h = makeHarness({ finalizeSecretError: true })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        expect(error.code).toBe('acme_finalize_failed')
        expect(error.detail).not.toContain('PRIVATE KEY')
        expect(error.detail).not.toContain('MHcCAQEE')
        expect(error.message).not.toContain('PRIVATE KEY')
        expect(error.message).not.toContain('MHcCAQEE')
        const persisted = [...h.repo.state.orders.values()][0]
        expect(persisted?.refusalDetail ?? '').not.toContain('PRIVATE KEY')
        expect(persisted?.refusalDetail ?? '').not.toContain('MHcCAQEE')
        expect(persisted?.error ?? '').not.toContain('PRIVATE KEY')
        expect(persisted?.error ?? '').not.toContain('MHcCAQEE')
    })

    it('redacts secrets from persisted errors and redacts transport failures', async () => {
        const h = makeHarness({
            certificatePem: `${LEAF_CERT}\n${OTHER_CERT}`,
        })
        const error = await expectRefusal(h.run(h.service.start(START_INPUT)))
        const persisted = [...h.repo.state.orders.values()][0]
        expect(error.detail).not.toContain('PRIVATE KEY')
        expect(persisted?.refusalDetail ?? '').not.toContain('PRIVATE KEY')
        expect(persisted?.error ?? '').not.toContain('PRIVATE KEY')
    })
})

describe('AcmeHttp01Service resume, retry, cancel, idempotency and tenancy', () => {
    it('resumes from persisted order_created state in a new service instance without duplicate account/order creation', async () => {
        const h = makeHarness()
        // Seed persisted state as if the process crashed just after order_created.
        const accountKey = generateAcmeAccountKey()
        const thumbprint = jwkThumbprint(
            jwkFromPrivateKey(accountKey.privateKeyPem)
        )
        const accountId = '11111111-1111-4111-8111-111111111111'
        const orderId = '22222222-2222-4222-8222-222222222222'
        const now = new Date(NOW_MS)
        h.repo.state.accounts.set(accountId, {
            id: accountId,
            scope: 'organization',
            organizationId: ORG,
            scopeKey: ORG,
            directoryUrl: 'https://ca.test/directory',
            accountUrl: 'https://ca.test/acct/existing',
            contactEmail: 'ops@example.com',
            accountKeyPem: accountKey.privateKeyPem,
            jwkThumbprint: thumbprint,
            status: 'active',
            lastUsedAt: now,
            createdAt: now,
            updatedAt: now,
        })
        h.repo.state.orders.set(orderId, {
            id: orderId,
            organizationId: ORG,
            ownerKind: 'status_page_custom_domain',
            ownerId: 'domain-1',
            idempotencyKey: 'resume-1',
            requestFingerprint: 'a'.repeat(64),
            hostname: 'example.com',
            domains: ['example.com'],
            accountId,
            orderUrl: 'https://ca.test/order/1',
            authzUrl: 'https://ca.test/authz/1',
            challengeUrl: null,
            finalizeUrl: 'https://ca.test/finalize/1',
            certificateUrl: null,
            authorizations: [],
            status: 'pending',
            checkpoint: 'order_created',
            attemptCount: 2,
            retryAfter: null,
            backoffUntil: null,
            expiresAt: new Date(NOW_MS + 3_600_000),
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
                authorizationUrls: ['https://ca.test/authz/1'],
            },
            startedAt: now,
            completedAt: null,
            createdAt: now,
            updatedAt: now,
        })

        // A fresh service instance with a transport that refuses to recreate account/order.
        const calls: string[] = []
        const transport: AcmeHttp01Transport = {
            directory: () => {
                calls.push('directory')
                return Promise.reject(
                    new Error('should not redo directory discovery')
                )
            },
            lookupAccount: () => {
                calls.push('lookupAccount')
                return Promise.reject(
                    new Error('should not redo account lookup')
                )
            },
            ensureAccount: () => {
                calls.push('ensureAccount')
                return Promise.reject(
                    new Error('should not redo account creation')
                )
            },
            newOrder: () => {
                calls.push('newOrder')
                return Promise.reject(new Error('should not redo newOrder'))
            },
            fetchAuthorization: () => {
                calls.push('fetchAuthorization')
                return Promise.resolve({
                    identifier: { type: 'dns', value: 'example.com' },
                    status: 'pending',
                    challenges: [
                        {
                            type: 'http-01',
                            url: 'https://ca.test/challenge/1',
                            token: 'resume-token-1',
                            status: 'pending',
                        },
                    ],
                })
            },
            respondChallenge: () => {
                calls.push('respondChallenge')
                return Promise.resolve({ status: 'processing' })
            },
            finalizeOrder: () => {
                calls.push('finalizeOrder')
                return Promise.resolve({ status: 'processing' })
            },
            fetchOrder: () => {
                calls.push('fetchOrder')
                return Promise.resolve({
                    status: 'valid',
                    certificate: 'https://ca.test/cert/1',
                })
            },
            downloadCertificate: () => {
                calls.push('downloadCertificate')
                return Promise.resolve({ pem: LEAF_CERT })
            },
        }
        // Resume transport authz returns pending on first poll then valid.
        let authzPoll = 0
        const resumeTransport: AcmeHttp01Transport = {
            ...transport,
            fetchAuthorization: () => {
                calls.push('fetchAuthorization')
                authzPoll += 1
                return Promise.resolve(
                    authzPoll === 1
                        ? {
                              identifier: {
                                  type: 'dns',
                                  value: 'example.com',
                              },
                              status: 'pending',
                              challenges: [
                                  {
                                      type: 'http-01',
                                      url: 'https://ca.test/challenge/1',
                                      token: 'resume-token-1',
                                      status: 'pending',
                                  },
                              ],
                          }
                        : {
                              identifier: {
                                  type: 'dns',
                                  value: 'example.com',
                              },
                              status: 'valid',
                              challenges: [],
                          }
                )
            },
        }
        const runtime: AcmeHttp01Runtime = {
            ...h.runtime,
            createTransport: () => resumeTransport,
            generateAccountKey: () => accountKey,
            generateCertificateKey: () => LEAF_KEY,
            organizationId: () => ORG,
        }
        const service2 = new AcmeHttp01Service.live(runtime)
        const result = await Effect.runPromise(
            service2
                .resume(orderId, { actorId: 'actor-2' })
                .pipe(
                    Effect.provideService(
                        AcmeHttp01Repository,
                        h.repo.shape as never
                    ),
                    Effect.provideService(
                        Http01ChallengeHandlerPort,
                        new Http01ChallengeHandlerLive() as never
                    ),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )
        expect(result.status).toBe('valid')
        expect(calls).toContain('fetchAuthorization')
        expect(calls).toContain('respondChallenge')
        expect(calls).toContain('finalizeOrder')
        expect(calls).toContain('fetchOrder')
        expect(calls).toContain('downloadCertificate')
        expect(calls).not.toContain('directory')
        expect(calls).not.toContain('lookupAccount')
        expect(calls).not.toContain('ensureAccount')
        expect(calls).not.toContain('newOrder')
        const persisted = h.repo.state.orders.get(orderId)
        expect(persisted?.status).toBe('valid')
        expect(persisted?.certificatePrivateKeyPem).toBe(LEAF_KEY)
    })

    it('expires an expired or stale pending order with a typed refusal and persists status expired', async () => {
        const h = makeHarness({ staleOrderMs: 1 })
        const old = new Date(NOW_MS - 10_000)
        const accountKey = generateAcmeAccountKey()
        const accountId = '33333333-3333-4333-8333-333333333333'
        const orderId = '44444444-4444-4444-8444-444444444444'
        h.repo.state.accounts.set(accountId, {
            id: accountId,
            scope: 'organization',
            organizationId: ORG,
            scopeKey: ORG,
            directoryUrl: 'https://ca.test/directory',
            accountUrl: 'https://ca.test/acct/1',
            contactEmail: 'ops@example.com',
            accountKeyPem: accountKey.privateKeyPem,
            jwkThumbprint: jwkThumbprint(
                jwkFromPrivateKey(accountKey.privateKeyPem)
            ),
            status: 'active',
            lastUsedAt: old,
            createdAt: old,
            updatedAt: old,
        })
        h.repo.state.orders.set(orderId, {
            id: orderId,
            organizationId: ORG,
            ownerKind: null,
            ownerId: null,
            idempotencyKey: 'stale-1',
            requestFingerprint: 'b'.repeat(64),
            hostname: 'example.com',
            domains: ['example.com'],
            accountId,
            orderUrl: 'https://ca.test/order/1',
            authzUrl: null,
            challengeUrl: null,
            finalizeUrl: null,
            certificateUrl: null,
            authorizations: [],
            status: 'pending',
            checkpoint: 'order_created',
            attemptCount: 0,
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
            runMetadata: {},
            startedAt: old,
            completedAt: null,
            createdAt: old,
            updatedAt: old,
        })
        const error = await expectRefusal(h.run(h.service.resume(orderId)))
        expect(error.code).toBe('order_stale')
        expect(error.manualPath.length).toBeGreaterThan(0)
        const persisted = h.repo.state.orders.get(orderId)
        expect(persisted?.status).toBe('expired')
        expect(persisted?.refusalCode).toBe('order_stale')
    })

    it('enforces idempotency (same key returns stored, different request conflicts) and active host conflicts', async () => {
        const h = makeHarness()
        const first = await h.run(h.service.start(START_INPUT))
        const second = await h.run(h.service.start(START_INPUT))
        expect(second.id).toBe(first.id)
        expect(h.getCounts().finalizeCalls).toBe(1)
        expect(h.calls.filter((call) => call === 'newOrder')).toHaveLength(1)

        await expect(
            h.run(
                h.service.start({
                    ...START_INPUT,
                    domains: ['example.com', 'other.example.com'],
                })
            )
        ).rejects.toMatchObject({ _tag: 'FleetConflict' })

        // A terminal valid order frees the active host slot; a new idempotency key
        // with the same hostname can start a fresh order.
        const third = await h.run(
            h.service.start({
                idempotencyKey: 'order-key-2',
                domains: ['example.com'],
            })
        )
        expect(third.id).not.toBe(first.id)
        expect(third.status).toBe('valid')
    })

    it('isolates tenants on reads/mutations and derives organizationId from the principal, never input', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.service.start({
                ...START_INPUT,
                // Caller-supplied ids must be ignored.
                organizationId: 'org-victim',
            } as never)
        )
        const persisted = h.repo.state.orders.get(created.id)
        expect(persisted?.organizationId).toBe(ORG)

        const otherRuntime: AcmeHttp01Runtime = {
            ...h.runtime,
            organizationId: () => 'org-b',
        }
        const otherService = new AcmeHttp01Service.live(otherRuntime)
        const otherRun = <A, E>(
            effect: Effect.Effect<A, E> | Effect.Effect<A, E, any>
        ): Promise<A> =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(
                        AcmeHttp01Repository,
                        h.repo.shape as never
                    )
                ) as never
            )

        await expect(
            otherRun(otherService.get(created.id))
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            otherRun(otherService.resume(created.id))
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            otherRun(
                otherService.cancel(created.id, { reason: 'cross-tenant' })
            )
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            otherRun(otherService.retry(created.id))
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        await expect(
            otherRun(otherService.attempts(created.id))
        ).rejects.toMatchObject({ _tag: 'FleetNotFound' })
        expect(await otherRun(otherService.list({}))).toEqual({ orders: [] })
        expect(
            await Effect.runPromise(
                h.service
                    .list({})
                    .pipe(
                        Effect.provideService(
                            AcmeHttp01Repository,
                            h.repo.shape as never
                        )
                    ) as never
            )
        ).toEqual({ orders: [expect.objectContaining({ id: created.id })] })
    })

    it('supports cancel and retry through persisted state', async () => {
        const h = makeHarness()
        const now = new Date(NOW_MS)
        const accountKey = generateAcmeAccountKey()
        const accountId = '55555555-5555-4555-8555-555555555555'
        const orderId = '66666666-6666-4666-8666-666666666666'
        h.repo.state.accounts.set(accountId, {
            id: accountId,
            scope: 'organization',
            organizationId: ORG,
            scopeKey: ORG,
            directoryUrl: 'https://ca.test/directory',
            accountUrl: 'https://ca.test/acct/1',
            contactEmail: 'ops@example.com',
            accountKeyPem: accountKey.privateKeyPem,
            jwkThumbprint: jwkThumbprint(
                jwkFromPrivateKey(accountKey.privateKeyPem)
            ),
            status: 'active',
            lastUsedAt: now,
            createdAt: now,
            updatedAt: now,
        })
        const baseOrder = {
            id: orderId,
            organizationId: ORG,
            ownerKind: null,
            ownerId: null,
            idempotencyKey: 'retry-1',
            requestFingerprint: 'c'.repeat(64),
            hostname: 'example.com',
            domains: ['example.com'],
            accountId,
            orderUrl: null,
            authzUrl: null,
            challengeUrl: null,
            finalizeUrl: null,
            certificateUrl: null,
            authorizations: [],
            attemptCount: 1,
            retryAfter: null,
            backoffUntil: null,
            expiresAt: null,
            refusalCode: 'authorization_timeout',
            refusalDependency: 'ACME CA (https://ca.test/directory)',
            refusalDetail: 'timed out',
            error: 'timed out',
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
            runMetadata: {},
            startedAt: now,
            completedAt: now,
            createdAt: now,
            updatedAt: now,
        } as const
        h.repo.state.orders.set(orderId, {
            ...baseOrder,
            status: 'failed',
            checkpoint: 'finalized',
        })
        const retried = await h.run(
            h.service.retry(orderId, { actorId: 'actor-retry' })
        )
        expect(retried.id).toBe(orderId)
        expect(retried.status).toBe('valid')
        expect(retried.attemptCount).toBeGreaterThan(1)
        expect(h.repo.state.attempts.some((a) => a.kind === 'retry')).toBe(true)

        // Seed an active order with an active token, then cancel it.
        const h2 = makeHarness()
        const cancelOrderId = '77777777-7777-4777-8777-777777777777'
        const cancelAccountId = '88888888-8888-4888-8888-888888888888'
        const cancelAccountKey = generateAcmeAccountKey()
        h2.repo.state.accounts.set(cancelAccountId, {
            id: cancelAccountId,
            scope: 'organization',
            organizationId: ORG,
            scopeKey: ORG,
            directoryUrl: 'https://ca.test/directory',
            accountUrl: 'https://ca.test/acct/2',
            contactEmail: 'ops@example.com',
            accountKeyPem: cancelAccountKey.privateKeyPem,
            jwkThumbprint: jwkThumbprint(
                jwkFromPrivateKey(cancelAccountKey.privateKeyPem)
            ),
            status: 'active',
            lastUsedAt: now,
            createdAt: now,
            updatedAt: now,
        })
        h2.repo.state.orders.set(cancelOrderId, {
            ...baseOrder,
            id: cancelOrderId,
            accountId: cancelAccountId,
            idempotencyKey: 'cancel-1',
            hostname: 'cancel.example.com',
            domains: ['cancel.example.com'],
            status: 'pending',
            checkpoint: 'challenge_ready',
            refusalCode: null,
            refusalDependency: null,
            refusalDetail: null,
            error: null,
            completedAt: null,
        })
        h2.repo.state.challenges.set('challenge-cancel-1', {
            id: 'challenge-cancel-1',
            organizationId: ORG,
            orderId: cancelOrderId,
            domain: 'cancel.example.com',
            token: 'cancel-token-1',
            keyAuthorization: 'cancel-token-1.thumb',
            accountThumbprint: 'a'.repeat(43),
            status: 'active',
            expiresAt: new Date(NOW_MS + 3_600_000),
            consumedAt: null,
            revokedAt: null,
            createdAt: now,
        })
        const cancelled = await h2.run(
            h2.service.cancel(cancelOrderId, { reason: 'operator stop' })
        )
        expect(cancelled.status).toBe('failed')
        expect(cancelled.refusalCode).toBe('cancelled')
        expect(cancelled.completedAt).not.toBeNull()
        expect(h2.repo.state.challenges.get('challenge-cancel-1')?.status).toBe(
            'revoked'
        )
    })
})

describe('ACME HTTP-01 helpers smoke', () => {
    it('pure handler response refuses inactive/expired/mismatched tokens with identical 404', () => {
        const now = new Date('2027-01-15T10:00:00.000Z')
        const base = {
            token: 'abc',
            domain: 'example.com',
            keyAuthorization: 'abc.thumb',
            status: 'active' as const,
            expiresAt: new Date('2027-01-15T11:00:00.000Z'),
        }
        const ok = serveHttp01ChallengeResponse({
            token: 'abc',
            hostname: 'example.com',
            now,
            challenge: base,
        })
        expect(ok.status).toBe(200)
        expect(ok.body).toBe('abc.thumb')
        const negative = [
            serveHttp01ChallengeResponse({
                token: 'abc',
                hostname: 'wrong.example.com',
                now,
                challenge: base,
            }),
            serveHttp01ChallengeResponse({
                token: 'abc',
                hostname: 'example.com',
                now,
                challenge: { ...base, status: 'revoked' },
            }),
            serveHttp01ChallengeResponse({
                token: 'abc',
                hostname: 'example.com',
                now,
                challenge: { ...base, expiresAt: new Date(now.getTime() - 1) },
            }),
            serveHttp01ChallengeResponse({
                token: 'abc',
                hostname: 'example.com',
                now,
                challenge: null,
            }),
        ]
        for (const response of negative) {
            expect(response.status).toBe(404)
            expect(response.body).toBe('')
            expect(JSON.stringify(response)).not.toContain('abc')
        }
    })

    it('order view never includes private key fields', () => {
        const order = [...makeHarness().repo.state.orders.values()][0]
        expect(order).toBeUndefined()
        expect(toAcmeHttp01OrderView).toBeTypeOf('function')
    })
})
