import { Cause, Context, Effect, Exit, Layer, Option, Scope } from 'effect'

import type { AnyEffectLayer, AnyServiceKey } from '@n0safe-labs/effect-core'

import { EffectRuntime } from './effect-runtime/effect-runtime'

import type { FactoryProvider, InjectionToken } from '@nestjs/common'

/** What the holder provider resolves to. Never a Context key, so `EffectRuntime.buildScope` ignores it. */
export type EffectLayerHandle = {
    readonly name: string
    readonly context: Context.Context<unknown>
}

/**
 * Type-only brand carrying a holder's construction requirements, read by `RequirementsOf`.
 *
 * Declared, never assigned: nothing exists at runtime, which is why the type below is `?`.
 */
export declare const LayerRequirementsOf: unique symbol

export type LayerHolderProvider<D extends AnyEffectLayer> =
    FactoryProvider<EffectLayerHandle> & {
        readonly provide: symbol
        readonly [LayerRequirementsOf]?: D
    }

export type LayerServiceProvider<K extends AnyServiceKey> = FactoryProvider & {
    readonly provide: K
}

type ServiceProviders<P extends readonly AnyServiceKey[]> = {
    readonly [I in keyof P]: LayerServiceProvider<P[I]>
}

/**
 * One holder token per definition.
 *
 * A `WeakMap` keyed by the definition, not by its name: registering the same definition in two modules
 * must produce two module-local holders (two builds), and a name collision between packages must not
 * merge two unrelated layers.
 */
const holders = new WeakMap<AnyEffectLayer, symbol>()

export function layerHolderToken(definition: AnyEffectLayer): symbol {
    const existing = holders.get(definition)
    if (existing !== undefined) return existing

    const token = Symbol(`effect-layer:${definition.name}`)
    holders.set(definition, token)
    return token
}

/**
 * One definition expanded into the Nest providers that realise it.
 *
 * The holder BUILDS the layer: Nest injects `EffectRuntime` plus every service in `requires`, the layer
 * is built over exactly those in a fresh `Scope`, and the built context is returned. One provider per
 * service then reads its instance out of that context, which is what makes `@Inject(K)` and
 * `yield* K` the same object.
 *
 * WHY THE REQUIREMENTS ARE `inject`
 * A layer that needs `DockerEngine` must be built in dependency order, and only Nest knows that order.
 * Injecting the requirements makes Nest resolve them from what the owning module can see — its own
 * providers, its imports' exports, the globals — and a missing one fails the boot with Nest's own
 * message naming the token, instead of a runtime `Service not found`.
 *
 * WHY NOT A `ManagedRuntime` PER MODULE
 * Only a built `Context` and a `Scope` to close are needed, and the app runtime already exists. A
 * second runtime per module would duplicate fiber refs and memo maps for nothing.
 */
export function effectLayerProviders<D extends AnyEffectLayer>(
    definition: D
): {
    readonly providers: readonly [
        LayerHolderProvider<D>,
        ...ServiceProviders<D['provides']>,
    ]
    readonly exports: D['provides']
} {
    const token = layerHolderToken(definition)

    const holder: LayerHolderProvider<D> = {
        provide: token,
        inject: [
            EffectRuntime,
            ...(definition.requires as unknown as readonly InjectionToken[]),
        ],
        useFactory: async (
            runtime: EffectRuntime,
            ...supplied: unknown[]
        ): Promise<EffectLayerHandle> => {
            // The requirements, in the order `requires` declared them, as a context the layer is built over.
            const suppliedContext = definition.requires.reduce<
                Context.Context<unknown>
            >(
                (acc, key, index) =>
                    Context.add(acc, key as never, supplied[index] as never),
                Context.empty() as Context.Context<unknown>
            )

            const scope = Scope.makeUnsafe()
            const exit = await Effect.runPromiseExit(
                Layer.buildWithScope(
                    Layer.provide(
                        definition.layer,
                        Layer.succeedContext(suppliedContext)
                    ),
                    scope
                )
            )

            if (Exit.isFailure(exit)) {
                // Close what the partial build acquired before surfacing the original failure.
                await Effect.runPromise(Scope.close(scope, exit))
                throw Cause.squash(exit.cause)
            }

            // Presence only: a built context also holds internal keys (for example
            // `effect/Layer/CurrentMemoMap`), so a size check would be wrong.
            const missing = definition.provides.filter((key) =>
                Option.isNone(Context.getOption(exit.value, key))
            )
            if (missing.length > 0) {
                await Effect.runPromise(Scope.close(scope, Exit.void))
                throw new Error(
                    `${definition.name}: the layer did not build ${missing
                        .map((key) => key.key)
                        .join(', ')}`
                )
            }

            // Disposal is the runtime's job: it closes every adopted scope in reverse build order.
            runtime.adoptLayerScope(definition.name, scope)

            return {
                name: definition.name,
                context: exit.value as Context.Context<unknown>,
            }
        },
    }

    const services = definition.provides.map((key) => ({
        provide: key,
        inject: [token],
        useFactory: (handle: EffectLayerHandle) =>
            Context.get(handle.context, key as never),
    }))

    return {
        providers: [holder, ...services] as never,
        exports: definition.provides,
    }
}
