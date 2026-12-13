/**
 * Pure translation from the `UrlParam` DSL (`./search-params`) to `nuqs` parsers.
 *
 * No hooks and no React here: `useUrlState` builds these parsers (`useMemo` on the schema) and
 * hands them to `useQueryStates`; `useListQuery` does not use this module (it goes through
 * `@n0safe-labs/use-safe-query-param-states-from-zod` on the Zod mirror instead).
 *
 * Wire formats are unchanged — every parser delegates to the `param.*` implementation, so
 * `param.int` still clamps, `param.bool` still accepts `1`/`0`, `param.sort` is still `id:asc`.
 *
 * nuqs specifics that shape this translation (verified against nuqs 2.10.3 types + source):
 *
 * - `createParser({ parse, serialize, eq })` requires `serialize: (value) => string`, while a
 *   `UrlParam.serialize` returns `string | null` where `null` means "the default — remove the
 *   key". The wrapper forwards that `null` at runtime (typed as `string`): nuqs' URL queue
 *   treats a `null` query as a delete, and in the normal path `clearOnDefault` + `eq` intercept
 *   a default value before `serialize` is even called. Forwarding `null` (instead of inventing
 *   `''`) keeps removal semantics for any value `eq` misses.
 * - `parse` is only called by nuqs with a present raw string. An absent key never reaches
 *   `parse`: nuqs substitutes the parser's `defaultValue` (or `null` when there is none). So
 *   `parse: (raw) => param.parse(raw)` is correct as-is, and garbage input keeps the DSL
 *   behaviour (fall back / clamp) because `param.parse` never throws.
 * - `withDefault` only accepts a non-null default (`NonNullable<T>`). A param whose default IS
 *   `null` (e.g. `param.sort()` with no fallback) cannot take one — and does not need to:
 *   absent already reads as `null`, which is exactly its `UrlState` type.
 */
import { createParser, type SingleParserBuilder } from 'nuqs'

import type { UrlParam, UrlSchema, UrlState } from './search-params'

/**
 * The builder `createParser` returns once `.withDefault(...)` has been applied: `defaultValue`
 * is present and the hook state is non-nullable.
 */
type ParserWithDefault<T> = ReturnType<SingleParserBuilder<T>['withDefault']>

/**
 * The nuqs parser for a `UrlParam<T>` value type.
 *
 * When `T` cannot be `null`, the runtime parser always carries a default (see `toNuqsParser`),
 * so the type is the `withDefault` builder and `useQueryStates` infers a non-nullable `T`.
 * When `T` includes `null`, the type only promises an optional default (a non-null fallback
 * still attaches one at runtime): `useQueryStates` infers `T | null`, which collapses to `T`.
 */
export type UrlParamParser<T> = null extends T
    ? SingleParserBuilder<T> & { readonly defaultValue?: NonNullable<T> }
    : ParserWithDefault<T>

/** Structural equality for param values: lists element-wise, sort-shaped objects by their fields. */
function paramValuesEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true
    if (Array.isArray(a) || Array.isArray(b)) {
        return (
            Array.isArray(a) &&
            Array.isArray(b) &&
            a.length === b.length &&
            a.every((value, index) => paramValuesEqual(value, b[index]))
        )
    }
    if (
        typeof a === 'object' &&
        a !== null &&
        typeof b === 'object' &&
        b !== null
    ) {
        const keysA = Object.keys(a)
        const keysB = Object.keys(b)
        return (
            keysA.length === keysB.length &&
            keysA.every((key) =>
                paramValuesEqual(
                    (a as Record<string, unknown>)[key],
                    (b as Record<string, unknown>)[key]
                )
            )
        )
    }
    return false
}

/**
 * Translate one `UrlParam<T>` into its nuqs parser, with the DSL default as the nuqs default
 * (`param.parse(null)` — what an absent key means).
 *
 * `eq` is structural, not referential: nuqs uses it for `clearOnDefault`, and param defaults
 * like `[]` (list) or `{ id, direction }` (sort) are fresh references on every `parse(null)`,
 * so the built-in `a === b` default could never recognise them.
 */
export function toNuqsParser<T>(param: UrlParam<T>): UrlParamParser<T> {
    const builder = createParser<T>({
        parse: (raw) => param.parse(raw),
        // Runtime `null` = "remove the key" (see module doc); the cast is the nuqs
        // string-only `serialize` signature, not a value change.
        serialize: (value) => param.serialize(value) as string,
        eq: (a, b) => paramValuesEqual(a, b),
    })
    const defaultValue = param.parse(null)
    if (defaultValue === null || defaultValue === undefined) {
        // Nullable default (`param.sort()`): `withDefault` requires `NonNullable<T>`, and
        // absent already reads as `null` without one. The cast bridges the conditional
        // `UrlParamParser<T>` branch that runtime narrowing cannot express.
        return builder as UrlParamParser<T>
    }
    return builder.withDefault(
        defaultValue as NonNullable<T>
    ) as UrlParamParser<T>
}

/** Translate a whole `UrlParam` schema into the key map `useQueryStates` expects. */
export function buildUrlStateParsers<S extends UrlSchema>(
    schema: S
): { [K in keyof S]: UrlParamParser<UrlState<S>[K]> } {
    const out: Record<string, UrlParamParser<unknown>> = {}
    for (const key of Object.keys(schema)) {
        const spec = schema[key]
        if (spec) out[key] = toNuqsParser(spec)
    }
    // One parser per schema key, built above; the cast only re-attaches the per-key types.
    return out as { [K in keyof S]: UrlParamParser<UrlState<S>[K]> }
}

/**
 * Expand a `set` patch with its `resetKeys` (the pure half of the old `buildSearch` reset
 * rule): when the patch touches any defined, in-schema key that is not itself a reset key,
 * every reset key the patch does not set explicitly goes back to its default
 * (`spec.parse(null)`), which nuqs then removes from the URL via `clearOnDefault`.
 *
 * `undefined` patch values are stripped first ("leave as is", mirroring `buildSearch`), and
 * keys outside the schema are dropped (also mirroring `buildSearch`, which skips them).
 * Unlike `buildSearch` this cannot see the current URL, so "changes" means "the patch sets a
 * non-reset key" — whether the new value differs from what is in the URL today is unknown here.
 */
export function expandResetPatch<S extends UrlSchema>(
    schema: S,
    patch: Partial<UrlState<S>>,
    resetKeys: readonly (keyof S & string)[] = []
): Partial<UrlState<S>> {
    const expanded: Record<string, unknown> = {}
    for (const key of Object.keys(patch)) {
        const value = (patch as Record<string, unknown>)[key]
        if (value === undefined || !(key in schema)) continue
        expanded[key] = value
    }
    const touchesNonResetKey = Object.keys(expanded).some(
        (key) => !resetKeys.includes(key as keyof S & string)
    )
    if (touchesNonResetKey) {
        for (const key of resetKeys) {
            if (key in expanded) continue
            const spec = schema[key]
            if (spec) expanded[key] = spec.parse(null)
        }
    }
    return expanded as Partial<UrlState<S>>
}
