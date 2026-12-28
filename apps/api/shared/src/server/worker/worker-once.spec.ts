import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ModulesContainer } from '@nestjs/core'
import { EffectHost } from '@deployer/nest-effect'

import { WorkerRuntime, runWorkerOnce } from './worker-runtime'

const mocks = vi.hoisted(() => ({
    createCompileContext: vi.fn(),
}))

vi.mock('../bootstrap', () => ({
    createCompileContext: mocks.createCompileContext,
}))

class FakeAppModule {}

const marker = Context.Service<
    { readonly value: number },
    { readonly value: number }
>()('test/WorkerOnceMarker')

function appWithProviders(
    entries: readonly (readonly [token: unknown, instance: unknown])[]
) {
    const providers = new Map(
        entries.map(([token, instance]) => [token, { instance }])
    )
    const modules = new Map([[Symbol('module'), { providers }]])
    const get = vi.fn((token: unknown) => {
        if (token === ModulesContainer) return modules
        throw new Error('direct provider lookup should not happen')
    })
    const close = vi.fn(async () => undefined)
    return { app: { get, close }, get, close }
}

beforeEach(() => {
    mocks.createCompileContext.mockReset()
})

describe('runWorkerOnce', () => {
    it('boots a compile context, finds providers through ModulesContainer, drains with app context, and closes', async () => {
        const context = Context.make(marker, {
            value: 42,
        }) as unknown as Context.Context<unknown>
        const drainOnce = vi.fn(() =>
            Effect.gen(function* () {
                const got = yield* marker
                return got.value
            })
        )
        const runtime = {
            run: () => Effect.void,
            drainOnce,
        }
        const host = { context: () => Promise.resolve(context) }
        const { app, get, close } = appWithProviders([
            [WorkerRuntime, runtime],
            [EffectHost, host],
        ])
        mocks.createCompileContext.mockResolvedValue(app)

        const result = await runWorkerOnce(FakeAppModule)

        expect(result).toEqual({ processed: 42 })
        expect(mocks.createCompileContext).toHaveBeenCalledWith(FakeAppModule)
        expect(get).toHaveBeenCalledWith(ModulesContainer, {
            strict: false,
        })
        expect(
            get.mock.calls.every(([token]) => token === ModulesContainer)
        ).toBe(true)
        expect(drainOnce).toHaveBeenCalledTimes(1)
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('throws a clear WorkerRuntime error without a direct app.get, naming env, and closes the app', async () => {
        const saved = {
            role: process.env.DEPLOYER_PROCESS_ROLE,
            scope: process.env.DEPLOYER_WORKER_SCOPE,
            once: process.env.WORKER_RUN_ONCE,
        }
        const restore = (name: string, value: string | undefined) => {
            if (value === undefined) delete process.env[name]
            else process.env[name] = value
        }
        process.env.DEPLOYER_PROCESS_ROLE = 'api'
        process.env.DEPLOYER_WORKER_SCOPE = 'execution'
        process.env.WORKER_RUN_ONCE = '0'
        try {
            const { app, get, close } = appWithProviders([
                [
                    EffectHost,
                    { context: () => Promise.resolve(Context.empty()) },
                ],
            ])
            mocks.createCompileContext.mockResolvedValue(app)

            await expect(runWorkerOnce(FakeAppModule)).rejects.toThrow(
                /WorkerRuntime.*DEPLOYER_PROCESS_ROLE=api.*DEPLOYER_WORKER_SCOPE=execution.*WORKER_RUN_ONCE=0/
            )
            expect(get).not.toHaveBeenCalledWith(WorkerRuntime, {
                strict: false,
            })
            expect(
                get.mock.calls.every(([token]) => token === ModulesContainer)
            ).toBe(true)
            expect(close).toHaveBeenCalledTimes(1)
        } finally {
            restore('DEPLOYER_PROCESS_ROLE', saved.role)
            restore('DEPLOYER_WORKER_SCOPE', saved.scope)
            restore('WORKER_RUN_ONCE', saved.once)
        }
    })

    it('throws a clear EffectHost error without a direct app.get and closes the app', async () => {
        const runtime = {
            run: () => Effect.void,
            drainOnce: () => Effect.succeed(0),
        }
        const { app, get, close } = appWithProviders([[WorkerRuntime, runtime]])
        mocks.createCompileContext.mockResolvedValue(app)

        await expect(runWorkerOnce(FakeAppModule)).rejects.toThrow(/EffectHost/)
        expect(get).not.toHaveBeenCalledWith(EffectHost, { strict: false })
        expect(
            get.mock.calls.every(([token]) => token === ModulesContainer)
        ).toBe(true)
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('falls back to direct token lookup when ModulesContainer is unavailable', async () => {
        const context = Context.make(marker, {
            value: 42,
        }) as unknown as Context.Context<unknown>
        const runtime = {
            run: () => Effect.void,
            drainOnce: () =>
                Effect.gen(function* () {
                    const got = yield* marker
                    return got.value
                }),
        }
        const host = { context: () => Promise.resolve(context) }
        const get = vi.fn((token: unknown) => {
            if (token === ModulesContainer) {
                throw new Error('no ModulesContainer')
            }
            if (token === WorkerRuntime) return runtime
            if (token === EffectHost) return host
            return undefined
        })
        const close = vi.fn(async () => undefined)
        mocks.createCompileContext.mockResolvedValue({ get, close })

        const result = await runWorkerOnce(FakeAppModule)

        expect(result).toEqual({ processed: 42 })
        expect(get).toHaveBeenCalledWith(WorkerRuntime, { strict: false })
        expect(get).toHaveBeenCalledWith(EffectHost, { strict: false })
        expect(close).toHaveBeenCalledTimes(1)
    })

    it('closes the app when draining fails', async () => {
        const context = Context.empty() as unknown as Context.Context<unknown>
        const runtime = {
            run: () => Effect.void,
            drainOnce: () => Effect.die(new Error('drain exploded')),
        }
        const host = { context: () => Promise.resolve(context) }
        const { app, close } = appWithProviders([
            [WorkerRuntime, runtime],
            [EffectHost, host],
        ])
        mocks.createCompileContext.mockResolvedValue(app)

        await expect(runWorkerOnce(FakeAppModule)).rejects.toThrow(
            'drain exploded'
        )
        expect(close).toHaveBeenCalledTimes(1)
    })
})
