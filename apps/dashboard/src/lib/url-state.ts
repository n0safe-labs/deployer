/**
 * The pure half of `useUrlState`: describe the search params of a list page once, then read and
 * write them as typed values. Filters, sort and page live in the URL so a view can be shared,
 * bookmarked and survives a reload; defaults never appear in the URL, so a clean list has a clean
 * address.
 *
 * Kept free of React and `next/*` so it can be tested in isolation.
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

/** Read every param in the schema from a `URLSearchParams` (or `useSearchParams()`). */
export function readUrlState<S extends UrlSchema>(
    schema: S,
    search: { get(name: string): string | null }
): UrlState<S> {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(schema)) {
        const spec = schema[key]
        if (spec) out[key] = spec.parse(search.get(key))
    }
    return out as UrlState<S>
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
    current: string,
    patch: Partial<UrlState<S>>,
    options: BuildSearchOptions<S> = {}
): string {
    const next = new URLSearchParams(current)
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

/** `/releases` + `status=live` -> `/releases?status=live`; empty search -> just the path. */
export function withSearch(pathname: string, search: string): string {
    return search === '' ? pathname : `${pathname}?${search}`
}
