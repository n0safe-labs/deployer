/**
 * Query invalidation on mutation success, without hooks.
 *
 * Drop-in chaining for oRPC TanStack Query leaves: a configured mutation
 * invalidates its queries first, then the caller's own `onSuccess` runs.
 *
 * Usage (flat record — the leaves, not the nested `orpc` root):
 *
 * ```ts
 * const endpoints = {
 *     list: orpc.backups.list,
 *     detail: orpc.backups.detail,
 *     create: orpc.backups.create,
 * }
 * const invalidations = defineInvalidations(endpoints, {
 *     // `input` is the mutation variables (typed `unknown`; cast as needed),
 *     // `keys` is the dual key record described below.
 *     create: ({ keys }) => [keys.list(), keys.detail({ input: someInput })],
 * })
 * const backups = wrapWithInvalidations(endpoints, invalidations, queryClient)
 * const options = backups.create.mutationOptions({ onSuccess: onCreated })
 * ```
 *
 * The nested `orpc` root will NOT work as `endpoints`: namespace nodes are
 * proxies whose children vanish on spread. Flatten the leaves first, as
 * above. Leaves must expose their utils as bound own properties (oRPC's
 * `ProcedureUtils` do, via `bindMethods`), because entries are built with
 * `{ ...leaf }`.
 *
 * The `keys` record passed to each config function (built fresh on every
 * success call, originals never mutated) is dual:
 *
 * - callable — `keys.list()` / `keys.detail({ input })` invoke that
 *   endpoint's `queryKey` (no arg / the given arg), falling back to its
 *   `key(arg?)` when there is no `queryKey`. If an endpoint has neither,
 *   calling its entry throws a `TypeError` — only when called.
 * - property-carrying — the original utils are copied onto the callable,
 *   so `keys.list.queryKey({ input })`, `keys.list.key()` and
 *   `keys.list.queryOptions(...)` also work.
 *
 * Decisions, all deliberate:
 *
 * - Config returning `null` / `undefined` / a non-array is treated as `[]`.
 * - A config function (or a synchronously throwing `invalidateQueries`)
 *   throws before the user's `onSuccess` runs; the error propagates.
 * - `invalidateQueries` is fire-and-forget: called synchronously in
 *   order, never awaited. A returned promise gets a noop `catch`, so a
 *   rejection cannot become an unhandled rejection or block `onSuccess`.
 *
 * Correction audit: checked `@deployer/orpc-utils` (`packages/transport/orpc`,
 * exports `./hooks` + `hooks/invalidation/*`). Its existing helpers —
 * `createProcedureInvalidator` (`hooks/invalidation.ts`),
 * `invalidateProcedure` / `getProcedureQueryKey`
 * (`hooks/invalidation/query-key.ts`), `autoInvalidate` + `commonPatterns`
 * (`auto.ts` / `patterns.ts`), and `defineInvalidations`
 * (`hooks/generate-hooks.ts`) — are name-based, awaited and hook-coupled,
 * and the `./hooks` barrel has no index, so none is a drop-in for this
 * flat-record, dual-keys, synchronous fire-and-forget contract. This module
 * therefore remains built only on `@orpc/tanstack-query` leaf procedure
 * utils (`key` / `queryKey` / `queryOptions` / `mutationOptions` / `call`)
 * plus TanStack's `QueryClient`, with no new dependencies.
 *
 * Exports: `defineInvalidations`, `wrapWithInvalidations`,
 * `dedupeQueryKeys`, `withInvalidationOnSuccess`, and the types
 * `LeafLike`, `QueryClientLike`, `DualKey`, `KeysOf`,
 * `InvalidationContext`, `InvalidationFn`, `InvalidationConfig`,
 * `MutationOnSuccess`, `InvalidationOnSuccessHandler`,
 * `LeafMutationData`, `MutationOptionsLike`, `EnhancedLeaf`,
 * `EnhancedEndpoints`.
 */

import type { QueryKey } from '@tanstack/react-query'

/**
 * Minimal structural shape of an oRPC leaf utils object. Every member is
 * optional so plain-object fakes qualify; method syntax keeps real
 * `ProcedureUtils` (generic, variadic) assignable under strict checks.
 */
export interface LeafLike {
    queryKey?(arg?: unknown): QueryKey
    key?(arg?: unknown): QueryKey
    queryOptions?(...args: unknown[]): unknown
    mutationOptions?(...args: unknown[]): unknown
    call?(...args: unknown[]): unknown
}

/** The slice of TanStack's `QueryClient` used here. `.invalidateQueries` may return anything. */
export interface QueryClientLike {
    invalidateQueries(filters: { queryKey: QueryKey }): unknown
}

/**
 * One dual `keys` entry: the leaf's own utils, callable as a query-key
 * function. The callable forwards its argument verbatim — to `queryKey`
 * when present, else to `key`, else it throws a `TypeError` when called.
 */
export type DualKey<Leaf extends LeafLike> = Leaf &
    ((arg?: unknown) => QueryKey)

/** The dual `keys` record over every endpoint in a flat record. */
export type KeysOf<Endpoints extends Record<string, LeafLike>> = {
    [Name in keyof Endpoints]: DualKey<Endpoints[Name]>
}

/** Argument to a configured mutation's `onSuccess`: TanStack's `(data, variables, context?)`. */
export type MutationOnSuccess<TData = unknown, TVariables = unknown> = (
    data: TData,
    variables: TVariables,
    ...rest: unknown[]
) => unknown

/** The chained handler: invalidates first, then forwards every argument to the user's. */
export type InvalidationOnSuccessHandler<
    TData = unknown,
    TVariables = unknown,
> = (data: TData, variables: TVariables, ...rest: unknown[]) => void

/**
 * The mutation `data` type of a leaf, derived from the `onSuccess` of its
 * `mutationOptions` result (the first parameter). Falls back to `unknown`
 * when the leaf has no `mutationOptions`, its result has no callable
 * `onSuccess`, or that handler takes no parameters.
 */
export type LeafMutationData<Leaf> = Leaf extends {
    mutationOptions: (...args: infer _Args) => infer Result
}
    ? Result extends { onSuccess?: infer OnSuccess }
        ? NonNullable<OnSuccess> extends (...args: infer Params) => unknown
            ? Params extends [infer TData, ...unknown[]]
                ? TData
                : unknown
            : unknown
        : unknown
    : unknown

/** Fallback mutation-options shape, used only when a leaf lacks `mutationOptions`. */
export interface MutationOptionsLike {
    onSuccess?: MutationOnSuccess | undefined
    [key: string]: unknown
}

/** Context handed to an invalidation config function at success time. */
export interface InvalidationContext<
    Endpoints extends Record<string, LeafLike>,
> {
    /** The mutation variables. */
    input: unknown
    /** Dual key record over ALL endpoints (see the module doc). */
    keys: KeysOf<Endpoints>
}

/**
 * One endpoint's invalidation config. Returning `null` / `undefined` is
 * tolerated as "invalidate nothing"; see the module doc for throw policy.
 */
export type InvalidationFn<Endpoints extends Record<string, LeafLike>> = (
    ctx: InvalidationContext<Endpoints>
) => readonly QueryKey[] | null | undefined

/** Per-endpoint invalidation config; endpoints absent here stay unconfigured. */
export type InvalidationConfig<Endpoints extends Record<string, LeafLike>> =
    Partial<Record<keyof Endpoints, InvalidationFn<Endpoints>>>

/**
 * A leaf after wrapping — for every entry, configured or not, both added
 * members are always present. `mutationOptions` keeps the leaf's own
 * signature when it has one, and is the documented fallback shape when
 * it does not. Unconfigured entries pass through: `mutationOptions` is
 * the leaf's own function when present, and `withInvalidationOnSuccess`
 * only forwards to the user's handler without invalidating.
 */
export type EnhancedLeaf<Leaf extends LeafLike> = Omit<
    Leaf,
    'mutationOptions' | 'withInvalidationOnSuccess'
> & {
    // Generic over the data the handler will actually receive: composite
    // mutations reuse a leaf's invalidation handler but transform its
    // result, so their `data` differs from `LeafMutationData<Leaf>`; the
    // default keeps the leaf-typed inference for direct leaf use.
    withInvalidationOnSuccess<TData = LeafMutationData<Leaf>>(
        userOnSuccess?: MutationOnSuccess<TData>
    ): InvalidationOnSuccessHandler<TData>
    mutationOptions: Leaf extends {
        mutationOptions: (...args: infer Args) => infer Result
    }
        ? (...args: Args) => Result
        : (opts?: MutationOptionsLike) => MutationOptionsLike
}

/** A flat endpoints record after wrapping. */
export type EnhancedEndpoints<Endpoints extends Record<string, LeafLike>> = {
    [Name in keyof Endpoints]: EnhancedLeaf<Endpoints[Name]>
}

/**
 * Dedupe query keys by `JSON.stringify`, preserving first-seen order.
 * `null` / `undefined` in, `[]` out. Assumes serializable keys (a TanStack
 * requirement anyway); circular keys throw from `JSON.stringify`.
 */
export function dedupeQueryKeys(
    queryKeys: readonly QueryKey[] | null | undefined
): QueryKey[] {
    if (queryKeys === null || queryKeys === undefined) {
        return []
    }
    const seen = new Set<string>()
    const deduped: QueryKey[] = []
    for (const queryKey of queryKeys) {
        const id = JSON.stringify(queryKey)
        if (!seen.has(id)) {
            seen.add(id)
            deduped.push(queryKey)
        }
    }
    return deduped
}

/**
 * Type the invalidation config against a flat endpoints record. Identity
 * at runtime: `endpoints` anchors inference for `keys` and the config
 * keys, so a config entry for a missing endpoint is a compile error.
 */
export function defineInvalidations<Endpoints extends Record<string, LeafLike>>(
    endpoints: Endpoints,
    config: InvalidationConfig<Endpoints>
): InvalidationConfig<Endpoints> {
    return config
}

function buildKeys<Endpoints extends Record<string, LeafLike>>(
    endpoints: Endpoints
): KeysOf<Endpoints> {
    const keys: Record<string, unknown> = {}
    for (const [name, leaf] of Object.entries(endpoints)) {
        const source: LeafLike = leaf
        const dual = Object.assign((arg?: unknown): QueryKey => {
            if (typeof source.queryKey === 'function') {
                return arg === undefined
                    ? source.queryKey()
                    : source.queryKey(arg)
            }
            if (typeof source.key === 'function') {
                return arg === undefined ? source.key() : source.key(arg)
            }
            throw new TypeError(
                `Endpoint "${name}" has neither queryKey nor key, ` +
                    'so no query key can be built for it.'
            )
        }, source)
        keys[name] = dual
    }
    return keys as unknown as KeysOf<Endpoints>
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        'then' in value &&
        typeof (value as { then?: unknown }).then === 'function'
    )
}

/**
 * Wrap a flat endpoints record so configured mutations invalidate on
 * success. Each entry is `{ ...leaf }` (bound utils spread; the original
 * record is never mutated).
 *
 * Configured entries gain `withInvalidationOnSuccess(userOnSuccess?)` —
 * invalidate (deduped, in order, fire-and-forget), then call the user's
 * handler with every argument — and a `mutationOptions` that chains
 * through it: the leaf's own `mutationOptions` when present, else a
 * fallback returning `{ ...opts, onSuccess: chained }` with all other
 * options (e.g. `context`) preserved.
 *
 * Unconfigured entries also gain both members: `withInvalidationOnSuccess`
 * only forwards every argument to the user's handler (never touching the
 * query client), and `mutationOptions` is the leaf's own function
 * reference, never wrapped, when the leaf has one — else the same
 * fallback shape with a user-only chained `onSuccess`.
 */
export function wrapWithInvalidations<
    Endpoints extends Record<string, LeafLike>,
>(
    endpoints: Endpoints,
    invalidations: InvalidationConfig<Endpoints>,
    queryClient: QueryClientLike
): EnhancedEndpoints<Endpoints> {
    const enhanced: Record<string, unknown> = {}
    for (const [name, leaf] of Object.entries(endpoints)) {
        const source: LeafLike = leaf
        const configFn = invalidations[name as keyof Endpoints]
        if (typeof configFn !== 'function') {
            const withInvalidationOnSuccess = (
                userOnSuccess?: MutationOnSuccess
            ): InvalidationOnSuccessHandler => {
                return (
                    data: unknown,
                    variables: unknown,
                    ...rest: unknown[]
                ) => {
                    if (typeof userOnSuccess === 'function') {
                        userOnSuccess(data, variables, ...rest)
                    }
                }
            }
            if (typeof source.mutationOptions === 'function') {
                // Keep the leaf's own function reference unwrapped.
                enhanced[name] = { ...source, withInvalidationOnSuccess }
            } else {
                enhanced[name] = {
                    ...source,
                    withInvalidationOnSuccess,
                    mutationOptions: (opts?: MutationOptionsLike) => ({
                        ...opts,
                        onSuccess: withInvalidationOnSuccess(
                            typeof opts?.onSuccess === 'function'
                                ? opts.onSuccess
                                : undefined
                        ),
                    }),
                }
            }
            continue
        }
        const withInvalidationOnSuccess = (
            userOnSuccess?: MutationOnSuccess
        ): InvalidationOnSuccessHandler => {
            return (data: unknown, variables: unknown, ...rest: unknown[]) => {
                const keys = buildKeys(endpoints)
                const configured = configFn({ input: variables, keys })
                const queryKeys = dedupeQueryKeys(
                    Array.isArray(configured) ? configured : undefined
                )
                for (const queryKey of queryKeys) {
                    const result = queryClient.invalidateQueries({ queryKey })
                    if (isPromiseLike(result)) {
                        void Promise.resolve(result).catch(() => undefined)
                    }
                }
                if (typeof userOnSuccess === 'function') {
                    userOnSuccess(data, variables, ...rest)
                }
            }
        }
        const mutationOptions = (...args: unknown[]) => {
            const firstArg: unknown = args[0]
            const opts: MutationOptionsLike =
                typeof firstArg === 'object' && firstArg !== null
                    ? (firstArg as MutationOptionsLike)
                    : {}
            const userOnSuccess = opts.onSuccess
            const chained = withInvalidationOnSuccess(
                typeof userOnSuccess === 'function' ? userOnSuccess : undefined
            )
            if (typeof source.mutationOptions === 'function') {
                return source.mutationOptions(
                    { ...opts, onSuccess: chained },
                    ...args.slice(1)
                )
            }
            return { ...opts, onSuccess: chained }
        }
        enhanced[name] = {
            ...source,
            withInvalidationOnSuccess,
            mutationOptions,
        }
    }
    return enhanced as unknown as EnhancedEndpoints<Endpoints>
}

/**
 * Standalone invalidation chaining for mutations that are not oRPC leaves
 * (e.g. BetterAuth or other raw mutations): the trio
 * (`wrapWithInvalidations` / `EnhancedLeaf.withInvalidationOnSuccess`) is
 * preferred whenever a leaf exists, since it derives keys from the leaf
 * utils and types `data` from the leaf.
 *
 * `keys` may be a readonly array of query keys or a function returning one
 * (resolved at success time; a query key is itself an array, so the two
 * forms are discriminated by `typeof === 'function'`). `null` /
 * `undefined` / a non-array result is tolerated as `[]`. Keys are deduped
 * (first-seen order) and invalidated fire-and-forget, in order, before
 * `userOnSuccess` runs with every argument forwarded. Key resolution,
 * dedupe and each `invalidateQueries` call are guarded: a throw (or a
 * rejecting returned promise) is swallowed and never blocks the remaining
 * keys or the user handler. A throw from `userOnSuccess` itself
 * propagates naturally, after the invalidations have fired.
 */
export function withInvalidationOnSuccess(
    queryClient: QueryClientLike,
    keys:
        | readonly QueryKey[]
        | null
        | undefined
        | (() => readonly QueryKey[] | null | undefined),
    userOnSuccess?: MutationOnSuccess
): InvalidationOnSuccessHandler {
    return (data: unknown, variables: unknown, ...rest: unknown[]) => {
        try {
            let resolved: unknown
            try {
                resolved = typeof keys === 'function' ? keys() : keys
            } catch {
                resolved = undefined
            }
            const queryKeys = dedupeQueryKeys(
                Array.isArray(resolved)
                    ? (resolved as readonly QueryKey[])
                    : undefined
            )
            for (const queryKey of queryKeys) {
                try {
                    const result = queryClient.invalidateQueries({ queryKey })
                    if (isPromiseLike(result)) {
                        void Promise.resolve(result).catch(() => undefined)
                    }
                } catch {
                    // Swallowed per call: remaining keys and the user
                    // handler still run.
                }
            }
        } catch {
            // Swallowed: key resolution / dedupe must never block the
            // user handler.
        }
        if (typeof userOnSuccess === 'function') {
            userOnSuccess(data, variables, ...rest)
        }
    }
}
