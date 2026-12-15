import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    cloudflareProviderContract,
    dnsProviderAppContract,
    reachabilityContract,
} from '@deployer/fleet-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { NetworkClientsPort } from './network.clients.port'
import { NetworkReadService } from './services/network-read.service'
import { NetworkWriteService } from './services/network-write.service'

/** The collaborators a write method reaches, keyed by the contract it asks the registry for. */
type FakeClients = {
    reachability?: object
    dns?: object
    cloudflare?: object
}

function writeService(clients: FakeClients) {
    const effectFor = vi.fn((_service: string, contract: object): unknown => {
        if (contract === reachabilityContract) return clients.reachability
        if (contract === dnsProviderAppContract) return clients.dns
        if (contract === cloudflareProviderContract) return clients.cloudflare
        throw new Error('Unexpected contract in the network write spec')
    })
    return provideTo(new NetworkWriteService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(NetworkClientsPort, { effectFor } as never),
            // `setReachabilityConfig` yields the read service; the methods under test do not.
            Effect.provideService(NetworkReadService, {} as never),
            Effect.provideService(DatabasePort, {} as never),
            Effect.provideService(PlatformAuditService, {
                recordQuietly: vi.fn(() => Effect.void),
            } as never),
            Effect.provideService(PlatformAuditRepository, {} as never)
        )
    )
}

const certificate = (id: string, lastCheckedAt: string) => ({
    id,
    projectDomainId: `domain-${id}`,
    host: `${id}.example.com`,
    status: 'valid' as const,
    issuer: 'Test CA',
    subject: `CN=${id}.example.com`,
    notBefore: '2025-12-01T00:00:00.000Z',
    notAfter: '2026-03-01T00:00:00.000Z',
    lastError: null,
    lastCheckedAt,
})

const providerRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'edge-account',
    name: 'Edge account',
    providerType: 'cloudflare',
    isActive: true,
    features: { dnsManagement: true, tunnelManagement: true },
    state: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

/** The slice of an ingress state the provider guard reads. */
function ingressWith(
    resources: { kind: string; id: string; accountId: string | null }[]
) {
    return {
        edge: {
            active:
                resources.length === 0
                    ? null
                    : {
                          providerId: 'cloudflare',
                          provider: null,
                          serving: true,
                          status: {
                              provisioned: true,
                              health: 'healthy',
                              detail: null,
                              facts: [],
                              resources,
                          },
                      },
        },
    }
}

describe('NetworkWriteService.refreshCertificates', () => {
    it('answers the refreshed inventory when the probe advanced a row', async () => {
        const listCertificates = vi.fn(() =>
            Effect.succeed({
                certificates: [certificate('app', '2026-01-01T00:00:00.000Z')],
            })
        )
        const refreshCertificates = vi.fn(() =>
            Effect.succeed({
                certificates: [certificate('app', '2026-01-01T00:05:00.000Z')],
            })
        )
        const service = writeService({
            reachability: { listCertificates, refreshCertificates },
        })
        const startedAt = Date.now()

        const answer = await Effect.runPromise(service.refreshCertificates())

        expect(answer.certificates).toHaveLength(1)
        expect(answer.certificates[0]?.lastCheckedAt).toBe(
            '2026-01-01T00:05:00.000Z'
        )
        expect(answer.notChecked).toEqual([])
        // `generatedAt` is this BFF read's clock, not the fleet's probe time.
        expect(Date.parse(answer.generatedAt)).toBeGreaterThanOrEqual(
            startedAt - 1_000
        )
        expect(listCertificates).toHaveBeenCalledTimes(1)
        expect(refreshCertificates).toHaveBeenCalledTimes(1)
    })

    it('fails when the inventory was not empty and no row advanced', async () => {
        const unchanged = {
            certificates: [certificate('app', '2026-01-01T00:00:00.000Z')],
        }
        const service = writeService({
            reachability: {
                listCertificates: vi.fn(() => Effect.succeed(unchanged)),
                refreshCertificates: vi.fn(() => Effect.succeed(unchanged)),
            },
        })

        await expect(
            Effect.runPromise(service.refreshCertificates())
        ).rejects.toMatchObject({
            _tag: 'NetworkCertificateProbeError',
            kind: 'bad_gateway',
        })
    })

    it('succeeds on an empty inventory: there was nothing to probe', async () => {
        const service = writeService({
            reachability: {
                listCertificates: vi.fn(() =>
                    Effect.succeed({ certificates: [] })
                ),
                refreshCertificates: vi.fn(() =>
                    Effect.succeed({ certificates: [] })
                ),
            },
        })

        const answer = await Effect.runPromise(service.refreshCertificates())
        expect(answer.certificates).toEqual([])
        expect(answer.notChecked).toEqual([])
        expect(answer.denied).toEqual([])
    })
})

describe('NetworkWriteService.updateDnsProvider edge guard', () => {
    it('refuses to disable the account that carries the public edge', async () => {
        const update = vi.fn()
        const service = writeService({
            reachability: {
                getIngress: vi.fn(() =>
                    Effect.succeed(
                        ingressWith([
                            {
                                kind: 'tunnel',
                                id: 'tunnel-1',
                                accountId: 'edge-account',
                            },
                        ])
                    )
                ),
            },
            dns: { update },
        })

        await expect(
            Effect.runPromise(
                service.updateDnsProvider({
                    id: 'edge-account',
                    isActive: false,
                })
            )
        ).rejects.toMatchObject({
            _tag: 'NetworkProviderEdgeInUseError',
            kind: 'conflict',
        })
        expect(update).not.toHaveBeenCalled()
    })

    it('disables another account even when a stack-owned tunnel has no account', async () => {
        const update = vi.fn(() =>
            Effect.succeed(providerRow({ id: 'other', isActive: false }))
        )
        const service = writeService({
            reachability: {
                getIngress: vi.fn(() =>
                    Effect.succeed(
                        ingressWith([
                            {
                                kind: 'tunnel',
                                id: 'stack-tunnel',
                                accountId: null,
                            },
                            {
                                kind: 'tunnel',
                                id: 'tunnel-1',
                                accountId: 'edge-account',
                            },
                        ])
                    )
                ),
            },
            dns: { update },
        })

        const answer = await Effect.runPromise(
            service.updateDnsProvider({ id: 'other', isActive: false })
        )
        expect(answer.isActive).toBe(false)
        expect(update).toHaveBeenCalledTimes(1)
    })

    it('enables the edge account without consulting the lanes', async () => {
        const getIngress = vi.fn()
        const update = vi.fn(() =>
            Effect.succeed(providerRow({ isActive: true }))
        )
        const service = writeService({
            reachability: { getIngress },
            dns: { update },
        })

        const answer = await Effect.runPromise(
            service.updateDnsProvider({ id: 'edge-account', isActive: true })
        )
        expect(answer.isActive).toBe(true)
        expect(getIngress).not.toHaveBeenCalled()
        expect(update).toHaveBeenCalledTimes(1)
    })

    it('fails closed when the lanes cannot be read during a disable', async () => {
        const update = vi.fn()
        const service = writeService({
            reachability: {
                getIngress: vi.fn(() =>
                    Effect.fail(new Error('the fleet timed out'))
                ),
            },
            dns: { update },
        })

        await expect(
            Effect.runPromise(
                service.updateDnsProvider({
                    id: 'edge-account',
                    isActive: false,
                })
            )
        ).rejects.toMatchObject({
            _tag: 'NetworkProviderEdgeUnverifiedError',
            kind: 'dependency_missing',
        })
        expect(update).not.toHaveBeenCalled()
    })
})
