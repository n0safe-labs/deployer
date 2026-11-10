import { Context, Effect, Layer } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
    defineEffectLayer,
    isEffectLayer,
    type EffectLayerRequirements,
    type EffectLayerSuccess,
} from './effect-layer'

class Engine extends Context.Service<Engine, { readonly id: number }>()(
    'test/Engine'
) {}
class Alpha extends Context.Service<Alpha, { readonly a: number }>()(
    'test/Alpha'
) {}
class Beta extends Context.Service<Beta, { readonly b: string }>()(
    'test/Beta'
) {}
class Private extends Context.Service<Private, { readonly p: true }>()(
    'test/Private'
) {}

const engineLayer = Layer.succeed(Engine, { id: 1 })

/**
 * Needs the engine to be BUILT, so `Engine` lands in `Layer.Services`. A `Context.Service` is itself
 * an Effect that yields its instance, which is what makes the requirement appear.
 */
const alphaLayer = Layer.effect(
    Alpha,
    Effect.map(Engine, () => ({ a: 1 }))
)

/** No construction requirement. */
const betaLayer = Layer.succeed(Beta, { b: 'x' })

const closedLayer = Layer.merge(alphaLayer, betaLayer).pipe(
    Layer.provide(engineLayer)
)

describe('defineEffectLayer', () => {
    it('accepts exactly the services the layer builds', () => {
        const def = defineEffectLayer({
            name: 'Closed',
            layer: closedLayer,
            // `provide` discharged the engine, so the built layer provides both and requires nothing.
            provides: [Alpha, Beta],
        })

        expect(def.name).toBe('Closed')
        expect(def.provides).toEqual([Alpha, Beta])
        expect(def.requires).toEqual([])
        expectTypeOf<EffectLayerSuccess<typeof def>>().toEqualTypeOf<
            Alpha | Beta
        >()
        expectTypeOf<
            EffectLayerRequirements<typeof def>
        >().toEqualTypeOf<never>()
    })

    it('accepts a layer that needs a service to be built', () => {
        const def = defineEffectLayer({
            name: 'Open',
            layer: alphaLayer,
            provides: [Alpha],
            requires: [Engine],
        })

        expect(def.requires).toEqual([Engine])
        expectTypeOf<
            EffectLayerRequirements<typeof def>
        >().toEqualTypeOf<Engine>()
    })

    it('omits `requires` when the layer needs nothing', () => {
        const def = defineEffectLayer({
            name: 'Beta',
            layer: betaLayer,
            provides: [Beta],
        })

        expect(def.requires).toEqual([])
    })

    it('rejects a `provides` that omits a service the layer builds', () => {
        // @ts-expect-error provides must list exactly what the layer builds
        defineEffectLayer({
            name: 'Missing',
            layer: closedLayer,
            provides: [Alpha],
        })
    })

    it('rejects a `provides` that names a service the layer does not build', () => {
        // @ts-expect-error provides must list exactly what the layer builds
        defineEffectLayer({
            name: 'Extra',
            layer: closedLayer,
            provides: [Alpha, Beta, Private],
        })
    })

    it('rejects a `requires` that omits a construction dependency', () => {
        // @ts-expect-error requires must list exactly what the layer needs to build
        defineEffectLayer({
            name: 'MissingReq',
            layer: alphaLayer,
            provides: [Alpha],
            requires: [],
        })
    })

    it('rejects a `requires` that names something the layer does not need', () => {
        // @ts-expect-error requires must list exactly what the layer needs to build
        defineEffectLayer({
            name: 'ExtraReq',
            layer: betaLayer,
            provides: [Beta],
            requires: [Engine],
        })
    })

    it('lists a provideMerge sibling in `provides` and not in `requires`', () => {
        const merged = Layer.provideMerge(betaLayer, alphaLayer)

        const def = defineEffectLayer({
            name: 'Merged',
            layer: merged,
            provides: [Alpha, Beta],
            requires: [Engine],
        })

        // The sibling is BUILT by this layer, so it is provided, not required.
        expect(def.provides).toContain(Beta)
        expect(def.requires).toEqual([Engine])
        expectTypeOf<EffectLayerSuccess<typeof def>>().toEqualTypeOf<
            Alpha | Beta
        >()
    })
})

describe('isEffectLayer', () => {
    it('recognises a definition', () => {
        expect(
            isEffectLayer(
                defineEffectLayer({
                    name: 'B',
                    layer: betaLayer,
                    provides: [Beta],
                })
            )
        ).toBe(true)
    })

    it('rejects a Layer, a class, a provider object and nullish values', () => {
        expect(isEffectLayer(betaLayer)).toBe(false)
        expect(isEffectLayer(Beta)).toBe(false)
        expect(isEffectLayer({ provide: Beta, useValue: {} })).toBe(false)
        expect(isEffectLayer(null)).toBe(false)
        expect(isEffectLayer(undefined)).toBe(false)
    })
})
