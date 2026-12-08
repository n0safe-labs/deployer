import { Effect } from 'effect'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { configureSchemaCodecs } from '@deployer/nest-schema/codecs/codec-registry'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeInvalid } from '../../core/runtime.errors'

import { sealBuildServer } from './build-server.model'
import { BuildServerProbe } from './build-server.probe'
import { BuildServerSelector } from './build-server.selector'
import { BuildServers } from './build-server.service'
import { BuildServerConfigStore } from './build-server.store'
import { RemoteBuildEngineCache } from './remote-build-engine-cache'

beforeAll(() => {
    configureSchemaCodecs({
        sealing: {
            seal: (plaintext) =>
                `enc:v1:${Buffer.from(plaintext).toString('base64')}`,
            open: (stored) =>
                Buffer.from(stored.slice('enc:v1:'.length), 'base64').toString(
                    'utf8'
                ),
        },
    })
})

function config(
    overrides: Partial<Record<string, unknown>> = {}
): BuildServerConfig {
    return buildServerConfigSchema.parse({
        enabled: true,
        name: 'builder-1',
        url: 'https://build.example.com:2376',
        concurrency: 2,
        ...overrides,
    })
}

const probeResult = {
    reachable: true,
    serverVersion: '27.0.0',
    os: 'Ubuntu',
    arch: 'x86_64',
    containers: 3,
    images: 4,
    error: null,
}

type Read =
    | { state: 'absent' }
    | {
          state: 'ready'
          config: BuildServerConfig
          stored: ReturnType<typeof sealBuildServer>
          updatedAt: string | null
      }

function ready(value: BuildServerConfig): Read {
    return {
        state: 'ready',
        config: value,
        stored: sealBuildServer(value),
        updatedAt: '2026-12-07T10:00:00.000Z',
    }
}

function harness(initial: Read) {
    const saved: BuildServerConfig[] = []
    let current = initial
    const store = {
        read: () => Effect.succeed(current),
        readStored: () =>
            Effect.succeed(
                current.state === 'ready'
                    ? {
                          state: 'ready' as const,
                          stored: current.stored,
                          updatedAt: current.updatedAt,
                      }
                    : current
            ),
        save: (next: BuildServerConfig) => {
            saved.push(next)
            current = ready(next)
            return Effect.succeed(next)
        },
    }
    const selector = { inUse: () => 1, select: vi.fn() }
    const probe = { probe: vi.fn(() => Effect.succeed(probeResult)) }
    const cache = { get: vi.fn(), invalidate: vi.fn() }
    const service = new BuildServers.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BuildServerConfigStore, store as never),
                Effect.provideService(BuildServerSelector, selector as never),
                Effect.provideService(BuildServerProbe, probe as never),
                Effect.provideService(RemoteBuildEngineCache, cache as never),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never)
            ) as Effect.Effect<A, E>
        )
    return { service, run, saved, probe, selector, cache }
}

describe('BuildServers service', () => {
    it('returns the redacted read model without decrypting the TLS material', async () => {
        const world = harness(
            ready(
                config({
                    caCertificate: 'ca-pem',
                    clientCertificate: 'cert-pem',
                    clientKey: 'key-pem',
                })
            )
        )
        const view = await world.run(world.service.get())
        expect(view).toMatchObject({
            configured: true,
            hasCaCertificate: true,
            hasClientCertificate: true,
            hasClientKey: true,
        })
        expect(JSON.stringify(view)).not.toMatch(/ca-pem|cert-pem|key-pem/)
    })

    it('combines the live probe, capacity and the registry warning', async () => {
        vi.stubEnv('DEPLOYER_REGISTRY', 'registry.example.com/team')
        try {
            const world = harness(ready(config()))
            const status = await world.run(world.service.status())
            expect(status).toMatchObject({
                reachable: true,
                serverVersion: '27.0.0',
                capacity: { concurrency: 2, inUse: 1, available: 1 },
                registryConfigured: true,
                registryPrefix: 'registry.example.com/team',
                lastError: null,
            })
            expect(world.selector.inUse()).toBe(1)
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('tests the SAVED URL and reports the failure sentence', async () => {
        const world = harness(ready(config()))
        const result = await world.run(world.service.test())
        expect(result).toMatchObject({
            url: 'https://build.example.com:2376',
            reachable: true,
            serverVersion: '27.0.0',
        })
        expect(world.probe.probe).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'https://build.example.com:2376' }),
            { fresh: true }
        )
    })

    it('refuses to test before anything is saved', async () => {
        const world = harness({ state: 'absent' })
        await expect(world.run(world.service.test())).rejects.toBeInstanceOf(
            RuntimeInvalid
        )
        expect(world.probe.probe).not.toHaveBeenCalled()
    })

    it('merges an update over the saved document and persists it', async () => {
        const world = harness(ready(config()))
        const view = await world.run(
            world.service.update(
                {
                    enabled: false,
                    name: 'builder-renamed',
                    url: 'https://build2.example.com:2376',
                    concurrency: 3,
                    fallbackPolicy: 'local',
                },
                'user-1'
            )
        )
        expect(world.saved).toHaveLength(1)
        expect(world.saved[0]).toMatchObject({
            enabled: false,
            name: 'builder-renamed',
            url: 'https://build2.example.com:2376',
            concurrency: 3,
            fallbackPolicy: 'local',
        })
        expect(view.name).toBe('builder-renamed')
        expect(world.cache.invalidate).toHaveBeenCalledTimes(1)
    })
})
