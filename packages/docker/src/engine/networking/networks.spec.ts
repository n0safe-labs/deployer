import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { makeNetworks } from './networks'

import type { SwarmServicesShape } from '../swarm/swarm-services'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

describe('DockerNetworks.recreateOverlay (poisoned VXLAN repair)', () => {
    const VNI = 'com.docker.network.driver.overlay.vxlanid_list'
    const request = {
        name: 'deployer-platform-overlay',
        driver: 'overlay',
        attachable: true,
        ingress: false,
        enableIpv6: false,
        labels: {},
    } as never

    function build() {
        const calls: string[] = []
        let exists = true
        const network = {
            inspect: vi.fn(() => {
                if (!exists)
                    return Promise.reject(
                        Object.assign(new Error('not found'), {
                            statusCode: 404,
                        })
                    )
                return Promise.resolve({
                    Id: 'net-id',
                    Driver: 'overlay',
                    Options: { [VNI]: '4097' },
                })
            }),
            disconnect: vi.fn(() => {
                calls.push('disconnect')
                return Promise.resolve()
            }),
            remove: vi.fn(() => {
                calls.push('remove')
                exists = false
                return Promise.resolve()
            }),
        }
        const createNetwork = vi.fn(() => {
            calls.push('create')
            exists = true
            return Promise.resolve({})
        })
        const client = {
            getNetwork: () => network,
            createNetwork,
            listNetworks: vi.fn(() =>
                Promise.resolve([
                    { Options: { [VNI]: '4096' } },
                    { Options: { [VNI]: '4099' } },
                ])
            ),
        }
        const services = {
            list: () =>
                Effect.succeed([
                    {
                        Spec: {
                            Name: 'svc-bff',
                            TaskTemplate: { Networks: [{ Target: 'net-id' }] },
                        },
                    },
                    {
                        Spec: {
                            Name: 'unrelated',
                            TaskTemplate: { Networks: [{ Target: 'other' }] },
                        },
                    },
                ]),
            remove: (name: string) =>
                Effect.sync(() => {
                    calls.push(`rm:${name}`)
                }),
        } as unknown as SwarmServicesShape
        return {
            networks: makeNetworks(client as never, services),
            createNetwork,
            calls,
        }
    }

    it('removes attached services, drops the network and recreates it on an unused, different VNI', async () => {
        const { networks, createNetwork, calls } = build()

        const result = await run(
            networks.recreateOverlay(request, { detachContainerIds: ['me'] })
        )

        expect(result.removedServices).toEqual(['svc-bff'])
        expect(calls).toEqual(['rm:svc-bff', 'disconnect', 'remove', 'create'])
        // 4097 is poisoned, 4096 and 4099 are taken by other networks → 4098.
        expect(result.vxlanId).toBe(4098)
        expect(createNetwork).toHaveBeenCalledWith(
            expect.objectContaining({ Options: { [VNI]: '4098' } })
        )
    })

    it('never reuses a VNI the caller already saw poisoned', async () => {
        const { networks } = build()

        const result = await run(
            networks.recreateOverlay(request, { avoidVxlanIds: [4098] })
        )

        expect(result.vxlanId).toBe(4100)
        expect(result.avoidedVxlanIds).toEqual(
            expect.arrayContaining([4097, 4098])
        )
    })
})

describe('DockerNetworks workload boundary', () => {
    function build() {
        const createNetwork = vi.fn(() => Promise.resolve({}))
        let existing: { Driver: string } | null = null
        const network = {
            inspect: vi.fn(() =>
                existing === null
                    ? Promise.reject(
                          Object.assign(new Error('not found'), {
                              statusCode: 404,
                          })
                      )
                    : Promise.resolve(existing)
            ),
        }
        const client = {
            getNetwork: () => network,
            createNetwork,
            listNetworks: vi.fn(() => Promise.resolve([])),
        }
        const services = {
            list: () => Effect.succeed([]),
            remove: () => Effect.void,
        } as unknown as SwarmServicesShape
        return {
            networks: makeNetworks(client as never, services),
            createNetwork,
            setExisting: (driver: string) => {
                existing = { Driver: driver }
            },
        }
    }

    it('creates an internal overlay for egress=none', async () => {
        const { networks, createNetwork } = build()
        await run(
            networks.ensureOverlay({
                name: 'deployer-project-1',
                driver: 'overlay',
                attachable: true,
                ingress: false,
                labels: {},
                enableIpv6: false,
                internal: true,
                subnet: '10.20.0.0/16',
            })
        )
        expect(createNetwork).toHaveBeenCalledWith(
            expect.objectContaining({
                Internal: true,
                IPAM: {
                    Driver: 'default',
                    Config: [{ Subnet: '10.20.0.0/16' }],
                },
            })
        )
    })

    it('creates a bridge boundary with the requested name/options', async () => {
        const { networks, createNetwork } = build()
        await run(
            networks.ensureBridge({
                name: 'deployer-egress-svc',
                labels: { 'deployer.managed': 'true' },
                internal: false,
                options: {
                    'com.docker.network.bridge.name': 'dkre-abc',
                },
                subnet: '10.30.0.0/24',
            })
        )
        expect(createNetwork).toHaveBeenCalledWith(
            expect.objectContaining({
                Driver: 'bridge',
                Options: {
                    'com.docker.network.bridge.name': 'dkre-abc',
                },
                IPAM: {
                    Driver: 'default',
                    Config: [{ Subnet: '10.30.0.0/24' }],
                },
            })
        )
    })

    it('reuses an existing bridge but refuses another driver', async () => {
        const { networks, createNetwork, setExisting } = build()
        setExisting('bridge')
        await run(networks.ensureBridge({ name: 'deployer-egress-svc' }))
        expect(createNetwork).not.toHaveBeenCalled()

        setExisting('overlay')
        await expect(
            run(networks.ensureBridge({ name: 'deployer-egress-svc' }))
        ).rejects.toMatchObject({ _tag: 'DockerConflict' })
    })
})
