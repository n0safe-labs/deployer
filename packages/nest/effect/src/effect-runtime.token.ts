/**
 * @deprecated Nothing injects this any more.
 *
 * A contributed Layer was untyped (`readonly unknown[]`), erased module scoping and had a `Promise`
 * bug in `appContext()`. Packages declare an `EffectLayer` and a module registers it with
 * `providers: [XLayer]` instead — see `effectLayerProviders`.
 *
 * The symbol is kept for one release so a stale import fails loudly at compile time rather than
 * silently resolving to `undefined`.
 */
export const EFFECT_RUNTIME_LAYERS = Symbol('effect/runtime-layers')
