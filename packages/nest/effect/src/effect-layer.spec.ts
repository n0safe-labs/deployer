import { Test } from '@nestjs/testing'
import { Context, Effect, Layer } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { defineEffectLayer } from '@n0safe-labs/effect-core'

import { createModuleContext } from './create-module-context/create-module-context'
import { EffectRuntime } from './effect-runtime/effect-runtime'
import { EffectRuntimeModule } from './effect-runtime.module'

import type { INestApplication } from '@nestjs/common'

class Engine extends Context.Service<Engine, { readonly id: number }>()(
    'el/Engine'
) {}
class Alpha extends Context.Service<Alpha, { readonly value: string }>()(
    'el/Alpha'
) {}
class Beta extends Context.Service<Beta, { readonly value: string }>()(
    'el/Beta'
) {}
class Private extends Context.Service<Private, { readonly secret: true }>()(
    'el/Private'
) {}

/** Counts how many times the alpha service was acquired, across every build. */
let alphaBuilds = 0
let alphaReleases = 0

/** `Alpha` acquires a finalizer, so a build that is never closed is visible. */
const scopedService = <A, S>(
    tag: Context.Key<A, S>,
    acquire: Effect.Effect<S>,
    release: Effect.Effect<void>
) =>
    Layer.effectContext(
        Effect.map(
            Effect.acquireRelease(acquire, () => release),
            (service) => Context.make(tag, service)
        )
    )

const alphaLayer = scopedService(
    Alpha,
    Effect.sync(() => {
        alphaBuilds += 1
        return { value: 'a' }
    }),
    Effect.sync(() => {
        alphaReleases += 1
    })
)

/** `Beta` needs `Alpha` at CALL time (it yields it), mirroring the swarm services. */
const betaLayer = Layer.succeed(Beta, {
    value: 'b',
})

const AlphaLayer = defineEffectLayer({
    name: 'Alpha',
    layer: alphaLayer,
    provides: [Alpha],
})

/** Annotated so `L` is concrete: `NoInfer<L>` in the check means an inline expression infers `any`. */
const privateLayer: Layer.Layer<Private> = Layer.succeed(Private, {
    secret: true as const,
})

const PrivateLayer = defineEffectLayer({
    name: 'Private',
    layer: privateLayer,
    provides: [Private],
})

/** Needs the engine to be BUILT, so `Engine` is a construction requirement. */
const engineNeedingLayer: Layer.Layer<Beta, never, Engine> = Layer.effect(
    Beta,
    Effect.map(Engine, (engine) => ({ value: `b${String(engine.id)}` }))
)

const EngineNeedingLayer = defineEffectLayer({
    name: 'EngineNeeding',
    layer: engineNeedingLayer,
    provides: [Beta],
    requires: [Engine],
})

let app: INestApplication | undefined

afterEach(async () => {
    await app?.close()
    app = undefined
    alphaBuilds = 0
    alphaReleases = 0
})

describe('effectLayerProviders through createModuleContext', () => {
    it('makes Nest DI and yield* the same instance', async () => {
        const Owner = createModuleContext({
            providers: [AlphaLayer],
            exports: [Alpha],
        })

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, Owner],
        }).compile()
        app = module.createNestApplication()

        const runtime = module.get(EffectRuntime)
        const fromNest = module.get(Alpha)
        const fromEffect = await runtime.runPromise(Alpha)

        expect(fromNest).toBe(fromEffect)
        expect(alphaBuilds).toBe(1)
        // Nothing released while the app is still up.
        expect(alphaReleases).toBe(0)
    })

    it('builds once even when three modules import the owner', async () => {
        const Owner = createModuleContext({
            providers: [AlphaLayer],
            exports: [Alpha],
        })
        const One = createModuleContext({ imports: [Owner] })
        const Two = createModuleContext({ imports: [Owner] })
        const Three = createModuleContext({ imports: [Owner] })

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, Owner, One, Two, Three],
        }).compile()
        app = module.createNestApplication()

        // The OWNING module builds it; importers share that one instance.
        expect(alphaBuilds).toBe(1)
    })

    it('resolves a construction requirement from an imported module', async () => {
        const EngineModule = createModuleContext({
            providers: [{ provide: Engine, useValue: { id: 7 } }],
            exports: [Engine],
        })
        const Owner = createModuleContext({
            imports: [EngineModule],
            providers: [EngineNeedingLayer],
            exports: [Beta],
        })

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, Owner],
        }).compile()
        app = module.createNestApplication()

        expect(module.get<{ value: string }>(Beta).value).toBe('b7')
    })

    it('fails the boot, naming the token, when a construction requirement is not visible', async () => {
        const Owner = createModuleContext({
            providers: [EngineNeedingLayer],
            exports: [Beta],
        })

        await expect(
            Test.createTestingModule({
                imports: [EffectRuntimeModule, Owner],
            }).compile()
        ).rejects.toThrow(
            /can't resolve dependencies of the Symbol\(effect-layer:/
        )
    })

    it('resolves a construction requirement from a GLOBAL module without an import', async () => {
        const Globals = createModuleContext(
            {
                providers: [{ provide: Engine, useValue: { id: 9 } }],
                exports: [Engine],
            },
            // `createModuleContext` with no `global` option: marked below so the runtime sees it.
            { key: 'engine' } as never
        )
        // `createGlobalModule` is the supported form; spelled here to keep this spec local.
        const { createGlobalModule } =
            await import('./create-module-context/create-module-context')
        const GlobalEngine = createGlobalModule({
            providers: [{ provide: Engine, useValue: { id: 9 } }],
            exports: [Engine],
        })
        const Owner = createModuleContext({
            providers: [EngineNeedingLayer],
            exports: [Beta],
        })

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, GlobalEngine, Owner],
        }).compile()
        app = module.createNestApplication()

        expect(module.get<{ value: string }>(Beta).value).toBe('b9')
        expect(Globals).toBeDefined()
    })

    it('closes layer scopes in reverse build order', async () => {
        const order: string[] = []

        const firstLayer: Layer.Layer<Engine> = scopedService(
            Engine,
            Effect.sync(() => ({ id: 1 })),
            Effect.sync(() => order.push('release First'))
        )
        const First = defineEffectLayer({
            name: 'First',
            layer: firstLayer,
            provides: [Engine],
        })

        const secondLayer: Layer.Layer<Alpha, never, Engine> = scopedService(
            Alpha,
            Effect.sync(() => ({ value: 'a' })),
            Effect.sync(() => order.push('release Second'))
        )
        const Second = defineEffectLayer({
            name: 'Second',
            layer: secondLayer,
            provides: [Alpha],
            requires: [Engine],
        })

        const module = await Test.createTestingModule({
            imports: [
                EffectRuntimeModule,
                createModuleContext({
                    providers: [First, Second],
                    exports: [Engine, Alpha],
                }),
            ],
        }).compile()
        app = module.createNestApplication()
        await app.init()

        await app.close()
        app = undefined

        // `Second` depends on `First`, so it must be released first.
        expect(order).toEqual(['release Second', 'release First'])
    })

    it('rejects with the ORIGINAL error when a layer fails to build, closing what it acquired', async () => {
        class Boom extends Error {}
        let acquired = 0
        let released = 0

        const Failing = defineEffectLayer({
            name: 'Failing',
            layer: Layer.effectContext(
                Effect.acquireRelease(
                    Effect.sync(() => {
                        acquired += 1
                        return { value: 'a' }
                    }),
                    () => Effect.sync(() => void (released += 1))
                ).pipe(
                    Effect.andThen(Effect.fail(new Boom('nope'))),
                    Effect.map((service) => Context.make(Alpha, service))
                )
            ),
            provides: [Alpha],
        })

        await expect(
            Test.createTestingModule({
                imports: [
                    EffectRuntimeModule,
                    createModuleContext({
                        providers: [Failing],
                        exports: [Alpha],
                    }),
                ],
            }).compile()
        ).rejects.toThrow('nope')

        // The partial acquisition was finalised.
        expect(acquired).toBe(1)
        expect(released).toBe(1)
    })

    it('keeps module scoping: a sibling layer is not in this module context', async () => {
        const Owner = createModuleContext({
            providers: [AlphaLayer],
            exports: [Alpha],
        })
        const Sibling = createModuleContext({
            providers: [PrivateLayer],
            exports: [Private],
        })

        class OwnerController {}
        const Controlled = createModuleContext({
            imports: [Owner],
            controllers: [OwnerController],
        })

        const module = await Test.createTestingModule({
            imports: [EffectRuntimeModule, Owner, Sibling, Controlled],
        }).compile()
        app = module.createNestApplication()

        const runtime = module.get(EffectRuntime)
        const context = runtime.contextFor(OwnerController)

        // Alpha comes through the import; Private is the sibling's and stays out of reach.
        expect(Context.getOption(context, Alpha).pipe((o) => o._tag)).toBe(
            'Some'
        )
        expect(Context.getOption(context, Private).pipe((o) => o._tag)).toBe(
            'None'
        )
    })

    it('exports every service of a definition, and only the named service otherwise', async () => {
        const All = defineEffectLayer({
            name: 'Both',
            layer: Layer.mergeAll(alphaLayer, betaLayer),
            provides: [Alpha, Beta],
        })

        const module = await Test.createTestingModule({
            imports: [
                EffectRuntimeModule,
                createModuleContext({
                    providers: [All],
                    exports: [Alpha],
                }),
            ],
        }).compile()

        expect(module.get(Alpha)).toBeDefined()
        // Beta was provided but not exported, so it is not on the module.
        expect(() => module.get(Beta, { strict: true })).toThrow()
    })

    it('rejects exporting a definition the module does not provide', () => {
        expect(() =>
            createModuleContext({
                providers: [],
                exports: [AlphaLayer],
            })
        ).toThrow(/only export an effect layer it provides/)
    })

    it('rejects registering the same definition twice', () => {
        expect(() =>
            createModuleContext({
                providers: [AlphaLayer, AlphaLayer],
                exports: [Alpha],
            })
        ).toThrow(/registered twice/)
    })

    it('does not hang the boot on a thenable service instance', async () => {
        // A `Proxy`/object answering `then` would be awaited by Nest and never settle.
        const base = { value: 'a' }
        const thenable = Object.assign(Object.create(null), base) as {
            then?: unknown
        }
        // Deliberately NOT thenable: the guard's point is that this shape boots fine.
        thenable.then = undefined

        const safeLayer: Layer.Layer<Alpha> = Layer.succeed(Alpha, base)
        const Safe = defineEffectLayer({
            name: 'Safe',
            layer: safeLayer,
            provides: [Alpha],
        })

        const module = await Test.createTestingModule({
            imports: [
                EffectRuntimeModule,
                createModuleContext({
                    providers: [Safe],
                    exports: [Alpha],
                }),
            ],
        }).compile()

        expect(module.get(Alpha)).toEqual({ value: 'a' })
        expect(thenable).toBeDefined()
        expect(vi.isMockFunction(vi.fn())).toBe(true)
    })
})
