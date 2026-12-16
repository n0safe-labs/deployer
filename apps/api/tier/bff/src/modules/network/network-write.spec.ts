import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    cloudflareProviderContract,
    dnsProviderAppContract,
    reachabilityContract,
} from '@deployer/fleet-contracts'
import { dockerContract } from '@deployer/runtime-contracts'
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
    runtime?: object
}

function writeService(clients: FakeClients) {
    const effectFor = vi.fn((_service: string, contract: object): unknown => {
        if (contract === reachabilityContract) return clients.reachability
        if (contract === dnsProviderAppContract) return clients.dns
        if (contract === cloudflareProviderContract) return clients.cloudflare
        if (contract === dockerContract) return clients.runtime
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

describe('NetworkWriteService DNS credentials (multi-provider)', () => {
    it('passes Route 53 credentials through on create without inventing an API token', async () => {
        const create = vi.fn(() =>
            Effect.succeed(
                providerRow({
                    id: 'r53',
                    name: 'aws',
                    providerType: 'route53',
                })
            )
        )
        const service = writeService({ dns: { create } })

        const answer = await Effect.runPromise(
            service.createDnsProvider({
                name: 'aws',
                providerType: 'route53',
                accessKeyId: 'AKIA1234',
                secretAccessKey: 'secret-key',
                sessionToken: 'session',
                region: 'eu-west-1',
                endpoint: 'https://route53.example.test',
                hostedZoneId: 'Z123',
            })
        )

        expect(create).toHaveBeenCalledWith({
            name: 'aws',
            providerType: 'route53',
            accessKeyId: 'AKIA1234',
            secretAccessKey: 'secret-key',
            sessionToken: 'session',
            region: 'eu-west-1',
            endpoint: 'https://route53.example.test',
            hostedZoneId: 'Z123',
        })
        expect(answer.providerType).toBe('route53')
    })

    it('passes Route 53 replacement credentials through and propagates the fleet typed refusal', async () => {
        const replaceToken = vi.fn(() =>
            Effect.succeed(providerRow({ id: 'r53', providerType: 'route53' }))
        )
        const service = writeService({ dns: { replaceToken } })
        await Effect.runPromise(
            service.replaceDnsToken({
                id: 'r53',
                accessKeyId: 'NEW',
                secretAccessKey: 'new-secret',
            })
        )
        expect(replaceToken).toHaveBeenCalledWith({
            params: { id: 'r53' },
            body: { accessKeyId: 'NEW', secretAccessKey: 'new-secret' },
        })

        const refused = writeService({
            dns: {
                replaceToken: vi.fn(() =>
                    Effect.fail({
                        _tag: 'FleetInvalid',
                        kind: 'validation',
                        reason: 'Route 53 rejected the credentials',
                    })
                ),
            },
        })
        await expect(
            Effect.runPromise(
                refused.replaceDnsToken({ id: 'r53', apiToken: 'bad' })
            )
        ).rejects.toMatchObject({ _tag: 'FleetInvalid' })
    })
})

describe('NetworkWriteService docker networks', () => {
    it('forwards create/remove/connect/disconnect to the runtime and unwraps the created body', async () => {
        const create = vi.fn(() =>
            Effect.succeed({
                status: 201,
                body: { id: 'net-1', name: 'app-net', driver: 'bridge' },
            })
        )
        const remove = vi.fn(() => Effect.void)
        const connect = vi.fn(() => Effect.void)
        const disconnect = vi.fn(() => Effect.void)
        const service = writeService({
            runtime: { networks: { create, remove, connect, disconnect } },
        })

        await expect(
            Effect.runPromise(
                service.createDockerNetwork({
                    name: 'app-net',
                    driver: 'bridge',
                    subnet: '172.30.0.0/24',
                })
            )
        ).resolves.toEqual({
            id: 'net-1',
            name: 'app-net',
            driver: 'bridge',
        })
        expect(create).toHaveBeenCalledWith({
            name: 'app-net',
            driver: 'bridge',
            subnet: '172.30.0.0/24',
        })

        await Effect.runPromise(
            service.removeDockerNetwork({ networkIdOrName: 'app-net' })
        )
        await Effect.runPromise(
            service.connectDockerNetwork({
                networkIdOrName: 'app-net',
                containerId: 'c1',
                aliases: ['api'],
            })
        )
        await Effect.runPromise(
            service.disconnectDockerNetwork({
                networkIdOrName: 'app-net',
                containerId: 'c1',
                force: true,
            })
        )
        expect(remove).toHaveBeenCalledWith({ networkIdOrName: 'app-net' })
        expect(connect).toHaveBeenCalledWith({
            networkIdOrName: 'app-net',
            containerId: 'c1',
            aliases: ['api'],
        })
        expect(disconnect).toHaveBeenCalledWith({
            networkIdOrName: 'app-net',
            containerId: 'c1',
            force: true,
        })
    })

    it('propagates the runtime typed conflict (network in use)', async () => {
        const service = writeService({
            runtime: {
                networks: {
                    remove: vi.fn(() =>
                        Effect.fail({
                            _tag: 'DockerConflict',
                            kind: 'conflict',
                            reason: 'network has active endpoints',
                        })
                    ),
                },
            },
        })
        await expect(
            Effect.runPromise(
                service.removeDockerNetwork({ networkIdOrName: 'app-net' })
            )
        ).rejects.toMatchObject({
            _tag: 'DockerConflict',
            reason: 'network has active endpoints',
        })
    })
})
