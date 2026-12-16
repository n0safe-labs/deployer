import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    CustomCertificateService,
    type TlsCertificateView,
} from '@deployer/shared/core/modules/domain/certificates/custom-certificate.service'
import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import { FleetConflict, FleetInvalid } from '@/core/fleet.errors'
import { DnsProviderRegistryService } from '@/shared/dns/dns-provider-registry.service'

import { CertificateIssuanceRefused } from '../../reachability.errors'

import { AcmeProtocolError, type AcmeClientLike } from './acme-client'
import {
    buildCsrDer,
    generateAcmeAccountKey,
    generateCertificateKey,
} from './acme-csr'
import {
    CertificateIssuanceService,
    type CertificateIssuanceRuntime,
} from './certificate-issuance.service'
import {
    CertificateRenewalAttemptRepository,
    type CertificateRenewalAttemptFinishInput,
    type CertificateRenewalAttemptStartInput,
    type CertificateRenewalAttemptView,
} from './certificate-renewal-attempt.repository'

const NOW = new Date('2026-12-15T10:00:00.000Z')
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'

function directoryFetch() {
    return vi.fn(() =>
        Promise.resolve(
            new Response(
                JSON.stringify({
                    newNonce: 'https://ca.test/new-nonce',
                    newAccount: 'https://ca.test/new-account',
                    newOrder: 'https://ca.test/new-order',
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            )
        )
    )
}

function certificateView(
    host = 'example.com',
    domains = ['example.com', '*.example.com']
): TlsCertificateView {
    return {
        id: 'cert-1',
        host,
        domains,
        version: 1,
        source: 'acme',
        status: 'active',
        fingerprintSha256: 'fp',
        serialNumber: 'serial',
        issuer: 'issuer',
        subject: 'subject',
        notBefore: NOW.toISOString(),
        notAfter: new Date(NOW.getTime() + 90 * 86_400_000).toISOString(),
        supersedesId: null,
        revokedAt: null,
        revokedReason: null,
        createdAt: NOW.toISOString(),
    }
}

type RecordValue = {
    readonly id: string
    readonly zoneId: string
    readonly name: string
    readonly type: string
    readonly content: string
    readonly ttl: number
    readonly proxied: boolean
}

function setup(
    options: {
        readonly challenge?: 'http-01' | 'dns-01'
        readonly dnsProviderId?: string | null
        readonly laneWritable?: boolean
        readonly laneDetail?: string | null
        readonly applyWritten?: boolean
        readonly startReturnsNull?: boolean
        readonly failRespond?: boolean
        readonly failResolveTxtFirst?: boolean
        readonly existingAccount?: {
            accountUrl: string
            accountKeyPem: string
        } | null
    } = {}
) {
    const challenge = options.challenge ?? 'dns-01'
    const dnsProviderId =
        options.dnsProviderId === undefined ? 'cf1' : options.dnsProviderId
    const records: RecordValue[] = []
    let nextRecord = 0
    const registry = {
        listProviderTypes: vi.fn(() => Effect.succeed(['cloudflare'])),
        listAccounts: vi.fn(() =>
            Effect.succeed([{ providerId: 'cf1', providerType: 'cloudflare' }])
        ),
        findZoneForHostname: vi.fn(() =>
            Effect.succeed({ zoneId: 'z1', zoneName: 'example.com' })
        ),
        createRecord: vi.fn(
            (
                _account: unknown,
                input: {
                    readonly name: string
                    readonly type: string
                    readonly content: string
                }
            ) => {
                nextRecord += 1
                const record: RecordValue = {
                    id: `rec-${String(nextRecord)}`,
                    zoneId: 'z1',
                    name: input.name,
                    type: input.type,
                    content: input.content,
                    ttl: 120,
                    proxied: false,
                }
                records.push(record)
                return Effect.succeed(record)
            }
        ),
        deleteRecord: vi.fn(
            (_account: unknown, _zoneId: string, recordId: string) => {
                const index = records.findIndex(
                    (record) => record.id === recordId
                )
                if (index >= 0) records.splice(index, 1)
                return Effect.void
            }
        ),
    }

    const settingsView = {
        policy: {
            minVersion: '1.2',
            cipherSuites: [],
            hsts: {
                enabled: true,
                maxAgeSeconds: 31536000,
                includeSubdomains: true,
                preload: false,
            },
            httpsRedirect: true,
        },
        acme: {
            email: 'ops@sebille.net',
            ca: 'letsencrypt',
            caDirectoryUrl: 'https://ca.test/directory',
            challenge,
            dnsProviderId,
            autoRenewEnabled: true,
            renewBeforeDays: 30,
        },
        rowVersion: 1,
        updatedAt: NOW.toISOString(),
        updatedBy: null,
        acmeAccountUrl: null,
    }
    const settings = {
        read: vi.fn(() => Effect.succeed(settingsView as never)),
        acmeAccount: vi.fn(() =>
            Effect.succeed(
                (options.existingAccount === undefined
                    ? null
                    : options.existingAccount) as never
            )
        ),
        saveAcmeAccount: vi.fn(() => Effect.void),
        update: vi.fn(),
    }

    const laneStatus = {
        writable: options.laneWritable ?? true,
        basePath: options.laneWritable === false ? null : '/etc/traefik/tls',
        detail: options.laneDetail ?? null,
    }
    const lanes = {
        status: vi.fn(() => Effect.succeed(laneStatus)),
        apply: vi.fn(() =>
            Effect.succeed({
                written: options.applyWritten ?? true,
                certificateCount: 2,
                detail: null,
            })
        ),
        applyToLaneConfig: vi.fn(),
    }

    const cert = certificateView()
    const custom = {
        upload: vi.fn(() =>
            Effect.succeed({ certificate: cert, assignment: null } as never)
        ),
        assign: vi.fn(() =>
            Effect.succeed({ assignment: { id: 'assignment-1' } } as never)
        ),
        listCertificates: vi.fn(() => Effect.succeed([])),
        listAssignments: vi.fn(() => Effect.succeed([])),
        revoke: vi.fn(),
        listRenewalCandidates: vi.fn(() => Effect.succeed([])),
        getCertificate: vi.fn(),
    }

    let attemptRow: CertificateRenewalAttemptView | undefined
    const repository = {
        start: vi.fn((input: CertificateRenewalAttemptStartInput) => {
            if (options.startReturnsNull === true) {
                return Effect.succeed(null)
            }
            const view: CertificateRenewalAttemptView = {
                id: 'attempt-1',
                host: input.host,
                domains: [...input.domains],
                trigger: input.trigger,
                challenge: input.challenge,
                ca: input.ca,
                status: 'running',
                failureCode: null,
                detail: null,
                checklist: input.checklist,
                certificateId: null,
                startedAt: NOW.toISOString(),
                finishedAt: null,
            }
            attemptRow = view
            return Effect.succeed(view)
        }),
        finish: vi.fn(
            (id: string, input: CertificateRenewalAttemptFinishInput) => {
                const current = attemptRow
                if (current === undefined) {
                    return Effect.die(new Error('no attempt started'))
                }
                const next: CertificateRenewalAttemptView = {
                    ...current,
                    id,
                    status: input.status,
                    failureCode: input.failureCode ?? null,
                    detail: input.detail ?? null,
                    certificateId: input.certificateId ?? null,
                    checklist:
                        input.checklist === undefined
                            ? current.checklist
                            : input.checklist,
                    finishedAt: NOW.toISOString(),
                }
                attemptRow = next
                return Effect.succeed(next)
            }
        ),
        failStale: vi.fn(() => Effect.void),
        list: vi.fn(() =>
            Effect.succeed(attemptRow === undefined ? [] : [attemptRow])
        ),
    }

    const authzCalls = new Map<string, number>()
    const client: AcmeClientLike = {
        directory: vi.fn(() =>
            Promise.resolve({
                newNonce: 'https://ca.test/new-nonce',
                newAccount: 'https://ca.test/new-account',
                newOrder: 'https://ca.test/new-order',
            })
        ),
        ensureAccount: vi.fn(() =>
            Promise.resolve({
                accountUrl: 'https://ca.test/acct/1',
            })
        ),
        newOrder: vi.fn((identifiers: readonly string[]) =>
            Promise.resolve({
                orderUrl: 'https://ca.test/order/1',
                status: 'pending',
                authorizations: identifiers.map(
                    (_, index) => `https://ca.test/authz/${String(index + 1)}`
                ),
                finalize: 'https://ca.test/finalize/1',
            })
        ),
        fetchAuthorization: vi.fn((url: string) => {
            const count = authzCalls.get(url) ?? 0
            authzCalls.set(url, count + 1)
            const suffix = url.split('/').pop() ?? '1'
            const status = count === 0 ? 'pending' : 'valid'
            return Promise.resolve({
                identifier: { type: 'dns', value: 'example.com' },
                status,
                challenges: [
                    {
                        type: 'dns-01',
                        url: `https://ca.test/challenge/${suffix}`,
                        token: `token-${suffix}`,
                        status,
                    },
                ],
            })
        }),
        respondChallenge: vi.fn(() => {
            if (options.failRespond === true) {
                return Promise.reject(new Error('challenge refused'))
            }
            return Promise.resolve({ status: 'processing' })
        }),
        fetchOrder: vi.fn(() =>
            Promise.resolve({
                status: 'valid',
                certificate: 'https://ca.test/cert/1',
            })
        ),
        finalizeOrder: vi.fn(() => Promise.resolve({ status: 'processing' })),
        downloadCertificate: vi.fn(() => Promise.resolve(PEM)),
    }

    let txtLookups = 0
    const fetchMock = directoryFetch()
    const runtime: CertificateIssuanceRuntime = {
        createClient: vi.fn(() => client),
        generateAccountKey: generateAcmeAccountKey,
        generateCertificateKey,
        buildCsr: buildCsrDer,
        resolveTxt: (name: string) => {
            txtLookups += 1
            if (options.failResolveTxtFirst === true && txtLookups === 1) {
                return Promise.reject(new Error('ENODATA'))
            }
            const target = name.toLowerCase()
            return Promise.resolve(
                records
                    .filter(
                        (record) =>
                            record.type === 'TXT' &&
                            record.name.toLowerCase() === target
                    )
                    .map((record) => [record.content])
            )
        },
        sleep: () => Effect.void,
        now: () => NOW,
        fetch: fetchMock as unknown as typeof fetch,
        pollIntervalMs: 1,
        dnsTimeoutMs: 50,
        authorizationTimeoutMs: 50,
        orderTimeoutMs: 50,
    }

    const service = provideTo(
        new CertificateIssuanceService.live(runtime),
        (effect) =>
            effect.pipe(
                Effect.provideService(TlsSettingsService, settings as never),
                Effect.provideService(TlsLaneConfigService, lanes as never),
                Effect.provideService(
                    DnsProviderRegistryService,
                    registry as never
                ),
                Effect.provideService(
                    CustomCertificateService,
                    custom as never
                ),
                Effect.provideService(
                    CertificateRenewalAttemptRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, {} as never)
            ) as Effect.Effect<unknown>
    )

    return {
        service,
        runtime,
        client,
        registry,
        settings,
        lanes,
        custom,
        repository,
        records,
        fetchMock,
        cert,
        getAttempt: () => attemptRow,
    }
}

describe('CertificateIssuanceService', () => {
    it('issues a wildcard certificate through DNS-01, cleans TXT records, assigns both names, applies and records success', async () => {
        const h = setup()
        const result = await Effect.runPromise(
            h.service.issue(
                { domain: 'Example.COM', wildcard: true },
                { trigger: 'manual', createdBy: 'u1' }
            )
        )
        expect(result.attempt.status).toBe('succeeded')
        expect(result.attempt.certificateId).toBe('cert-1')
        expect(result.attempt.finishedAt).toBe(NOW.toISOString())
        expect(result.certificate?.id).toBe('cert-1')

        expect(h.client.newOrder).toHaveBeenCalledWith([
            'example.com',
            '*.example.com',
        ])
        expect(h.registry.createRecord).toHaveBeenCalledTimes(2)
        expect(h.registry.deleteRecord).toHaveBeenCalledTimes(2)
        expect(h.records).toHaveLength(0)
        expect(h.client.respondChallenge).toHaveBeenCalledTimes(2)
        expect(h.custom.upload).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'example.com',
                source: 'acme',
                domains: ['example.com', '*.example.com'],
                assignHostname: null,
                createdBy: 'u1',
            })
        )
        expect(h.custom.assign).toHaveBeenCalledTimes(2)
        expect(
            (h.custom.assign.mock.calls as unknown[][]).map(
                (call) => (call[0] as { hostname: string }).hostname
            )
        ).toEqual(['example.com', '*.example.com'])
        expect(h.lanes.apply).toHaveBeenCalledTimes(1)
        expect(h.settings.saveAcmeAccount).toHaveBeenCalledTimes(1)
        expect(h.settings.saveAcmeAccount).toHaveBeenCalledWith(
            expect.objectContaining({
                accountUrl: 'https://ca.test/acct/1',
            })
        )
        expect(h.repository.finish).toHaveBeenCalledWith(
            'attempt-1',
            expect.objectContaining({
                status: 'succeeded',
                certificateId: 'cert-1',
                failureCode: null,
            })
        )
    })

    it('retries TXT propagation after a transient lookup refusal', async () => {
        const h = setup({ failResolveTxtFirst: true })
        const result = await Effect.runPromise(
            h.service.issue({ domain: 'example.com', wildcard: true })
        )
        expect(result.attempt.status).toBe('succeeded')
        expect(h.client.respondChallenge).toHaveBeenCalledTimes(2)
    })

    it('refuses before touching the CA when the reachability checklist fails', async () => {
        const h = setup({
            laneWritable: false,
            laneDetail: 'TRAEFIK_CONFIG_BASE_PATH is not set',
        })
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: 'example.com', wildcard: true })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        const refused = failure as CertificateIssuanceRefused
        expect(refused.code).toBe('traefik_unavailable')
        expect(refused.dependency).toContain('TRAEFIK_CONFIG_BASE_PATH')
        expect(refused.attemptId).toBe('attempt-1')
        expect(h.runtime.createClient).not.toHaveBeenCalled()
        expect(h.registry.createRecord).not.toHaveBeenCalled()
        expect(h.custom.upload).not.toHaveBeenCalled()
        expect(h.repository.finish).toHaveBeenCalledWith(
            'attempt-1',
            expect.objectContaining({
                status: 'refused',
                failureCode: 'traefik_unavailable',
                detail: 'TRAEFIK_CONFIG_BASE_PATH is not set',
            })
        )
        expect(h.getAttempt()?.status).toBe('refused')
    })

    it('refuses wildcard issuance when the configured challenge is http-01', async () => {
        const h = setup({ challenge: 'http-01' })
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: '*.example.com', wildcard: true })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        const refused = failure as CertificateIssuanceRefused
        expect(refused.code).toBe('challenge_unavailable')
        expect(refused.dependency).toBe('ACME challenge (dns-01)')
        expect(h.repository.start).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'example.com',
                domains: ['example.com', '*.example.com'],
                challenge: 'http-01',
            })
        )
        expect(h.runtime.createClient).not.toHaveBeenCalled()
    })

    it('persists a refused attempt and names traefik-http-01-solver for non-wildcard HTTP-01', async () => {
        const h = setup({ challenge: 'http-01' })
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: 'example.com', wildcard: false })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        const refused = failure as CertificateIssuanceRefused
        expect(refused.code).toBe('challenge_unavailable')
        expect(refused.dependency).toBe('traefik-http-01-solver')
        expect(refused.detail).toContain('manual')
        expect(refused.attemptId).toBe('attempt-1')
        expect(h.runtime.createClient).not.toHaveBeenCalled()
        expect(h.registry.createRecord).not.toHaveBeenCalled()
        expect(h.custom.upload).not.toHaveBeenCalled()
        expect(h.repository.finish).toHaveBeenCalledWith(
            'attempt-1',
            expect.objectContaining({
                status: 'refused',
                failureCode: 'challenge_unavailable',
                detail: expect.stringContaining(
                    'traefik-http-01-solver'
                ) as string,
            })
        )
        expect(h.getAttempt()?.status).toBe('refused')
        expect(h.getAttempt()?.challenge).toBe('http-01')
    })

    it('refuses with a typed error when no DNS provider is configured', async () => {
        const h = setup({ dnsProviderId: null })
        const failure = await Effect.runPromise(
            Effect.flip(h.service.issue({ domain: 'example.com' }))
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        expect((failure as CertificateIssuanceRefused).code).toBe(
            'dns_provider_unavailable'
        )
        expect((failure as CertificateIssuanceRefused).dependency).toContain(
            'DNS provider'
        )
    })

    it('rejects invalid input and a concurrent running attempt', async () => {
        const h = setup()
        const invalid = await Effect.runPromise(
            Effect.flip(h.service.issue({ domain: 'not a domain' }))
        )
        expect(invalid).toBeInstanceOf(FleetInvalid)
        expect(h.repository.start).not.toHaveBeenCalled()

        const busy = setup({ startReturnsNull: true })
        const conflict = await Effect.runPromise(
            Effect.flip(busy.service.issue({ domain: 'example.com' }))
        )
        expect(conflict).toBeInstanceOf(FleetConflict)
    })

    it('records a failed attempt, cleans TXT records and names the ACME dependency when challenge validation fails', async () => {
        const h = setup({ failRespond: true })
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: 'example.com', wildcard: true })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        const refused = failure as CertificateIssuanceRefused
        expect(refused.code).toBe('acme_challenge_failed')
        expect(refused.dependency).toContain('ACME CA')
        expect(h.records).toHaveLength(0)
        expect(h.registry.deleteRecord).toHaveBeenCalledTimes(2)
        expect(h.custom.upload).not.toHaveBeenCalled()
        expect(h.repository.finish).toHaveBeenCalledWith(
            'attempt-1',
            expect.objectContaining({
                status: 'failed',
                failureCode: 'acme_challenge_failed',
            })
        )
        expect(h.getAttempt()?.status).toBe('failed')
    })

    it('records a failed attempt when Traefik apply does not write files', async () => {
        const h = setup({ applyWritten: false })
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: 'example.com', wildcard: true })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        expect((failure as CertificateIssuanceRefused).code).toBe(
            'traefik_apply_failed'
        )
        expect(h.repository.finish).toHaveBeenCalledWith(
            'attempt-1',
            expect.objectContaining({
                status: 'failed',
                failureCode: 'traefik_apply_failed',
                certificateId: 'cert-1',
            })
        )
    })

    it('uses the CA problem detail to map rate limits', async () => {
        const h = setup()
        ;(h.client.newOrder as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
            new AcmeProtocolError(
                'newOrder',
                429,
                'too many certificates already issued for example.com',
                'urn:ietf:params:acme:error:rateLimited'
            )
        )
        const failure = await Effect.runPromise(
            Effect.flip(
                h.service.issue({ domain: 'example.com', wildcard: true })
            )
        )
        expect(failure).toBeInstanceOf(CertificateIssuanceRefused)
        expect((failure as CertificateIssuanceRefused).code).toBe(
            'acme_rate_limited'
        )
    })

    it('lists attempts through the repository', async () => {
        const h = setup()
        await Effect.runPromise(
            h.service.issue({ domain: 'example.com', wildcard: true })
        )
        const result = await Effect.runPromise(
            h.service.listAttempts({ host: ' Example.COM ' })
        )
        expect(result.attempts).toHaveLength(1)
        expect(h.repository.list).toHaveBeenCalledWith({
            host: 'example.com',
            limit: undefined,
        })
    })
})
