/* eslint-disable @typescript-eslint/no-explicit-any -- a `Layer`'s parameters are INVARIANT, so the
   only way to write "any layer" or "any service key" is `any`. There is no `unknown` form: it makes
   the target unassignable. Every use here is type-level; no runtime signature is erased by it. */
import type { Context, Layer } from 'effect'

/**
 * Brand that `@deployer/nest-effect` recognises.
 *
 * `Symbol.for` rather than `Symbol()`: a host may resolve two copies of this package (a workspace
 * link and a nested install), and a `Symbol()` would make the copies disagree about what a
 * definition is.
 */
export const EffectLayerTypeId: unique symbol = Symbol.for(
    '@deployer/effect-core/EffectLayer'
)
export type EffectLayerTypeId = typeof EffectLayerTypeId

/** Any Effect service key. A `Context.Service` class is one. */
export type AnyServiceKey = Context.Key<any, any>

type IdentifierOf<K> = K extends Context.Key<infer I, any> ? I : never

/**
 * `Exclude`, but never `any`.
 *
 * A `Layer<any, any, any>` reports `unknown` for its success and services, and `Exclude<unknown, X>`
 * is `unknown` — which prints as `any` in an error and tells a reader nothing. Collapsing `unknown`
 * first keeps the reported difference a real list of services.
 */
type ExcludeKnown<A, B> = unknown extends A ? Exclude<never, B> : Exclude<A, B>

/** Mutual assignability: `true` only when `A` and `B` are the same type. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/**
 * A package's `Layer`, plus the runtime keys a host needs in order to wire it.
 *
 * WHY THE TWO TUPLES EXIST
 * Types are erased at runtime, and a host (Nest, a worker, a test harness) needs the service keys as
 * VALUES: the ones to register, and the ones to inject so that construction happens in dependency
 * order. `provides` and `requires` are those lists. `defineEffectLayer` checks them against the
 * layer's own `Layer.Success` / `Layer.Services`, in both directions, so the metadata cannot drift
 * from the layer it describes — a missing or extra key is a compile error, not a boot failure.
 *
 * WHY `requires` IS NOT FORBIDDEN
 * A layer that needs `DockerEngine` at construction is normal; the engine lives in another module and
 * is resolved by the host. Forbidding it would push every such layer into a service locator.
 */
export interface EffectLayer<
    ROut,
    E,
    RIn,
    P extends readonly AnyServiceKey[] = readonly AnyServiceKey[],
    Q extends readonly AnyServiceKey[] = readonly AnyServiceKey[],
> {
    readonly [EffectLayerTypeId]: EffectLayerTypeId
    /** Diagnostics, and the description of the host's holder token. */
    readonly name: string
    readonly layer: Layer.Layer<ROut, E, RIn>
    /** Exactly `Layer.Success<layer>`. */
    readonly provides: P
    /** Exactly `Layer.Services<layer>`: what the host must supply in order to build it. */
    readonly requires: Q
}

export type AnyEffectLayer = EffectLayer<any, any, any>

/** The services a definition builds. */
export type EffectLayerSuccess<D> =
    D extends EffectLayer<infer ROut, any, any, any, any> ? ROut : never

/** What a definition needs in order to be built. */
export type EffectLayerRequirements<D> =
    D extends EffectLayer<any, any, infer RIn, any, any> ? RIn : never

/**
 * A readable compile error naming what is missing or extra.
 *
 * `provides` and `requires` are checked with `Same<…> extends false`, so the error is a property
 * whose NAME is the rule and whose value lists both directions — the compiler prints it as
 * `'provides must list exactly what the layer builds': { missing: …; extra: … }`.
 */
type CheckedProvides<
    L extends Layer.Layer<any, any, any>,
    P extends readonly AnyServiceKey[],
> =
    Same<IdentifierOf<P[number]>, Layer.Success<L>> extends true
        ? unknown
        : {
              readonly 'provides must list exactly what the layer builds': {
                  readonly missing: ExcludeKnown<
                      Layer.Success<L>,
                      IdentifierOf<P[number]>
                  >
                  readonly extra: ExcludeKnown<
                      IdentifierOf<P[number]>,
                      Layer.Success<L>
                  >
              }
          }

type CheckedRequires<
    L extends Layer.Layer<any, any, any>,
    Q extends readonly AnyServiceKey[],
> =
    Same<IdentifierOf<Q[number]>, Layer.Services<L>> extends true
        ? unknown
        : {
              readonly 'requires must list exactly what the layer needs to build': {
                  readonly missing: ExcludeKnown<
                      Layer.Services<L>,
                      IdentifierOf<Q[number]>
                  >
                  readonly extra: ExcludeKnown<
                      IdentifierOf<Q[number]>,
                      Layer.Services<L>
                  >
              }
          }

/** Both directions of both lists. Split only so the compiler reports the FIRST failure. */
type Checked<
    L extends Layer.Layer<any, any, any>,
    P extends readonly AnyServiceKey[],
    Q extends readonly AnyServiceKey[],
> = CheckedProvides<L, P> & CheckedRequires<L, Q>

/**
 * Declares a package's Layer as one value a host can register.
 *
 * ```ts
 * export const SwarmLayer = defineEffectLayer({
 *     name: 'Swarm',
 *     layer: SwarmLive,
 *     provides: [SwarmCluster, SwarmFleet],
 *     requires: [DockerEngine],
 * })
 * ```
 *
 * `requires` may be omitted when the layer needs nothing to be built.
 */
export function defineEffectLayer<
    const L extends Layer.Layer<any, any, any>,
    const P extends readonly AnyServiceKey[],
    const Q extends readonly AnyServiceKey[] = [],
>(
    definition: {
        readonly name: string
        readonly layer: L
        readonly provides: P
        readonly requires?: Q
        // The intersection is what REPORTS a mismatch, and it must stay on the parameter: a check on
        // the return type is never validated (a `as` cast is not assignment-checked), and a defaulted
        // type parameter is never inferred, so neither reports anything.
        //
        // `L` is inferred from `layer` ALONE because `Checked` is applied to the already-fixed `L`
        // through `NoInfer`; without it the check's own constraint would widen `L`.
    } & Checked<NoInfer<L>, P, Q>
): EffectLayer<Layer.Success<L>, Layer.Error<L>, Layer.Services<L>, P, Q> {
    return Object.freeze({
        [EffectLayerTypeId]: EffectLayerTypeId,
        name: definition.name,
        layer: definition.layer,
        provides: definition.provides,
        requires: (definition.requires ?? []) as unknown as Q,
    }) as EffectLayer<Layer.Success<L>, Layer.Error<L>, Layer.Services<L>, P, Q>
}

/** Whether a value is a definition rather than a plain `Layer`, a class or a provider object. */
export function isEffectLayer(value: unknown): value is AnyEffectLayer {
    return (
        typeof value === 'object' &&
        value !== null &&
        EffectLayerTypeId in value
    )
}
/* eslint-enable @typescript-eslint/no-explicit-any */
