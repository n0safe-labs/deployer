import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TlsLaneConfigService } from '@deployer/shared/core/modules/platform-ingress/services/tls-lane-config/tls-lane-config.service'
import { TlsSettingsService } from '@deployer/shared/core/modules/platform-ingress/services/tls-policy/tls-settings.service'

import { DnsProviderRegistryService } from '@/shared/dns/dns-provider-registry.service'

import {
    isUsableAcmeEmail,
    normalizeDomainInput,
    runCertificateReachabilityCheck,
    type CertificateReachabilityChecklist,
    type CertificateReachabilityCheckInput,
} from './certificate-reachability-checklist'

const NOW = new Date('2026-12-15T10:00:00.000Z')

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

function defaultSettings(overrides: Record<string, unknown> = {}) {
    return {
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
            challenge: 'dns-01',
            dnsProviderId: 'cf1',
            autoRenewEnabled: true,
            renewBeforeDays: 30,
            ...overrides,
        },
        rowVersion: 1,
        updatedAt: NOW.toISOString(),
        updatedBy: null,
        acmeAccountUrl: null,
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

type RegistryOverrides = {
    readonly listProviderTypes?: () => Effect.Effect<string[]>
    readonly listAccounts?: () => Effect.Effect<
        { providerId: string; providerType: string }[]
    >
    readonly findZoneForHostname?: () => Effect.Effect<{
        zoneId: string
        zoneName: string
    } | null>
    readonly createRecord?: (
        account: unknown,
        input: unknown
    ) => Effect.Effect<RecordValue>
    readonly deleteRecord?: (
        account: unknown,
        zoneId: string,
        recordId: string
    ) => Effect.Effect<void, unknown>
}

async function runCheck(
    options: {
        readonly input?: Partial<CertificateReachabilityCheckInput>
        readonly settings?: unknown
        readonly settingsError?: boolean
        readonly status?: {
            writable: boolean
            basePath: string | null
            detail: string | null
        }
        readonly fetch?: typeof fetch
        readonly registry?: RegistryOverrides
    } = {}
): Promise<{
    readonly checklist: CertificateReachabilityChecklist
    readonly createRecord: ReturnType<typeof vi.fn>
    readonly deleteRecord: ReturnType<typeof vi.fn>
    readonly status: ReturnType<typeof vi.fn>
}> {
    const createRecordCall = vi.fn()
    const deleteRecordCall = vi.fn()
    const statusCall = vi.fn(() =>
        Effect.succeed(
            options.status ?? {
                writable: true,
                basePath: '/etc/traefik/tls',
                detail: null,
            }
        )
    )
    const settingsService = {
        read: options.settingsError
            ? () => Effect.fail(new Error('db down'))
            : () =>
                  Effect.succeed(
                      (options.settings ?? defaultSettings()) as never
                  ),
    }
    const laneService = { status: statusCall }
    const createRecord =
        options.registry?.createRecord ??
        ((account: unknown, input: unknown) => {
            createRecordCall(account, input)
            return Effect.succeed({
                id: 'rec-1',
                zoneId: 'z1',
                name: '_acme-challenge.example.com',
                type: 'TXT',
                content: 'probe',
                ttl: 120,
                proxied: false,
            })
        })
    const deleteRecord =
        options.registry?.deleteRecord ??
        ((account: unknown, zoneId: string, recordId: string) => {
            deleteRecordCall(account, zoneId, recordId)
            return Effect.void
        })
    const registry = {
        listProviderTypes:
            options.registry?.listProviderTypes ??
            (() => Effect.succeed(['cloudflare'])),
        listAccounts:
            options.registry?.listAccounts ??
            (() =>
                Effect.succeed([
                    { providerId: 'cf1', providerType: 'cloudflare' },
                ])),
        findZoneForHostname:
            options.registry?.findZoneForHostname ??
            (() =>
                Effect.succeed({
                    zoneId: 'z1',
                    zoneName: 'example.com',
                })),
        createRecord,
        deleteRecord,
    }
    const effect = runCertificateReachabilityCheck({
        domain: 'example.com',
        probeChallenge: true,
        fetch: options.fetch ?? (directoryFetch() as unknown as typeof fetch),
        now: () => NOW,
        ...options.input,
    }).pipe(
        Effect.provideService(TlsSettingsService, settingsService as never),
        Effect.provideService(TlsLaneConfigService, laneService as never),
        Effect.provideService(DnsProviderRegistryService, registry as never)
    ) as unknown as Effect.Effect<CertificateReachabilityChecklist>
    const checklist = await Effect.runPromise(effect)
    return {
        checklist,
        createRecord: createRecordCall,
        deleteRecord: deleteRecordCall,
        status: statusCall,
    }
}

describe('certificate reachability checklist', () => {
    it('normalizes domains and derives the wildcard flag', () => {
        expect(normalizeDomainInput({ domain: 'Example.COM.' })).toEqual({
            host: 'example.com',
            wildcard: false,
        })
        expect(normalizeDomainInput({ domain: '*.Example.com' })).toEqual({
            host: 'example.com',
            wildcard: true,
        })
        expect(
            normalizeDomainInput({ domain: 'example.com', wildcard: true })
        ).toEqual({ host: 'example.com', wildcard: true })
        expect(normalizeDomainInput({ domain: '*.*.example.com' })).toBeNull()
        expect(normalizeDomainInput({ domain: 'localhost' })).toBeNull()
        expect(normalizeDomainInput({ domain: 'bad domain.com' })).toBeNull()
    })

    it('rejects empty, malformed and example.com ACME contacts', () => {
        expect(isUsableAcmeEmail('ops@sebille.net')).toBe(true)
        expect(isUsableAcmeEmail('admin@example.com')).toBe(false)
        expect(isUsableAcmeEmail('not-an-email')).toBe(false)
        expect(isUsableAcmeEmail('')).toBe(false)
    })

    it('reports all five checks ok and probes the DNS provider write/delete path', async () => {
        const { checklist, createRecord, deleteRecord } = await runCheck()
        expect(checklist).toMatchObject({
            host: 'example.com',
            wildcard: false,
            checkedAt: NOW.toISOString(),
            ready: true,
        })
        expect(checklist.checks.map((check) => check.key)).toEqual([
            'accountEmail',
            'ca',
            'dnsProvider',
            'challenge',
            'traefik',
        ])
        expect(checklist.checks.every((check) => check.status === 'ok')).toBe(
            true
        )
        expect(createRecord).toHaveBeenCalledTimes(1)
        expect(createRecord.mock.calls[0]).toBeDefined()
        expect((createRecord.mock.calls[0] as unknown[])[1]).toMatchObject({
            name: '_acme-challenge.example.com',
            type: 'TXT',
        })
        expect(deleteRecord).toHaveBeenCalledTimes(1)
    })

    it('fails wildcard issuance when the selected challenge is http-01', async () => {
        const { checklist, createRecord } = await runCheck({
            input: { domain: '*.example.com', wildcard: true },
            settings: defaultSettings({ challenge: 'http-01' }),
        })
        expect(checklist.ready).toBe(false)
        expect(checklist.wildcard).toBe(true)
        expect(
            checklist.checks.find((check) => check.key === 'challenge')
        ).toMatchObject({
            status: 'failed',
            dependency: 'ACME challenge (dns-01)',
        })
        expect(
            checklist.checks.find((check) => check.key === 'dnsProvider')
        ).toMatchObject({ status: 'notChecked' })
        expect(createRecord).not.toHaveBeenCalled()
    })

    it('refuses non-wildcard HTTP-01 issuance naming the missing Traefik HTTP-01 solver', async () => {
        const { checklist, createRecord } = await runCheck({
            input: { domain: 'example.com', wildcard: false },
            settings: defaultSettings({ challenge: 'http-01' }),
        })
        expect(checklist.ready).toBe(false)
        const challenge = checklist.checks.find(
            (check) => check.key === 'challenge'
        )
        expect(challenge).toMatchObject({
            status: 'failed',
            dependency: 'traefik-http-01-solver',
        })
        expect(challenge?.detail).toContain('manual')
        expect(challenge?.detail).toContain('dns-01')
        expect(
            checklist.checks.find((check) => check.key === 'dnsProvider')
        ).toMatchObject({ status: 'notChecked' })
        expect(createRecord).not.toHaveBeenCalled()
    })

    it('fails when no DNS provider account is configured for DNS-01', async () => {
        const { checklist, createRecord } = await runCheck({
            settings: defaultSettings({ dnsProviderId: null }),
        })
        expect(checklist.ready).toBe(false)
        expect(
            checklist.checks.find((check) => check.key === 'dnsProvider')
        ).toMatchObject({
            status: 'failed',
            dependency: 'DNS provider account',
        })
        expect(createRecord).not.toHaveBeenCalled()
    })

    it('fails when the probe TXT record cannot be removed', async () => {
        const { checklist } = await runCheck({
            registry: {
                deleteRecord: () => Effect.fail(new Error('delete denied')),
            },
        })
        expect(checklist.ready).toBe(false)
        const dns = checklist.checks.find(
            (check) => check.key === 'dnsProvider'
        )
        expect(dns?.status).toBe('failed')
        expect(dns?.detail).toContain('could not be removed')
    })

    it('fails the traefik check when the certificate volume is not writable', async () => {
        const { checklist } = await runCheck({
            status: {
                writable: false,
                basePath: null,
                detail: 'TRAEFIK_CONFIG_BASE_PATH is not set',
            },
        })
        expect(checklist.ready).toBe(false)
        const traefik = checklist.checks.find(
            (check) => check.key === 'traefik'
        )
        expect(traefik).toMatchObject({ status: 'failed' })
        expect(traefik?.dependency).toContain('TRAEFIK_CONFIG_BASE_PATH')
    })

    it('reports every check notChecked when TLS settings cannot be read', async () => {
        const { checklist, status } = await runCheck({
            settingsError: true,
        })
        expect(checklist.ready).toBe(false)
        expect(
            checklist.checks.every(
                (check) =>
                    check.status === 'notChecked' &&
                    check.detail === 'TLS settings could not be read'
            )
        ).toBe(true)
        expect(status).not.toHaveBeenCalled()
    })

    it('fails the CA check when the directory probe fails', async () => {
        const failingFetch = vi.fn(() =>
            Promise.reject(new Error('network unreachable'))
        )
        const { checklist } = await runCheck({
            fetch: failingFetch as unknown as typeof fetch,
        })
        expect(checklist.ready).toBe(false)
        const ca = checklist.checks.find((check) => check.key === 'ca')
        expect(ca?.status).toBe('failed')
        expect(ca?.detail).toContain('network unreachable')
    })

    it('reports invalid domains without failing the effect', async () => {
        const { checklist } = await runCheck({
            input: { domain: 'not a domain' },
        })
        expect(checklist.ready).toBe(false)
        expect(checklist.checks).toHaveLength(5)
        expect(
            checklist.checks.every((check) => check.status === 'notChecked')
        ).toBe(true)
    })
})
