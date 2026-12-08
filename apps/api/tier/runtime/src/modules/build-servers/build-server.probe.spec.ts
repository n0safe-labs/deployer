import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { BuildServerProbe } from './build-server.probe'
import {
    RemoteBuildEngineCache,
    type RemoteBuildEngineCacheShape,
} from './remote-build-engine-cache'

const config: BuildServerConfig = buildServerConfigSchema.parse({
    name: 'builder-1',
    url: 'https://build.example.com:2376',
})

function cacheFor(
    factory: () => DockerEngineShape,
    get = vi.fn(factory)
): RemoteBuildEngineCacheShape {
    return { get, invalidate: vi.fn() }
}

const provide = <A, E>(
    effect: Effect.Effect<A, E, RemoteBuildEngineCache>,
    cache: RemoteBuildEngineCacheShape
) =>
    effect.pipe(Effect.provideService(RemoteBuildEngineCache, cache as never))

describe('BuildServerProbe', () => {
    it('maps the daemon /info facts without inventing missing values', async () => {
        const engine = {
            info: () =>
                Effect.succeed({
                    ServerVersion: '27.0.0',
                    OperatingSystem: 'Ubuntu 24.04',
                    Architecture: 'x86_64',
                    Containers: 3,
                    Images: 9,
                }),
        } as unknown as DockerEngineShape
        const cache = cacheFor(() => engine)
        const probe = new BuildServerProbe.live(cache)
        await expect(
            Effect.runPromise(provide(probe.probe(config), cache))
        ).resolves.toEqual({
            reachable: true,
            serverVersion: '27.0.0',
            os: 'Ubuntu 24.04',
            arch: 'x86_64',
            containers: 3,
            images: 9,
            error: null,
        })
    })

    it('reports a failed /info as an unreachable daemon with the reason', async () => {
        const engine = {
            info: () => Effect.fail({ reason: 'connect ECONNREFUSED' }),
        } as unknown as DockerEngineShape
        const cache = cacheFor(() => engine)
        const probe = new BuildServerProbe.live(cache)
        const result = await Effect.runPromise(
            provide(probe.probe(config), cache)
        )
        expect(result).toMatchObject({
            reachable: false,
            error: 'connect ECONNREFUSED',
        })
    })

    it('reports a client-construction failure instead of throwing', async () => {
        const cache = cacheFor(() => {
            throw new Error('invalid CA')
        })
        const probe = new BuildServerProbe.live(cache)
        await expect(
            Effect.runPromise(provide(probe.probe(config), cache))
        ).resolves.toMatchObject({
            reachable: false,
            error: 'invalid CA',
        })
    })

    it('reuses a fresh probe result but Test connection can force a live read', async () => {
        const info = vi.fn(() => Effect.succeed({ ServerVersion: '27.0.0' }))
        const engine = { info } as unknown as DockerEngineShape
        const cache = cacheFor(() => engine)
        const probe = new BuildServerProbe.live(cache)
        await Effect.runPromise(provide(probe.probe(config), cache))
        await Effect.runPromise(provide(probe.probe(config), cache))
        expect(info).toHaveBeenCalledTimes(1)
        await Effect.runPromise(
            provide(probe.probe(config, { fresh: true }), cache)
        )
        expect(info).toHaveBeenCalledTimes(2)
    })
})
