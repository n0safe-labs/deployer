import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    DockerConflict,
    DockerHost,
    DockerInvalid,
    DockerNotFound,
    DockerUnavailable,
    type DockerHostShape,
} from '@deployer/docker'

import { DockerNetworkOpsService } from './docker-networks-ops.service'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

function serviceOver(client: Record<string, unknown>) {
    const host = { client } as unknown as DockerHostShape
    return provideTo(new DockerNetworkOpsService.live(), (effect) =>
        effect.pipe(Effect.provideService(DockerHost, host))
    )
}

const engineError = (message: string, statusCode: number) =>
    Object.assign(new Error(message), { statusCode })

describe('DockerNetworkOpsService.create', () => {
    it('creates a bridge network with options, IPAM, internal and attachable flags', async () => {
        const createNetwork = vi.fn().mockResolvedValue({ Id: 'net-new' })
        const ping = vi.fn().mockResolvedValue(true)
        const service = serviceOver({ ping, createNetwork })

        const created = await run(
            service.create({
                name: 'app-net',
                driver: 'bridge',
                subnet: '172.30.0.0/24',
                gateway: '172.30.0.1',
                internal: true,
                attachable: false,
                options: { 'com.docker.network.bridge.name': 'br-app' },
            })
        )

        expect(ping).toHaveBeenCalled()
        expect(createNetwork).toHaveBeenCalledWith(
            expect.objectContaining({
                Name: 'app-net',
                Driver: 'bridge',
                Internal: true,
                Attachable: false,
                Options: { 'com.docker.network.bridge.name': 'br-app' },
                IPAM: {
                    Driver: 'default',
                    Config: [
                        { Subnet: '172.30.0.0/24', Gateway: '172.30.0.1' },
                    ],
                },
            })
        )
        expect(created).toEqual({
            id: 'net-new',
            name: 'app-net',
            driver: 'bridge',
        })
    })

    it('refuses an unlisted driver and reserved built-in name as DockerInvalid', async () => {
        const createNetwork = vi.fn()
        const service = serviceOver({ ping: vi.fn(), createNetwork })
        await expect(
            run(
                service.create({
                    name: 'app-net',
                    driver: 'macvlan' as never,
                })
            )
        ).rejects.toBeInstanceOf(DockerInvalid)
        await expect(
            run(service.create({ name: 'bridge', driver: 'bridge' }))
        ).rejects.toBeInstanceOf(DockerInvalid)
        expect(createNetwork).not.toHaveBeenCalled()
    })

    it('fails with DockerUnavailable when the engine ping fails', async () => {
        const service = serviceOver({
            ping: vi.fn().mockRejectedValue(new Error('socket refused')),
            createNetwork: vi.fn(),
        })
        await expect(
            run(service.create({ name: 'app-net', driver: 'bridge' }))
        ).rejects.toBeInstanceOf(DockerUnavailable)
    })
})

describe('DockerNetworkOpsService.remove', () => {
    it('refuses to remove built-in networks without calling the engine', async () => {
        const getNetwork = vi.fn()
        const service = serviceOver({ ping: vi.fn(), getNetwork })
        for (const name of ['bridge', 'host', 'none']) {
            await expect(
                run(service.remove({ networkIdOrName: name }))
            ).rejects.toBeInstanceOf(DockerInvalid)
        }
        expect(getNetwork).not.toHaveBeenCalled()
    })

    it('maps an in-use network (409) to DockerConflict with the engine message', async () => {
        const remove = vi
            .fn()
            .mockRejectedValue(
                engineError('network app-net has active endpoints', 409)
            )
        const service = serviceOver({
            ping: vi.fn().mockResolvedValue(true),
            getNetwork: vi.fn(() => ({ remove })),
        })
        const failure = await run(
            service.remove({ networkIdOrName: 'app-net' })
        ).catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(DockerConflict)
        expect((failure as DockerConflict).reason).toContain(
            'has active endpoints'
        )
    })

    it('maps a missing network (404) to DockerNotFound', async () => {
        const service = serviceOver({
            ping: vi.fn().mockResolvedValue(true),
            getNetwork: vi.fn(() => ({
                remove: vi
                    .fn()
                    .mockRejectedValue(engineError('No such network', 404)),
            })),
        })
        await expect(
            run(service.remove({ networkIdOrName: 'missing' }))
        ).rejects.toBeInstanceOf(DockerNotFound)
    })
})

describe('DockerNetworkOpsService.connect / disconnect', () => {
    it('connects a container with aliases and maps an already-attached conflict', async () => {
        const connect = vi.fn().mockResolvedValue(undefined)
        const getNetwork = vi.fn(() => ({ connect, disconnect: vi.fn() }))
        const service = serviceOver({
            ping: vi.fn().mockResolvedValue(true),
            getNetwork,
        })
        await run(
            service.connect({
                networkIdOrName: 'app-net',
                containerId: 'c1',
                aliases: ['api', 'web'],
            })
        )
        expect(connect).toHaveBeenCalledWith(
            expect.objectContaining({
                Container: 'c1',
                EndpointConfig: { Aliases: ['api', 'web'] },
            })
        )

        connect.mockRejectedValueOnce(
            engineError('endpoint with name c1 already exists', 403)
        )
        await expect(
            run(
                service.connect({
                    networkIdOrName: 'app-net',
                    containerId: 'c1',
                })
            )
        ).rejects.toBeInstanceOf(DockerConflict)
    })

    it('disconnects with Force and maps a bad parameter to DockerInvalid', async () => {
        const disconnect = vi.fn().mockResolvedValue(undefined)
        const service = serviceOver({
            ping: vi.fn().mockResolvedValue(true),
            getNetwork: vi.fn(() => ({ disconnect, connect: vi.fn() })),
        })
        await run(
            service.disconnect({
                networkIdOrName: 'app-net',
                containerId: 'c1',
                force: true,
            })
        )
        expect(disconnect).toHaveBeenCalledWith(
            expect.objectContaining({ Container: 'c1', Force: true })
        )

        disconnect.mockRejectedValueOnce(
            engineError('invalid container id', 400)
        )
        await expect(
            run(
                service.disconnect({
                    networkIdOrName: 'app-net',
                    containerId: 'bad',
                })
            )
        ).rejects.toBeInstanceOf(DockerInvalid)
    })
})
