import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { RemoteBuildEngineCache } from './remote-build-engine-cache'

function config(
    overrides: Partial<Record<string, unknown>> = {}
): BuildServerConfig {
    return buildServerConfigSchema.parse({
        name: 'builder-1',
        url: 'https://build.example.com:2376',
        concurrency: 1,
        ...overrides,
    })
}

const engine = { ping: vi.fn() } as unknown as DockerEngineShape

describe('RemoteBuildEngineCache', () => {
    it('reuses the same engine and transport until the material changes', () => {
        const create = vi.fn(() => engine)
        const cache = new RemoteBuildEngineCache.live(create)
        const first = cache.get(config())
        expect(cache.get(config())).toBe(first)
        expect(create).toHaveBeenCalledTimes(1)

        const rotated = cache.get(
            config({ clientCertificate: 'new-cert', clientKey: 'new-key' })
        )
        expect(rotated).toBe(engine)
        expect(create).toHaveBeenCalledTimes(2)
    })

    it('recreates when the concurrency (socket pool) changes', () => {
        const create = vi.fn(() => engine)
        const cache = new RemoteBuildEngineCache.live(create)
        cache.get(config({ concurrency: 1 }))
        cache.get(config({ concurrency: 3 }))
        expect(create).toHaveBeenCalledTimes(2)
    })

    it('invalidates the transport and survives a following get', () => {
        const create = vi.fn(() => engine)
        const cache = new RemoteBuildEngineCache.live(create)
        cache.get(config())
        cache.invalidate()
        cache.invalidate()
        expect(cache.get(config())).toBe(engine)
        expect(create).toHaveBeenCalledTimes(2)
    })

    it('passes one keep-alive agent to the engine factory', () => {
        const create = vi.fn(() => engine)
        const cache = new RemoteBuildEngineCache.live(create)
        cache.get(config({ concurrency: 2 }))
        const [, options] = create.mock.calls[0] as unknown as [
            BuildServerConfig,
            { agent?: { maxSockets?: number; keepAlive?: boolean } },
        ]
        expect(options.agent).toMatchObject({
            keepAlive: true,
            maxSockets: 3,
        })
    })
})
