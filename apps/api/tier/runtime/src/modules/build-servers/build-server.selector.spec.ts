import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import {
    buildServerConfigSchema,
    type BuildServerConfig,
} from '@deployer/runtime-contracts'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'

import {
    BuildServerSelector,
    type BuildServerDecision,
} from './build-server.selector'
import { BuildServerConfigStore } from './build-server.store'

function config(
    overrides: Partial<Record<string, unknown>> = {}
): BuildServerConfig {
    return buildServerConfigSchema.parse({
        enabled: true,
        name: 'builder-1',
        url: 'https://build.example.com:2376',
        concurrency: 1,
        fallbackPolicy: 'fail',
        ...overrides,
    })
}

const healthyEngine = {
    ping: () => Effect.succeed(true),
} as unknown as DockerEngineShape

const downEngine = {
    ping: () => Effect.succeed(false),
} as unknown as DockerEngineShape

function harness(
    read:
        | { state: 'absent' }
        | { state: 'invalid'; reason: string; updatedAt: string | null }
        | {
              state: 'ready'
              config: BuildServerConfig
              stored: never
              updatedAt: string | null
          },
    createEngine: () => DockerEngineShape = () => healthyEngine
) {
    const selector = new BuildServerSelector.live(createEngine)
    const store = {
        read: () => Effect.succeed(read),
        readStored: () => Effect.succeed(read),
        save: () => Effect.fail({ message: 'unused' } as never),
    }
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BuildServerConfigStore, store as never),
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never)
            ) as Effect.Effect<A, E>
        )
    return { selector, run }
}

beforeEach(() => {
    vi.stubEnv('DEPLOYER_REGISTRY', 'registry.example.com/team')
})

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('build server selection', () => {
    it('stays local when no server is configured or it is disabled', async () => {
        const absent = harness({ state: 'absent' })
        await expect(
            absent.run(absent.selector.select())
        ).resolves.toMatchObject({
            mode: 'local',
            reason: expect.stringContaining('No remote'),
        })

        const disabled = harness({
            state: 'ready',
            config: config({ enabled: false }),
            stored: undefined as never,
            updatedAt: null,
        })
        await expect(
            disabled.run(disabled.selector.select())
        ).resolves.toMatchObject({
            mode: 'local',
            reason: expect.stringContaining('disabled'),
        })
        expect(disabled.selector.inUse()).toBe(0)
    })

    it('returns the remote engine and holds a concurrency slot until released', async () => {
        const { selector, run } = harness({
            state: 'ready',
            config: config(),
            stored: undefined as never,
            updatedAt: null,
        })
        const decision = (await run(selector.select())) as Extract<
            BuildServerDecision,
            { mode: 'remote' }
        >
        expect(decision.mode).toBe('remote')
        expect(decision.engine).toBe(healthyEngine)
        expect(decision.serverName).toBe('builder-1')
        expect(selector.inUse()).toBe(1)
        await Effect.runPromise(decision.release)
        expect(selector.inUse()).toBe(0)
        // Releasing twice is harmless.
        await Effect.runPromise(decision.release)
        expect(selector.inUse()).toBe(0)
    })

    it('fails at capacity when the policy is fail', async () => {
        const { selector, run } = harness({
            state: 'ready',
            config: config(),
            stored: undefined as never,
            updatedAt: null,
        })
        await run(selector.select())
        await expect(run(selector.select())).rejects.toMatchObject({
            reason: expect.stringMatching(
                /the build slot is busy.*fallback policy is 'fail'/
            ),
        })
    })

    it('uses local only when the fallback policy says so, and frees the slot normally', async () => {
        const { selector, run } = harness({
            state: 'ready',
            config: config({ fallbackPolicy: 'local' }),
            stored: undefined as never,
            updatedAt: null,
        })
        const first = (await run(selector.select())) as Extract<
            BuildServerDecision,
            { mode: 'remote' }
        >
        await expect(run(selector.select())).resolves.toMatchObject({
            mode: 'local',
            fallback: true,
            reason: expect.stringMatching(/busy.*falling back/i),
        })
        await Effect.runPromise(first.release)
    })

    it('fails an unreachable daemon under fail and falls back under local', async () => {
        const failing = harness(
            {
                state: 'ready',
                config: config(),
                stored: undefined as never,
                updatedAt: null,
            },
            () => downEngine
        )
        await expect(
            failing.run(failing.selector.select())
        ).rejects.toMatchObject({
            reason: expect.stringMatching(
                /did not answer a ping.*fallback policy is 'fail'/
            ),
        })

        const fallback = harness(
            {
                state: 'ready',
                config: config({ fallbackPolicy: 'local' }),
                stored: undefined as never,
                updatedAt: null,
            },
            () => downEngine
        )
        await expect(
            fallback.run(fallback.selector.select())
        ).resolves.toMatchObject({
            mode: 'local',
            fallback: true,
            reason: expect.stringMatching(/did not answer a ping/i),
        })
    })

    it('refuses a remote build with no registry, even under the local fallback', async () => {
        vi.stubEnv('DEPLOYER_REGISTRY', '')
        const factory = vi.fn(() => healthyEngine)
        const { selector, run } = harness(
            {
                state: 'ready',
                config: config({ fallbackPolicy: 'local' }),
                stored: undefined as never,
                updatedAt: null,
            },
            factory
        )
        await expect(run(selector.select())).rejects.toMatchObject({
            reason: expect.stringContaining('no image registry is configured'),
        })
        expect(factory).not.toHaveBeenCalled()
    })

    it('turns a client-construction failure into the same fallback policy', async () => {
        const { selector, run } = harness(
            {
                state: 'ready',
                config: config(),
                stored: undefined as never,
                updatedAt: null,
            },
            () => {
                throw new Error('certificate material is invalid')
            }
        )
        await expect(run(selector.select())).rejects.toMatchObject({
            reason: expect.stringMatching(
                /certificate material is invalid.*fallback policy is 'fail'/
            ),
        })
    })
})
