/**
 * The pure half of `useUrlState`: describe the search params of a list page once, then read and
 * write them as typed values. Filters, sort and page live in the URL so a view can be shared,
 * bookmarked and survives a reload; defaults never appear in the URL, so a clean list has a clean
 * address.
 *
 * Kept free of React and `next/*` so it can be tested in isolation. This module is the home of
 * the helpers that used to live in `src/lib/url-state.ts`; that file is now a thin re-export
 * shim so existing imports keep working unchanged.
 *
 * Zod bridge (no parallel DSL): a `UrlParam` schema is the typed schema for the URL. Each
 * `param.*` adapter has a natural Zod counterpart for validating *typed values* at a boundary
 * (see `listQuerySchema` in `./list-query` for the worked example):
 *
 * | `param.*`              | Zod field                                  | Wire format        |
 * | ---------------------- | -------------------------------------------- | ------------------ |
 * | `string(fallback)`     | `z.string().default(fallback)`               | raw text           |
 * | `int(n, { min, max })` | `z.number().int().min(..).max(..).default(n)`| decimal integer    |
 * | `oneOf(values, fb)`    | `z.enum(values).default(fb)`                 | raw member         |
 * | `bool(fallback)`       | `z.boolean().default(fallback)`              | `true`/`1`, `false`/`0` |
 * | `list()`               | `z.array(z.string()).default([])`            | comma-joined       |
 * | `sort(fallback)`       | `z.object({ id, direction }).nullable()...`  | `id:asc`/`id:desc` |
 *
 * The difference is deliberate: URL parsing here never throws (garbage in a shared link falls
 * back to the default), while a Zod schema throws on invalid typed values. Use `param.*` to
 * read the URL and a Zod object to validate values you already hold; do not parse raw search
 * strings with Zod directly.
 */
import type { SortState } from '@deployer/ui/dashboard'

/**
 * Method syntax on purpose: it makes `UrlParam<string>` assignable to `UrlParam<unknown>`
 * (method parameters are bivariant), which lets a schema hold params of different types.
 */
export interface UrlParam<T> {
    parse(raw: string | null): T
    /** `null` removes the param from the URL (the value equals its default). */
    serialize(value: T): string | null
}

export type UrlSchema = Record<string, UrlParam<unknown>>

export type UrlState<S extends UrlSchema> = {
    [K in keyof S]: S[K] extends UrlParam<infer V> ? V : never
}

/** Anything that can be read as search params: a query string, `URLSearchParams`, or `useSearchParams()`. */
export type SearchParamsInput =
    string | URLSearchParams | { get(name: string): string | null }

const SORT_DIRECTIONS = ['asc', 'desc']

/** Param types. Each takes the default (what an absent param means). */
export const param = {
    /** Free text (a search box). Empty is the same as absent. */
    string(fallback = ''): UrlParam<string> {
        return {
            parse: (raw) => raw ?? fallback,
            serialize: (value) =>
                value === fallback || value === '' ? null : value,
        }
    },

    /** An integer, optionally clamped. Garbage falls back to the default. */
    int(
        fallback: number,
        bounds: { min?: number; max?: number } = {}
    ): UrlParam<number> {
        const clamp = (n: number) =>
            Math.min(
                bounds.max ?? Infinity,
                Math.max(bounds.min ?? -Infinity, n)
            )
        return {
            parse: (raw) => {
                if (raw === null || !/^-?\d+$/.test(raw)) return fallback
                return clamp(Number.parseInt(raw, 10))
            },
            serialize: (value) => (value === fallback ? null : String(value)),
        }
    },

    /** One of a closed set (a status filter). Anything else falls back to the default. */
    oneOf<V extends string>(values: readonly V[], fallback: V): UrlParam<V> {
        return {
            parse: (raw) => values.find((value) => value === raw) ?? fallback,
            serialize: (value) => (value === fallback ? null : value),
        }
    },

    bool(fallback = false): UrlParam<boolean> {
        return {
            parse: (raw) =>
                raw === 'true' || raw === '1'
                    ? true
                    : raw === 'false' || raw === '0'
                      ? false
                      : fallback,
            serialize: (value) => (value === fallback ? null : String(value)),
        }
    },

    /** A set of values, comma separated in the URL (values must not contain commas). */
    list(): UrlParam<string[]> {
        return {
            parse: (raw) => (raw ? raw.split(',').filter(Boolean) : []),
            serialize: (value) => (value.length === 0 ? null : value.join(',')),
        }
    },

    /**
     * A sort, written `id:asc` / `id:desc`: the same wire format as `parseSort` /
     * `serializeSort` in `@deployer/ui/dashboard`, repeated here to keep this file React-free.
     * (The list-query grammar in `./list-query` uses a different `<key>`/`<key>.desc` wire
     * format; `parseSort`/`formatSort` there are distinct from this param.)
     */
    sort(fallback: SortState | null = null): UrlParam<SortState | null> {
        const encode = (sort: SortState | null) =>
            sort ? `${sort.id}:${sort.direction}` : null
        return {
            parse: (raw) => {
                if (!raw) return fallback
                const at = raw.lastIndexOf(':')
                if (at <= 0) return fallback
                const direction = raw.slice(at + 1)
                if (!SORT_DIRECTIONS.includes(direction)) return fallback
                return {
                    id: raw.slice(0, at),
                    direction: direction === 'desc' ? 'desc' : 'asc',
                }
            },
            serialize: (value) =>
                encode(value) === encode(fallback) ? null : encode(value),
        }
    },
}

/** Declare a schema once at module level; this is the identity, kept for inference and intent. */
export function defineSearchSchema<S extends UrlSchema>(schema: S): S {
    return schema
}

/**
 * Read every param in the schema. Accepts a query string (with or without a leading `?`),
 * a `URLSearchParams`, or anything with `.get(name)` such as `useSearchParams()`.
 */
export function readUrlState<S extends UrlSchema>(
    schema: S,
    search: SearchParamsInput
): UrlState<S> {
    const source =
        typeof search === 'string' ? new URLSearchParams(search) : search
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(schema)) {
        const spec = schema[key]
        if (spec) out[key] = spec.parse(source.get(key))
    }
    return out as UrlState<S>
}

/** Alias of `readUrlState` under the `parse*` name, for callers that think in parse/serialize pairs. */
export function parseSearchParams<S extends UrlSchema>(
    schema: S,
    search: SearchParamsInput
): UrlState<S> {
    return readUrlState(schema, search)
}

/**
 * Parse a search string / `URLSearchParams` through a typed `Record<string, UrlParam>` schema
 * into typed values. Thin wrapper over `readUrlState`; never throws on garbage input.
 */
export function parseWithSchema<S extends UrlSchema>(
    schema: S,
    search: SearchParamsInput
): UrlState<S> {
    return readUrlState(schema, search)
}

export interface BuildSearchOptions<S extends UrlSchema> {
    /**
     * Params that go back to their default when any OTHER param changes. Pass `['offset']` so
     * changing a filter or the sort returns to the first page. A reset key you set explicitly in
     * the same patch is left alone.
     */
    resetKeys?: readonly (keyof S & string)[]
}

/**
 * The new query string (no leading `?`) after applying `patch` to `current`. Params outside the
 * schema are preserved; defaults are removed; `undefined` in the patch means "leave as is".
 */
export function buildSearch<S extends UrlSchema>(
    schema: S,
    current: string | URLSearchParams,
    patch: Partial<UrlState<S>>,
    options: BuildSearchOptions<S> = {}
): string {
    const next =
        typeof current === 'string'
            ? new URLSearchParams(current)
            : new URLSearchParams(current)
    const changed: string[] = []

    for (const key of Object.keys(patch)) {
        const spec = schema[key]
        const value = (patch as Record<string, unknown>)[key]
        if (!spec || value === undefined) continue
        const serialized = spec.serialize(value)
        const before = next.get(key)
        if (serialized === null) next.delete(key)
        else next.set(key, serialized)
        if (serialized !== before) changed.push(key)
    }

    const resetKeys: readonly string[] = options.resetKeys ?? []
    if (changed.some((key) => !resetKeys.includes(key))) {
        for (const key of resetKeys) {
            if (!(key in patch)) next.delete(key)
        }
    }
    return next.toString()
}

/** Same patch semantics as `buildSearch`, returning a `URLSearchParams` instead of a string. */
export function buildSearchParams<S extends UrlSchema>(
    schema: S,
    current: string | URLSearchParams,
    patch: Partial<UrlState<S>>,
    options: BuildSearchOptions<S> = {}
): URLSearchParams {
    return new URLSearchParams(buildSearch(schema, current, patch, options))
}

/**
 * Serialize `patch` (applied to `current`) through a typed schema into a `URLSearchParams`.
 * Defaults are omitted, params outside the schema are preserved. Pair with `parseWithSchema`.
 */
export function serializeWithSchema<S extends UrlSchema>(
    schema: S,
    current: string | URLSearchParams,
    patch: Partial<UrlState<S>>,
    options: BuildSearchOptions<S> = {}
): URLSearchParams {
    return buildSearchParams(schema, current, patch, options)
}

/** `/releases` + `status=live` -> `/releases?status=live`; empty search -> just the path. */
export function withSearch(pathname: string, search: string): string {
    return search === '' ? pathname : `${pathname}?${search}`
}
