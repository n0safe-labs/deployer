import type { Ambient } from '@n0safe-labs/effect-core'

import type { Context, Effect } from 'effect'

/**
 * Builds the `'effect/context'` slice of an oRPC handler context.
 *
 * ```ts
 * const context = effectContext(
 *   Context.empty().pipe(Context.add(HealthService, service)),
 * );
 * await callProcedure(controller.check(), {}, context);
 * ```
 */
export function effectContext<Services>(context: Context.Context<Services>) {
    return { 'effect/context': context }
}

/** The `R` one shape member carries: its Effect's requirements, or those of the Effect it returns. */
type RequiresOf<V> =
    V extends Effect.Effect<unknown, unknown, infer R>
        ? R
        : V extends (
                ...args: never[]
            ) => Effect.Effect<unknown, unknown, infer R>
          ? R
          : never

/**
 * Compile-time proof that a service shape leaves nothing but `Ambient` open in `R`.
 *
 * `true` when every member's requirements are already satisfied, otherwise the leaking members mapped to what they
 * leak — so the type error names the port instead of collapsing to `never`:
 *
 * ```ts
 * type _Clean = Expect<AssertNoLeak<ScopeResolverShape> extends true ? true : never>
 * ```
 *
 * A service that yields a repository or a database in `R` is a wiring mistake, not a feature: the layer owns those, and
 * a caller must never have to provide them (`EFF-183`, `EFF-185`).
 */
export type AssertNoLeak<Shape, Allowed = Ambient> = [
    Exclude<{ [K in keyof Shape]: RequiresOf<Shape[K]> }[keyof Shape], Allowed>,
] extends [never]
    ? true
    : {
          readonly [
              K in keyof Shape as [
                  Exclude<RequiresOf<Shape[K]>, Allowed>,
              ] extends [never]
                  ? never
                  : K
          ]: Exclude<RequiresOf<Shape[K]>, Allowed>
      }

/** One provider the smoke test could not vouch for: its token and why. */
export interface DiSmokeFailure {
    readonly token: unknown
    readonly reason: string
}

/** The parts of a compiled Nest module this harness reads; checked at runtime, so callers pass the module itself. */
interface CompiledModule {
    readonly container?: {
        readonly getModules?: () => ReadonlyMap<string, NestModuleGraph>
    }
}

interface NestModuleGraph {
    readonly metatype?: { readonly name?: string }
    readonly providers: ReadonlyMap<unknown, InstanceWrapperShape> | null
}

/** The fields of Nest's `InstanceWrapper` this harness reads. */
interface InstanceWrapperShape {
    readonly instance?: unknown
    readonly metatype?: unknown
    /** Set by Nest's instance loader when it constructed the provider from its type. */
    readonly initTime?: unknown
}

/** Every provider in a compiled module's graph, imports included, deduplicated by token. */
function providersOf(
    modules: ReadonlyMap<string, NestModuleGraph>
): ReadonlyMap<unknown, InstanceWrapperShape> {
    const providers = new Map<unknown, InstanceWrapperShape>()

    for (const module of modules.values())
        for (const [token, wrapper] of module.providers ?? [])
            providers.set(token, wrapper)

    return providers
}

/**
 * DI smoke test: every provider of a compiled module constructs.
 *
 * `compile()` already fails on a provider whose *declared* dependency is missing. What it cannot see is the
 * `PushService` bug: a class with constructor parameters and no `@Injectable()` carries no `design:paramtypes`, so Nest
 * injects nothing and the instance is broken while looking fine. That case is reported here by comparing the
 * constructor's arity with the metadata Nest reads.
 *
 * ```ts
 * const module = await Test.createTestingModule({ imports: [AppModule] }).compile()
 * expect(assertEveryProviderResolves(module)).toEqual([])
 * ```
 */
export function assertEveryProviderResolves(
    moduleRef: unknown
): readonly DiSmokeFailure[] {
    const modules = (moduleRef as CompiledModule).container?.getModules?.()
    if (modules === undefined)
        return [
            {
                token: moduleRef,
                reason: 'not a compiled Nest module: pass Test.createTestingModule(...).compile()',
            },
        ]

    const failures: DiSmokeFailure[] = []

    for (const [token, wrapper] of providersOf(modules)) {
        if (wrapper.instance === undefined) {
            failures.push({
                token,
                reason: 'provider was never instantiated',
            })
            continue
        }

        // Only a provider Nest constructed from its type has `initTime`; a factory or an internal has none, and its
        // token's arity says nothing about what was injected.
        if (
            wrapper.initTime === undefined ||
            typeof token !== 'function' ||
            wrapper.metatype !== token ||
            token.length === 0
        )
            continue

        if (
            (
                Reflect as {
                    getMetadata?: (key: string, target: object) => unknown
                }
            ).getMetadata?.('design:paramtypes', token) === undefined
        ) {
            failures.push({
                token,
                reason: `declares ${String(token.length)} constructor parameter(s) but has no @Injectable() metadata: Nest injected nothing`,
            })
        }
    }

    return failures
}
