import { Test } from '@nestjs/testing'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { EffectRuntime } from './effect-runtime'
import { EffectRuntimeModule } from './effect-runtime.module'

class Greeter extends Context.Service<Greeter, { readonly greeting: string }>()(
    'test/Greeter'
) {}

describe('EffectRuntime', () => {
    it('exposes a provider whose Nest token is an Effect service key', async () => {
        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule],
            providers: [{ provide: Greeter, useValue: { greeting: 'hello' } }],
        }).compile()

        const runtime = module.get(EffectRuntime)

        const greeting = await runtime.runPromise(
            Effect.gen(function* () {
                const greeter = yield* Greeter
                return greeter.greeting
            })
        )

        expect(greeting).toBe('hello')
    })

    it('builds the context once and reuses it', async () => {
        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule],
            providers: [{ provide: Greeter, useValue: { greeting: 'hello' } }],
        }).compile()

        const runtime = module.get(EffectRuntime)

        const first = await runtime.context()
        const second = await runtime.context()

        expect(first).toBe(second)
    })

    it('does not cache a context while providers are still being created', async () => {
        class Slow extends Context.Service<
            Slow,
            { readonly ready: true }
        >()('test/Slow') {}

        let release!: () => void
        const gate = new Promise<void>((resolve) => {
            release = resolve
        })
        let earlyContext: Context.Context<unknown> | undefined

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule],
            providers: [
                // A provider that is still being created when the host asks for the context ...
                {
                    provide: Slow,
                    useFactory: async () => {
                        await gate
                        return { ready: true as const }
                    },
                },
                // ... which is what the oRPC host does while it registers routes.
                {
                    provide: 'EARLY_ASK',
                    inject: [EffectRuntime],
                    useFactory: async (runtime: EffectRuntime) => {
                        earlyContext = await runtime.context()
                        release()
                        return true
                    },
                },
            ],
        }).compile()

        expect(earlyContext).toBeDefined()

        // Nothing was cached while the container was incomplete: the first call after startup builds
        // the real context, once, and keeps it.
        const runtime = module.get(EffectRuntime)
        const first = await runtime.context()
        const second = await runtime.context()
        // The app-wide context is built once and cached by the ManagedRuntime.
        expect(first).toBe(second)

        // What matters is that the SLOW provider is reachable once the container is complete: an
        // early, incomplete snapshot must never become the answer.
        expect(
            await runtime.runPromise(
                Effect.gen(function* () {
                    return (yield* Slow).ready
                })
            )
        ).toBe(true)
    })

    it('runPromiseUnwrapped rejects with the original failure', async () => {
        class Boom extends Error {}
        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule],
        }).compile()
        const runtime = module.get(EffectRuntime)
        await expect(
            runtime.runPromiseUnwrapped(Effect.fail(new Boom('x')))
        ).rejects.toBeInstanceOf(Boom)
        expect(await runtime.runPromiseUnwrapped(Effect.succeed(3))).toBe(3)
    })
})
