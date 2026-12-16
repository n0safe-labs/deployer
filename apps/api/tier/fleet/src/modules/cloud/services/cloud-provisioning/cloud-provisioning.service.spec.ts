/* eslint-disable turbo/no-undeclared-env-vars -- the spec exercises the documented CLOUD_NODE_* block */

import { Cause, Effect, Exit } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    CloudAccountRow,
    CloudServerRow,
} from '@deployer/schema/global/fleet/cloud'

import {
    FleetConflict,
    FleetInvalid,
    FleetUpstreamFailed,
} from '@/core/fleet.errors'
import { RegionLabelService } from '@/modules/cluster/services/region-label/region-label.service'

import { CloudJoinPort, type CloudJoinShape } from '../../cloud.ports'
import { CloudProviderApis } from '../../providers/cloud-provider-apis.service'
import { CloudProviderError } from '../../providers/cloud-provider.error'
import {
    CloudAccountsStore,
    type CloudAccountsStoreShape,
} from '../../repositories/cloud-accounts.repository'
import {
    CloudServersStore,
    type CloudServersStoreShape,
} from '../../repositories/cloud-servers.repository'

import { CloudProvisioningService } from './cloud-provisioning.service'

import type { CloudProviderApi } from '../../providers/cloud-provider.types'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const SERVER_ID = '22222222-2222-4222-8222-222222222222'
const now = new Date('2026-12-05T10:00:00.000Z')

const ENV = {
    CLOUD_NODE_CONTROL_PLANE_ADDRESS: '203.0.113.10:2377',
    CLOUD_NODE_AGENT_IMAGE: 'ghcr.io/acme/node-agent:1.2.3',
    CLOUD_NODE_MESH_SEEDS: 'wss://mesh.example.com:3106/mesh/ws',
} as const

function accountRow(overrides: Partial<CloudAccountRow> = {}): CloudAccountRow {
    return {
        id: ACCOUNT_ID,
        provider: 'hetzner',
        label: 'main',
        apiToken: 'tok-account-secret',
        isActive: true,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function serverRow(overrides: Partial<CloudServerRow> = {}): CloudServerRow {
    return {
        id: SERVER_ID,
        accountId: ACCOUNT_ID,
        provider: 'hetzner',
        providerServerId: '42',
        name: 'node-1',
        region: 'fsn1',
        size: 'cx22',
        image: 'ubuntu-24.04',
        sshKeyIds: [],
        labels: {
            'deployer-managed': 'true',
            [`deployer-server-${SERVER_ID}`]: 'true',
            [`deployer-account-${ACCOUNT_ID}`]: 'true',
        },
        status: 'running',
        lastError: null,
        adoptionProofHash: null,
        adoptedAt: null,
        adoptedBy: null,
        ipv4: '203.0.113.5',
        ipv6: null,
        createdAt: now,
        updatedAt: now,
        destroyedAt: null,
        ...overrides,
    }
}

function setup(
    options: {
        account?: CloudAccountRow | null
        servers?: CloudServerRow[]
        api?: Partial<CloudProviderApi>
        join?: CloudJoinShape['workerJoin']
    } = {}
) {
    const accounts =
        options.account === undefined
            ? [accountRow()]
            : options.account === null
              ? []
              : [options.account]
    const servers = [...(options.servers ?? [])]
    const updates: { id: string; values: Record<string, unknown> }[] = []
    const accountStore = {
        list: vi.fn(() => Effect.succeed(accounts)),
        findById: vi.fn((id: string) =>
            Effect.succeed(accounts.find((entry) => entry.id === id) ?? null)
        ),
        findByProviderLabel: vi.fn(() => Effect.succeed(null)),
        create: vi.fn(),
        updateById: vi.fn(),
        deleteById: vi.fn(),
    }
    const serverStore = {
        list: vi.fn(() => Effect.succeed(servers)),
        listByAccount: vi.fn((accountId: string) =>
            Effect.succeed(
                servers.filter((entry) => entry.accountId === accountId)
            )
        ),
        findById: vi.fn((id: string) =>
            Effect.succeed(servers.find((entry) => entry.id === id) ?? null)
        ),
        findByProviderServerId: vi.fn(
            (provider: string, providerServerId: string) =>
                Effect.succeed(
                    servers.find(
                        (entry) =>
                            entry.provider === provider &&
                            entry.providerServerId === providerServerId
                    ) ?? null
                )
        ),
        create: vi.fn((values: Partial<CloudServerRow>) => {
            const created = serverRow({
                ...values,
                id: values.id ?? SERVER_ID,
                status: values.status ?? 'requested',
                providerServerId: values.providerServerId ?? null,
                ipv4: values.ipv4 ?? null,
                ipv6: values.ipv6 ?? null,
                lastError: values.lastError ?? null,
                adoptionProofHash: values.adoptionProofHash ?? null,
                adoptedAt: values.adoptedAt ?? null,
                adoptedBy: values.adoptedBy ?? null,
                destroyedAt: null,
            })
            servers.push(created)
            return Effect.succeed(created)
        }),
        updateById: vi.fn((id: string, values: Record<string, unknown>) => {
            updates.push({ id, values })
            const index = servers.findIndex((entry) => entry.id === id)
            if (index === -1) return Effect.succeed(null)
            const updated = { ...servers[index], ...values } as CloudServerRow
            servers[index] = updated
            return Effect.succeed(updated)
        }),
    }
    const api: CloudProviderApi = {
        validateToken: vi.fn(() => Promise.resolve()),
        listRegions: vi.fn(() => Promise.resolve([])),
        listSizes: vi.fn(() => Promise.resolve([])),
        listImages: vi.fn(() => Promise.resolve([])),
        createServer: vi.fn(() =>
            Promise.resolve({
                providerId: '42',
                name: 'node-1',
                status: 'running',
                ipv4: '203.0.113.5',
                ipv6: null,
                ownership: {},
                createdAt: now.toISOString(),
            })
        ),
        listServers: vi.fn(() => Promise.resolve([])),
        getServer: vi.fn(() =>
            Promise.resolve({
                providerId: '42',
                name: 'node-1',
                status: 'running',
                ipv4: '203.0.113.5',
                ipv6: null,
                ownership: {
                    'deployer-managed': 'true',
                    [`deployer-server-${SERVER_ID}`]: 'true',
                },
                createdAt: now.toISOString(),
            })
        ),
        deleteServer: vi.fn(() => Promise.resolve()),
        ...options.api,
    }
    const apis = { forToken: vi.fn(() => api) }
    const join: CloudJoinShape = {
        workerJoin:
            options.join ??
            (() =>
                Effect.succeed({
                    workerToken: 'SWMTKN-worker-secret',
                    managerAddresses: ['203.0.113.10:2377'],
                })),
    }
    // `reconcile` now labels nodes from their cloud servers; these specs are about
    // the provider rows, so the label pass reports an empty, successful plan.
    const regionLabels = {
        plan: vi.fn(() =>
            Effect.succeed({ patches: [], skipped: [], conflicts: [] })
        ),
        apply: vi.fn(() =>
            Effect.succeed({
                planned: { patches: [], skipped: [], conflicts: [] },
                applied: [],
                conflicts: [],
                failed: [],
            })
        ),
    }
    const service = provideTo(
        new CloudProvisioningService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    CloudAccountsStore,
                    accountStore as unknown as CloudAccountsStoreShape
                ),
                Effect.provideService(
                    CloudServersStore,
                    serverStore as unknown as CloudServersStoreShape
                ),
                Effect.provideService(
                    CloudProviderApis,
                    apis as unknown as CloudProviderApis['Service']
                ),
                Effect.provideService(CloudJoinPort, join),
                Effect.provideService(
                    RegionLabelService,
                    regionLabels as unknown as RegionLabelService['Service']
                )
            ) as Effect.Effect<unknown>
    )
    return {
        service,
        api,
        apis,
        accountStore,
        serverStore,
        servers,
        updates,
        regionLabels,
    }
}

const input = {
    accountId: ACCOUNT_ID,
    name: 'node-1',
    region: 'fsn1',
    size: 'cx22',
    image: 'ubuntu-24.04',
}

beforeEach(() => {
    Object.assign(process.env, ENV)
})

afterEach(() => {
    for (const key of Object.keys(ENV)) Reflect.deleteProperty(process.env, key)
    vi.clearAllMocks()
})

describe('CloudProvisioningService.createServer', () => {
    it('records the request, passes ownership labels and a complete cloud-init to the provider', async () => {
        const { service, api, serverStore } = setup()

        const created = await run(service.createServer(input))

        expect(serverStore.create).toHaveBeenCalledWith(
            expect.objectContaining({
                accountId: ACCOUNT_ID,
                provider: 'hetzner',
                name: 'node-1',
                region: 'fsn1',
                size: 'cx22',
                image: 'ubuntu-24.04',
                status: 'requested',
            })
        )
        const request = (api.createServer as ReturnType<typeof vi.fn>).mock
            .calls[0]?.[0] as {
            labels: Record<string, string>
            userData: string
        }
        expect(request.labels).toMatchObject({
            'deployer-managed': 'true',
            [`deployer-server-${created.id}`]: 'true',
            [`deployer-account-${ACCOUNT_ID}`]: 'true',
        })
        expect(request.userData).toContain('SWMTKN-worker-secret')
        expect(request.userData).toContain('203.0.113.10:2377')
        expect(request.userData).toContain('ghcr.io/acme/node-agent:1.2.3')
        expect(request.userData).toContain(
            'wss://mesh.example.com:3106/mesh/ws'
        )
        expect(request.userData).toContain('docker swarm join')
        expect(created).toMatchObject({
            providerServerId: '42',
            status: 'running',
            ipv4: '203.0.113.5',
        })
        expect(serverStore.updateById).toHaveBeenCalledWith(created.id, {
            providerServerId: '42',
            status: 'running',
            lastError: null,
            ipv4: '203.0.113.5',
            ipv6: null,
        })
        // The account token is used by the adapter, never copied into the server row.
        expect(JSON.stringify(created)).not.toContain('tok-account-secret')
    })

    it('refuses before any provider call when the join path is incomplete, naming each gap', async () => {
        delete process.env.CLOUD_NODE_CONTROL_PLANE_ADDRESS
        delete process.env.CLOUD_NODE_AGENT_IMAGE
        delete process.env.CLOUD_NODE_MESH_SEEDS
        const { service, api, serverStore } = setup()

        await expect(run(service.createServer(input))).rejects.toThrow(
            /CLOUD_NODE_CONTROL_PLANE_ADDRESS/
        )
        await expect(run(service.createServer(input))).rejects.toThrow(
            /CLOUD_NODE_AGENT_IMAGE/
        )
        await expect(run(service.createServer(input))).rejects.toThrow(
            /CLOUD_NODE_MESH_SEEDS/
        )
        expect(serverStore.create).not.toHaveBeenCalled()
        expect(api.createServer).not.toHaveBeenCalled()
    })

    it('refuses a blank worker token even when the environment is complete', async () => {
        const { service, api, serverStore } = setup({
            join: () =>
                Effect.succeed({
                    workerToken: '   ',
                    managerAddresses: ['203.0.113.10:2377'],
                }),
        })
        const failure = await run(service.createServer(input)).catch(
            (error: unknown) => error
        )
        expect(failure).toBeInstanceOf(FleetInvalid)
        expect((failure as Error).message).toContain('swarm manager')
        expect(serverStore.create).not.toHaveBeenCalled()
        expect(api.createServer).not.toHaveBeenCalled()
    })

    it('marks the row failed, propagates the provider error and redacts the account token', async () => {
        const { service, servers } = setup({
            api: {
                createServer: vi.fn(() =>
                    Promise.reject(
                        new CloudProviderError(
                            'invalid',
                            'token tok-account-secret is invalid',
                            422
                        )
                    )
                ),
            },
        })

        const failure = await run(service.createServer(input)).catch(
            (error: unknown) => error
        )
        expect(failure).toBeInstanceOf(FleetInvalid)
        expect((failure as Error).message).not.toContain('tok-account-secret')
        expect((failure as Error).message).toContain('[redacted]')
        expect(servers[0]).toMatchObject({ status: 'failed' })
        expect(servers[0]?.lastError).not.toContain('tok-account-secret')
        expect(servers[0]?.lastError).toContain('[redacted]')
    })

    it('keeps the token out of joinReadiness', async () => {
        const { service } = setup()
        const readiness = await run(service.joinReadiness())
        expect(readiness.ready).toBe(true)
        expect(readiness.workerTokenAvailable).toBe(true)
        expect(JSON.stringify(readiness)).not.toContain('SWMTKN-worker-secret')
    })

    it('names the manager as a gap when swarmInspect cannot answer', async () => {
        const { service } = setup({
            join: () =>
                Effect.fail(
                    new Error('permission denied: this engine is a worker')
                ),
        })
        const readiness = await run(service.joinReadiness())
        expect(readiness.ready).toBe(false)
        expect(readiness.workerTokenAvailable).toBe(false)
        expect(readiness.gaps).toEqual([
            expect.objectContaining({ key: 'swarm-worker-token' }),
        ])
    })
})

describe('CloudProvisioningService.destroyServer', () => {
    it('requires explicit confirmation before inspecting or deleting anything', async () => {
        const { service, api } = setup({ servers: [serverRow()] })

        await expect(
            run(service.destroyServer(SERVER_ID, false))
        ).rejects.toBeInstanceOf(FleetInvalid)
        expect(api.getServer).not.toHaveBeenCalled()
        expect(api.deleteServer).not.toHaveBeenCalled()
    })

    it('refuses a provider machine whose ownership label does not match the row', async () => {
        const { service, api, servers } = setup({
            servers: [serverRow()],
            api: {
                getServer: vi.fn(() =>
                    Promise.resolve({
                        providerId: '42',
                        name: 'someone-elses-machine',
                        status: 'running',
                        ipv4: null,
                        ipv6: null,
                        ownership: { 'deployer-managed': 'true' },
                        createdAt: null,
                    })
                ),
            },
        })

        await expect(
            run(service.destroyServer(SERVER_ID, true))
        ).rejects.toBeInstanceOf(FleetConflict)
        expect(api.deleteServer).not.toHaveBeenCalled()
        expect(servers[0]?.status).toBe('running')
        expect(servers[0]?.lastError).toContain('ownership label')
    })

    it('deletes an owned machine and records the destruction time', async () => {
        const { service, api, servers } = setup({ servers: [serverRow()] })

        const result = await run(service.destroyServer(SERVER_ID, true))

        expect(api.deleteServer).toHaveBeenCalledWith('42')
        expect(result).toEqual({ serverId: SERVER_ID, destroyed: true })
        expect(servers[0]?.status).toBe('destroyed')
        expect(servers[0]?.destroyedAt).toBeInstanceOf(Date)
    })

    it('treats a machine the provider already forgot as destroyed', async () => {
        const { service, api, servers } = setup({
            servers: [serverRow()],
            api: {
                getServer: vi.fn(() =>
                    Promise.reject(
                        new CloudProviderError('not_found', 'gone', 404)
                    )
                ),
            },
        })

        await run(service.destroyServer(SERVER_ID, true))
        expect(api.deleteServer).not.toHaveBeenCalled()
        expect(servers[0]?.status).toBe('destroyed')
    })

    it('records a failed delete and keeps the row live', async () => {
        const { service, servers } = setup({
            servers: [serverRow()],
            api: {
                deleteServer: vi.fn(() =>
                    Promise.reject(
                        new CloudProviderError(
                            'unavailable',
                            'delete failed',
                            503
                        )
                    )
                ),
            },
        })

        await expect(
            run(service.destroyServer(SERVER_ID, true))
        ).rejects.toBeInstanceOf(FleetUpstreamFailed)
        expect(servers[0]?.status).toBe('running')
        expect(servers[0]?.lastError).toContain('delete failed')
        expect(servers[0]?.destroyedAt).toBeNull()
    })
})

describe('CloudProvisioningService.reconcile', () => {
    it('updates only tracked, owned rows and never adopts an unowned machine', async () => {
        const tracked = serverRow({
            status: 'running',
            ipv4: '203.0.113.5',
        })
        const unownedMachine = {
            providerId: '900',
            name: 'hand-made',
            status: 'running',
            ipv4: '203.0.113.90',
            ipv6: null,
            ownership: {
                'deployer-managed': 'true',
                'deployer-server-unknown-row': 'true',
            },
            createdAt: null,
        }
        const humanMachine = {
            providerId: '901',
            name: 'human',
            status: 'running',
            ipv4: '203.0.113.91',
            ipv6: null,
            ownership: {},
            createdAt: null,
        }
        const { service, api, servers } = setup({
            servers: [tracked],
            api: {
                listServers: vi.fn(() =>
                    Promise.resolve([
                        {
                            providerId: '42',
                            name: 'node-1',
                            status: 'off',
                            ipv4: '203.0.113.6',
                            ipv6: null,
                            ownership: {
                                'deployer-managed': 'true',
                                [`deployer-server-${SERVER_ID}`]: 'true',
                            },
                            createdAt: null,
                        },
                        unownedMachine,
                        humanMachine,
                    ])
                ),
            },
        })

        const result = await run(service.reconcile())

        expect(result.checked).toBe(2)
        expect(result.updated).toBe(1)
        expect(result.unowned).toBe(1)
        expect(result.failures).toEqual([])
        expect(result.regionLabels).toEqual({
            applied: 0,
            conflicts: 0,
            failed: 0,
        })
        expect(api.createServer).not.toHaveBeenCalled()
        expect(servers).toHaveLength(1)
        expect(servers[0]).toMatchObject({
            status: 'failed',
            ipv4: '203.0.113.6',
        })
        expect(result.servers).toHaveLength(1)
    })

    it('reports a provider listing failure without failing the whole reconcile', async () => {
        const { service } = setup({
            servers: [serverRow()],
            api: {
                listServers: vi.fn(() =>
                    Promise.reject(
                        new CloudProviderError('unavailable', 'down', 503)
                    )
                ),
            },
        })

        const result = await run(service.reconcile())
        expect(result.failures).toHaveLength(1)
        expect(result.failures[0]?.accountLabel).toBe('main')
        expect(result.checked).toBe(0)
    })
})

describe('CloudProvisioningService.adoptServer', () => {
    const proof = 'adopt-proof-2026'
    const remote = {
        providerId: '77',
        name: 'unowned-1',
        status: 'running',
        ipv4: '203.0.113.77',
        ipv6: null,
        ownership: { 'deployer-adopt-proof': proof },
        region: 'fsn1',
        size: 'cx22',
        image: 'ubuntu-24.04',
        createdAt: null,
    }

    it('adopts an unowned provider server when the proof matches and persists the proof hash', async () => {
        const { service, servers, api } = setup({
            api: { getServer: vi.fn(() => Promise.resolve(remote)) },
        })

        const adopted = await run(
            service.adoptServer({
                accountId: ACCOUNT_ID,
                providerServerId: '77',
                proof,
            })
        )

        expect(api.getServer).toHaveBeenCalledWith('77')
        expect(servers).toHaveLength(1)
        expect(servers[0]).toMatchObject({
            accountId: ACCOUNT_ID,
            provider: 'hetzner',
            providerServerId: '77',
            name: 'unowned-1',
            status: 'running',
            ipv4: '203.0.113.77',
        })
        expect(servers[0]?.adoptionProofHash).toMatch(/^[0-9a-f]{64}$/)
        expect(servers[0]?.adoptionProofHash).not.toContain(proof)
        expect(servers[0]?.adoptedAt).toBeInstanceOf(Date)
        expect(adopted).toMatchObject({
            providerServerId: '77',
            adoptedAt: expect.any(String),
        })
    })

    it('refuses adoption without a matching ownership proof and writes no row', async () => {
        const { service, servers } = setup({
            api: {
                getServer: vi.fn(() =>
                    Promise.resolve({
                        ...remote,
                        ownership: { 'deployer-adopt-proof': 'someone-else' },
                    })
                ),
            },
        })

        const failure = await run(
            service.adoptServer({
                accountId: ACCOUNT_ID,
                providerServerId: '77',
                proof,
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(FleetConflict)
        expect((failure as Error).message).toContain('ownership proof')
        expect((failure as Error).message).toContain('deployer-adopt-proof')
        expect((failure as Error).message).toContain('manually')
        expect(servers).toHaveLength(0)
    })

    it('refuses adoption when the provider server is missing from that account', async () => {
        const { service, servers } = setup({
            api: {
                getServer: vi.fn(() =>
                    Promise.reject(
                        new CloudProviderError('not_found', 'gone', 404)
                    )
                ),
            },
        })

        await expect(
            run(
                service.adoptServer({
                    accountId: ACCOUNT_ID,
                    providerServerId: 'missing',
                    proof,
                })
            )
        ).rejects.toThrow(/No hetzner server/)
        expect(servers).toHaveLength(0)
    })

    it('refuses adopting a provider server already claimed by another local row', async () => {
        const existing = serverRow({ providerServerId: '77' })
        const { service, api } = setup({
            servers: [existing],
            api: { getServer: vi.fn(() => Promise.resolve(remote)) },
        })

        await expect(
            run(
                service.adoptServer({
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof,
                })
            )
        ).rejects.toBeInstanceOf(FleetConflict)
        expect(api.getServer).not.toHaveBeenCalled()
    })

    it('refuses adoption for a disabled account before calling the provider', async () => {
        const { service, api } = setup({
            account: accountRow({ isActive: false }),
            api: { getServer: vi.fn(() => Promise.resolve(remote)) },
        })

        await expect(
            run(
                service.adoptServer({
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof,
                })
            )
        ).rejects.toBeInstanceOf(FleetInvalid)
        expect(api.getServer).not.toHaveBeenCalled()
    })

    it('reconcile and destroy trust an adopted row only while the stored proof still matches', async () => {
        const adopted = serverRow({
            providerServerId: '77',
            status: 'running',
            ipv4: '203.0.113.77',
            adoptionProofHash: (
                await import('../../providers/cloud-ownership')
            ).adoptionProofHash(proof),
            adoptedAt: now,
            adoptedBy: 'operator-1',
        })
        const { service, servers, api } = setup({
            servers: [adopted],
            api: {
                listServers: vi.fn(() => Promise.resolve([remote])),
                getServer: vi.fn(() => Promise.resolve(remote)),
            },
        })

        const reconciled = await run(service.reconcile())
        expect(reconciled.checked).toBe(1)
        expect(reconciled.unowned).toBe(0)
        expect(reconciled.failures).toEqual([])

        await run(service.destroyServer(adopted.id, true))
        expect(api.deleteServer).toHaveBeenCalledWith('77')
        expect(servers[0]?.status).toBe('destroyed')
    })

    it('destroy refuses an adopted row whose provider proof was removed', async () => {
        const adopted = serverRow({
            providerServerId: '77',
            status: 'running',
            adoptionProofHash: (
                await import('../../providers/cloud-ownership')
            ).adoptionProofHash(proof),
            adoptedAt: now,
            adoptedBy: 'operator-1',
        })
        const { service, api } = setup({
            servers: [adopted],
            api: {
                listServers: vi.fn(() => Promise.resolve([])),
                getServer: vi.fn(() =>
                    Promise.resolve({ ...remote, ownership: {} })
                ),
            },
        })
        await expect(
            run(service.destroyServer(adopted.id, true))
        ).rejects.toBeInstanceOf(FleetConflict)
        expect(api.deleteServer).not.toHaveBeenCalled()
    })
})
