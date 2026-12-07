import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { BuildServerProbe } from './build-server.probe'

const config: BuildServerConfig = buildServerConfigSchema.parse({
    name: 'builder-1',
    url: 'https://build.example.com:2376',
})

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
        const probe = new BuildServerProbe.live(() => engine)
        await expect(Effect.runPromise(probe.probe(config))).resolves.toEqual({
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
        const probe = new BuildServerProbe.live(() => engine)
        const result = await Effect.runPromise(probe.probe(config))
        expect(result).toMatchObject({
            reachable: false,
            error: 'connect ECONNREFUSED',
        })
    })

    it('reports a client-construction failure instead of throwing', async () => {
        const probe = new BuildServerProbe.live(() => {
            throw new Error('invalid CA')
        })
        await expect(
            Effect.runPromise(probe.probe(config))
        ).resolves.toMatchObject({
            reachable: false,
            error: 'invalid CA',
        })
    })
})
