import { PassThrough } from 'node:stream'

import { Cause, Effect, Exit, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    DockerConflict,
    DockerNotFound,
    DockerUnavailable,
} from '../errors/errors'

import { makeDockerEngine } from './docker-engine'
import { imageDigestFromReference, imageDigestOf } from './images/images'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const statusError = (statusCode: number, message: string) =>
    Object.assign(new Error(message), { statusCode })

describe('engine.events.stream', () => {
    it('decodes newline-delimited events, skips garbage, and ends with the connection', async () => {
        const source = new PassThrough()
        const getEvents = vi.fn().mockResolvedValue(source)
        const engine = makeDockerEngine({ getEvents } as never)

        const collected = run(
            Stream.runCollect(
                engine.events.stream({ filters: { type: ['container'] } })
            )
        )
        source.write('{"Type":"container","Action":"start"}\n{"Type":"net')
        source.write('work","Action":"connect"}\nnot json\n')
        source.end()

        const events = Array.from(await collected)
        expect(events.map((event) => event.Type)).toEqual([
            'container',
            'network',
        ])
        expect(getEvents).toHaveBeenCalledWith(
            expect.objectContaining({ filters: { type: ['container'] } })
        )
    })

    it('destroys the connection when the consumer stops early', async () => {
        const source = new PassThrough()
        const engine = makeDockerEngine({
            getEvents: vi.fn().mockResolvedValue(source),
        } as never)

        const first = run(Stream.runHead(engine.events.stream()))
        source.write('{"Type":"container"}\n')
        await first

        expect(source.destroyed).toBe(true)
    })

    it('fails with DockerUnavailable when the engine refuses the subscription', async () => {
        const engine = makeDockerEngine({
            getEvents: vi.fn().mockRejectedValue(new Error('daemon down')),
        } as never)
        await expect(
            run(Stream.runCollect(engine.events.stream()))
        ).rejects.toBeInstanceOf(DockerUnavailable)
    })
})

describe('engine.logs.stream', () => {
    it('forwards the requested window and timestamps to the engine', async () => {
        const source = new PassThrough()
        const logs = vi.fn().mockResolvedValue(source)
        const engine = makeDockerEngine({
            getContainer: vi.fn(() => ({ logs })),
        } as never)

        const collected = run(
            Stream.runCollect(
                engine.logs.stream('c1', {
                    tail: 50,
                    since: 10,
                    until: 20,
                    timestamps: true,
                })
            )
        )
        source.write('2026-01-01T00:00:00.000Z hello\n')
        source.end()

        expect([...(await collected)]).toEqual([
            '2026-01-01T00:00:00.000Z hello',
        ])
        expect(logs).toHaveBeenCalledWith(
            expect.objectContaining({
                follow: true,
                tail: 50,
                since: 10,
                until: 20,
                timestamps: true,
            })
        )
    })
})

describe('engine.networks.attachContainer', () => {
    const engineWith = (connect: () => Promise<unknown>) =>
        makeDockerEngine({ getNetwork: vi.fn(() => ({ connect })) } as never)

    it('passes the aliases to the endpoint config', async () => {
        const connect = vi.fn().mockResolvedValue(undefined)
        await run(
            engineWith(connect).networks.attachContainer('overlay', 'c1', [
                'web',
                'web-dev',
            ])
        )
        expect(connect).toHaveBeenCalledWith(
            expect.objectContaining({
                Container: 'c1',
                EndpointConfig: { Aliases: ['web', 'web-dev'] },
            })
        )
    })

    it.each([
        [403, 'endpoint already exists'],
        [409, 'c1 is already attached to network overlay'],
    ])(
        'maps an already-attached answer (%s) to DockerConflict',
        async (status, message) => {
            const engine = engineWith(() =>
                Promise.reject(statusError(status, message))
            )
            await expect(
                run(engine.networks.attachContainer('overlay', 'c1'))
            ).rejects.toBeInstanceOf(DockerConflict)
        }
    )

    it('maps a missing container to DockerNotFound and anything else to DockerUnavailable', async () => {
        await expect(
            run(
                engineWith(() =>
                    Promise.reject(statusError(404, 'no such container'))
                ).networks.attachContainer('overlay', 'c1')
            )
        ).rejects.toBeInstanceOf(DockerNotFound)
        await expect(
            run(
                engineWith(() =>
                    Promise.reject(new Error('vxlan: file exists'))
                ).networks.attachContainer('overlay', 'c1')
            )
        ).rejects.toBeInstanceOf(DockerUnavailable)
    })

    it('detaches best effort', async () => {
        const disconnect = vi
            .fn()
            .mockRejectedValue(statusError(404, 'not attached'))
        const engine = makeDockerEngine({
            getNetwork: vi.fn(() => ({ disconnect })),
        } as never)
        await run(engine.networks.detachContainer('overlay', 'c1'))
        expect(disconnect).toHaveBeenCalledWith(
            expect.objectContaining({ Container: 'c1', Force: true })
        )
    })
})

describe('engine.containers.wait / top / removeIfExists', () => {
    const containerEngine = (container: Record<string, unknown>) =>
        makeDockerEngine({ getContainer: vi.fn(() => container) } as never)

    it('reads the exit code from either shape and defaults to 1', async () => {
        expect(
            await run(
                containerEngine({
                    wait: vi.fn().mockResolvedValue({ StatusCode: 3 }),
                }).containers.wait('c')
            )
        ).toBe(3)
        expect(
            await run(
                containerEngine({
                    wait: vi.fn().mockResolvedValue(0),
                }).containers.wait('c')
            )
        ).toBe(0)
        expect(
            await run(
                containerEngine({
                    wait: vi.fn().mockResolvedValue({}),
                }).containers.wait('c')
            )
        ).toBe(1)
    })

    it('lists processes with the requested ps arguments', async () => {
        const top = vi
            .fn()
            .mockResolvedValue({ Titles: ['PID'], Processes: [['1']] })
        const result = await run(
            containerEngine({ top }).containers.top('c', 'aux')
        )
        expect(result.Processes).toEqual([['1']])
        expect(top).toHaveBeenCalledWith(
            expect.objectContaining({ ps_args: 'aux' })
        )
    })

    it('removes volumes only when asked', async () => {
        const remove = vi.fn().mockResolvedValue(undefined)
        const engine = containerEngine({ remove })
        await run(engine.containers.removeIfExists('c'))
        await run(
            engine.containers.removeIfExists('c', { removeVolumes: true })
        )
        expect(remove).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ force: true, v: false })
        )
        expect(remove).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ force: true, v: true })
        )
    })
})

describe('engine.exec.interactive', () => {
    it('returns the duplex stream and falls back to the callback form', async () => {
        const stream = new PassThrough()
        const start = vi.fn(
            (
                _options: unknown,
                callback?: (error: Error | null, stream: unknown) => void
            ) => {
                if (callback === undefined)
                    return Promise.reject(
                        new Error('(HTTP code 101) switching protocols')
                    )
                callback(null, stream)
                return undefined
            }
        )
        const engine = makeDockerEngine({
            getContainer: vi.fn(() => ({
                exec: vi.fn().mockResolvedValue({ start }),
            })),
        } as never)

        const result = await run(
            engine.exec.interactive('c', {
                cmd: ['sh'],
                hijack: true,
                timeoutMs: 1000,
            })
        )
        expect(result).toBe(stream)
        expect(start).toHaveBeenCalledTimes(2)
    })

    it('times out with a DockerUnavailable that says so', async () => {
        const engine = makeDockerEngine({
            getContainer: vi.fn(() => ({
                exec: vi.fn(() => new Promise(() => undefined)),
            })),
        } as never)
        await expect(
            run(
                engine.exec.interactive('c', {
                    cmd: ['sh'],
                    hijack: true,
                    timeoutMs: 20,
                })
            )
        ).rejects.toThrow(/Timed out/)
    })
})

describe('engine.volumes.inspect / images.inspect / info', () => {
    it('names the missing object on a 404', async () => {
        const engine = makeDockerEngine({
            getVolume: vi.fn(() => ({
                inspect: vi
                    .fn()
                    .mockRejectedValue(statusError(404, 'no such volume')),
            })),
            getImage: vi.fn(() => ({
                inspect: vi
                    .fn()
                    .mockRejectedValue(statusError(404, 'no such image')),
            })),
        } as never)
        await expect(
            run(engine.volumes.inspect('data'))
        ).rejects.toBeInstanceOf(DockerNotFound)
        await expect(
            run(engine.images.inspect('img:1'))
        ).rejects.toBeInstanceOf(DockerNotFound)
    })

    it('reads the daemon info', async () => {
        const engine = makeDockerEngine({
            info: vi.fn().mockResolvedValue({ ID: 'daemon-1' }),
        } as never)
        expect((await run(engine.info())).ID).toBe('daemon-1')
    })
})

describe('engine.swarmNodes.remove', () => {
    it('passes force and treats an absent node as removed', async () => {
        const remove = vi
            .fn()
            .mockRejectedValueOnce(statusError(404, 'node not found'))
            .mockResolvedValueOnce(undefined)
        const engine = makeDockerEngine({
            getNode: () => ({ remove }),
        } as never)

        await run(engine.swarmNodes.remove('node-1', true))
        await run(engine.swarmNodes.remove('node-1'))

        expect(remove).toHaveBeenCalledWith({ force: true })
        expect(remove).toHaveBeenCalledWith({ force: false })
    })
})

describe('engine.swarmServices registry auth', () => {
    const auth = { username: 'bot', password: 'secret' }

    it('sends the auth header on create, then reports the engine summary', async () => {
        // `createService` answers the raw created object (`id`, not `ID`), so the
        // adapter inspects the new service by name — the summary the runtime
        // converges on must come from the engine.
        const createService = vi.fn().mockResolvedValue({ id: 'new-id' })
        const inspect = vi
            .fn()
            .mockResolvedValue({ ID: 'new-id', Version: { Index: 1 } })
        const engine = makeDockerEngine({
            createService,
            getService: () => ({ inspect }),
        } as never)

        const summary = await run(
            engine.swarmServices.create({ Name: 'svc' }, auth)
        )

        expect(createService).toHaveBeenCalledWith(auth, { Name: 'svc' })
        expect(inspect).toHaveBeenCalled()
        expect(summary.ID).toBe('new-id')
    })

    it('sends authconfig on update', async () => {
        const update = vi.fn().mockResolvedValue({})
        const engine = makeDockerEngine({
            getService: () => ({ update }),
        } as never)

        await run(engine.swarmServices.update('svc', 3, {}, false, auth))

        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({ version: 3, authconfig: auth })
        )
    })
})

describe('engine.images.prune', () => {
    it('reports the freed bytes and removed entries', async () => {
        const engine = makeDockerEngine({
            pruneImages: vi.fn().mockResolvedValue({
                SpaceReclaimed: 2048,
                ImagesDeleted: [
                    { Untagged: 'app:old' },
                    { Deleted: 'sha256:dead' },
                ],
            }),
        } as never)

        await expect(run(engine.images.prune())).resolves.toEqual({
            reclaimedBytes: 2048,
            deleted: ['app:old', 'sha256:dead'],
        })
    })
})

describe('image digest helpers (DEPLOY-005)', () => {
    it('pins a pushed/pulled image on its repo digest, else on its local id', () => {
        const digest = `sha256:${'d'.repeat(64)}`
        expect(
            imageDigestOf({
                Id: `sha256:${'e'.repeat(64)}`,
                RepoDigests: [`ghcr.io/acme/app@${digest}`],
            })
        ).toBe(digest)
        expect(
            imageDigestOf({ Id: `sha256:${'e'.repeat(64)}`, RepoDigests: [] })
        ).toBe(`sha256:${'e'.repeat(64)}`)
    })

    it('reads a digest from a pinned reference and refuses a mutable tag', () => {
        const digest = `sha256:${'f'.repeat(64)}`
        expect(imageDigestFromReference(`ghcr.io/acme/app@${digest}`)).toBe(
            digest
        )
        expect(imageDigestFromReference(digest)).toBe(digest)
        expect(imageDigestFromReference('ghcr.io/acme/app:latest')).toBeNull()
        expect(
            imageDigestFromReference('ghcr.io/acme/app@sha256:nothex')
        ).toBeNull()
    })
})
